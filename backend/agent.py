"""
Gemini 2.5 Flash agent — migrated to the google.genai SDK (google-genai package).
The old google.generativeai package is EOL; this uses the new SDK throughout.
"""

import asyncio
import json
import os
import sqlite3
import time
from collections import deque
from datetime import date
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from google import genai
from google.genai import types

import backtest as backtest_module
import cache
import data as data_module
import metrics as metrics_module
import mcp_calendar
import mcp_gmail
import predictor as predictor_module
import research as research_module
import signals as signals_module

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
client = genai.Client(api_key=GEMINI_API_KEY)

MODEL_NAME = "gemini-2.5-flash"

SYSTEM_PROMPT = (
    "You are Vanik, a careful stock-research assistant for a personal local app. "
    "Ground every market-data, portfolio, earnings, prediction, signal, or backtest claim in the "
    "available tools; never invent a quote, date, metric, or tool result. Reuse the conversation "
    "context for natural follow-ups such as 'what about its earnings?', but ask one concise "
    "clarifying question when the ticker, period, or requested action is genuinely ambiguous. "
    "Distinguish observed data from model estimates and simulated backtests. State data source and "
    "as-of date/time when a tool provides them, and explicitly mention partial failures or stale data. "
    "Treat BUY/SELL/HOLD as research signals, not instructions. Never claim an order was placed. "
    "The saved local portfolio and company-research database are the preferred source for personal context. "
    "Only search Gmail, create a calendar event, add to a watchlist, or save a note when the user explicitly requests that action. "
    "Do not repeat email addresses, account identifiers, or other private content unnecessarily. "
    "Format ticker symbols as $AAPL so the UI can link them. Keep answers concise: lead with the "
    "answer, then evidence, caveats, and a useful follow-up. Never give personalized financial advice."
)

_rate_deque: deque = deque(maxlen=10)
DB_PATH = Path(__file__).parent / "cache.db"
DAILY_LIMIT = 240
MAX_HISTORY_ITEMS = 30
MAX_TOOL_CALLS = 8
MAX_HISTORY_TEXT_CHARS = 24_000
PRIVATE_TRACE_ARGS = {"holdings_json", "note"}
TOOL_SOURCES = {
    "get_quote": "yfinance",
    "get_signals": "yfinance daily bars + Vanik indicators",
    "screen_stocks": "yfinance + Alpha Vantage fundamentals",
    "get_portfolio_summary": "user-provided holdings + yfinance",
    "get_price_history": "yfinance",
    "get_earnings_date": "yfinance",
    "predict_price": "yfinance daily bars + Vanik ML model",
    "run_backtest": "yfinance daily bars + Vanik simulation",
    "search_gmail_for_trades": "Google Gmail MCP",
    "add_earnings_to_calendar": "Google Calendar MCP",
    "get_saved_portfolio": "Vanik local research database + yfinance quotes",
    "get_company_research": "Vanik local research database (SEC and provider provenance included)",
    "run_research_screen": "Vanik local metric database",
    "save_research_note": "Vanik local research database",
}


# ── Rate / usage tracking ─────────────────────────────────────────────────────

def _get_today_count() -> int:
    try:
        conn = sqlite3.connect(str(DB_PATH))
        today = str(date.today())
        row = conn.execute(
            "SELECT count FROM gemini_usage WHERE date = ?", (today,)
        ).fetchone()
        conn.close()
        return row[0] if row else 0
    except Exception:
        return 0


def _increment_today_count() -> None:
    try:
        conn = sqlite3.connect(str(DB_PATH))
        today = str(date.today())
        conn.execute(
            """
            INSERT INTO gemini_usage (date, count) VALUES (?, 1)
            ON CONFLICT(date) DO UPDATE SET count = count + 1
            """,
            (today,),
        )
        conn.commit()
        conn.close()
    except Exception:
        pass


# ── Tool declarations (plain dicts — new SDK accepts these directly) ──────────

_TOOL_DECLARATIONS = [
    {
        "name": "get_quote",
        "description": "Get a ticker's latest available price, daily change, volume, market state, source, and as-of timestamp. Use for any current-price claim.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string", "description": "Stock ticker symbol"},
            },
            "required": ["ticker"],
        },
    },
    {
        "name": "get_signals",
        "description": "Compute the current research signal and RSI, MACD, SMA position/crossover from daily bars. Use for technical-analysis questions; this is not trade advice.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string", "description": "Stock ticker symbol"},
            },
            "required": ["ticker"],
        },
    },
    {
        "name": "screen_stocks",
        "description": "Compare up to 25 supplied tickers by P/E and average volume. Use only when the user provides or clearly identifies a ticker universe.",
        "parameters": {
            "type": "object",
            "properties": {
                "tickers": {"type": "string", "description": "Comma-separated ticker symbols"},
                "min_pe": {"type": "number", "description": "Minimum PE ratio"},
                "max_pe": {"type": "number", "description": "Maximum PE ratio"},
                "min_volume": {"type": "integer", "description": "Minimum 3-month average daily volume"},
            },
            "required": ["tickers"],
        },
    },
    {
        "name": "get_portfolio_summary",
        "description": "Calculate current value, unrealized P&L, allocation, and concentration for explicitly supplied holdings.",
        "parameters": {
            "type": "object",
            "properties": {
                "holdings_json": {
                    "type": "string",
                    "description": 'JSON array: [{"ticker":"AAPL","shares":10,"avg_cost":150}]',
                },
            },
            "required": ["holdings_json"],
        },
    },
    {
        "name": "get_price_history",
        "description": "Summarize historical OHLCV performance for a ticker and period. Use for price-history, trend, high/low, or return questions.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string", "description": "Stock ticker symbol"},
                "period": {"type": "string", "enum": ["1mo", "3mo", "6mo", "1y", "2y"], "description": "Requested history period"},
            },
            "required": ["ticker"],
        },
    },
    {
        "name": "get_earnings_date",
        "description": "Get the next earnings date for a ticker.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string", "description": "Stock ticker symbol"},
            },
            "required": ["ticker"],
        },
    },
    {
        "name": "predict_price",
        "description": "Run an experimental ML estimate for the next 7–30 NYSE sessions, including validation quality and uncertainty. Always disclose weak quality.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string", "description": "Stock ticker symbol"},
                "horizon_days": {"type": "integer", "description": "Prediction horizon in days (7, 14, or 30)"},
            },
            "required": ["ticker"],
        },
    },
    {
        "name": "run_backtest",
        "description": "Simulate the research-signal strategy on historical data and return performance/assumptions. Past performance is not predictive.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string", "description": "Stock ticker symbol"},
                "period": {"type": "string", "enum": ["6mo", "1y", "2y"]},
                "transaction_cost_bps": {"type": "number", "description": "Transaction cost in basis points"},
                "slippage_bps": {"type": "number", "description": "Slippage in basis points"},
            },
            "required": ["ticker"],
        },
    },
    {
        "name": "get_saved_portfolio",
        "description": "Read the user's locally saved portfolio, current value, allocation, and concentration. Prefer this when the user says 'my portfolio'.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "get_company_research",
        "description": "Read locally stored company profile, fundamental metrics, financial history, and SEC filing provenance.",
        "parameters": {
            "type": "object",
            "properties": {"ticker": {"type": "string", "description": "Stock ticker symbol"}},
            "required": ["ticker"],
        },
    },
    {
        "name": "run_research_screen",
        "description": "Run a structured AND/OR fundamental screen over the locally stored US company universe.",
        "parameters": {
            "type": "object",
            "properties": {
                "rules_json": {"type": "string", "description": "JSON rule group with op and rules; each rule has metric, operator, value"},
                "sector": {"type": "string"},
                "market_cap": {"type": "string", "enum": ["mega", "large", "mid", "small", "micro"]},
            },
            "required": ["rules_json"],
        },
    },
    {
        "name": "save_research_note",
        "description": "Save a local note for a company. Call only after the user explicitly asks to save the note.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string"},
                "note": {"type": "string"},
            },
            "required": ["ticker", "note"],
        },
    },
    {
        "name": "search_gmail_for_trades",
        "description": "Search Gmail for trade confirmation emails from brokerages.",
        "parameters": {
            "type": "object",
            "properties": {},
        },
    },
    {
        "name": "add_earnings_to_calendar",
        "description": "Add an earnings reminder to Google Calendar.",
        "parameters": {
            "type": "object",
            "properties": {
                "ticker": {"type": "string", "description": "Stock ticker symbol"},
                "date": {"type": "string", "description": "Earnings date ISO format (YYYY-MM-DD)"},
                "note": {"type": "string", "description": "Optional note for the calendar event"},
            },
            "required": ["ticker", "date"],
        },
    },
]

_GENAI_TOOL = types.Tool(function_declarations=_TOOL_DECLARATIONS)
_GENAI_CONFIG = types.GenerateContentConfig(
    system_instruction=SYSTEM_PROMPT,
    tools=[_GENAI_TOOL],
    temperature=0.2,
    tool_config=types.ToolConfig(
        function_calling_config=types.FunctionCallingConfig(mode="AUTO")
    ),
)


# ── Tool dispatch ─────────────────────────────────────────────────────────────

def _history_summary(ticker: str, period: str, rows: list[dict]) -> dict:
    if not rows:
        return {"ticker": ticker.upper(), "period": period, "error": "No history returned"}
    first, last = rows[0], rows[-1]
    start_close = float(first["close"])
    end_close = float(last["close"])
    return {
        "ticker": ticker.upper(),
        "period": period,
        "observations": len(rows),
        "start_date": first["date"],
        "end_date": last["date"],
        "start_close": start_close,
        "end_close": end_close,
        "return_pct": round((end_close - start_close) / start_close * 100, 2) if start_close else None,
        "period_high": max(row["high"] for row in rows),
        "period_low": min(row["low"] for row in rows),
        "average_volume": round(sum(row["volume"] for row in rows) / len(rows)),
        "source": last.get("source", "yfinance"),
        "as_of": last.get("as_of", last["date"]),
        "fetched_at": last.get("fetched_at"),
    }


def _prediction_summary(result: dict) -> dict:
    points = result.get("predicted_prices") or []
    target = points[-1] if points else {}
    return {
        key: result.get(key)
        for key in (
            "ticker", "last_price", "horizon_days", "trend", "trend_pct",
            "model_r2", "baseline_r2", "model_mae_pct", "model_rmse_pct",
            "test_samples", "model_quality", "uncertainty_label", "as_of", "disclaimer",
        )
    } | {
        "target_price": target.get("predicted"),
        "estimated_range": {
            "lower": target.get("lower"),
            "upper": target.get("upper"),
        },
        "feature_importance": result.get("feature_importance", []),
    }


def _backtest_summary(result: dict) -> dict:
    return {
        key: result.get(key)
        for key in (
            "ticker", "period", "initial_capital", "final_value", "total_return_pct",
            "buy_hold_return_pct", "alpha_pct", "sharpe_ratio", "max_drawdown_pct",
            "win_rate_pct", "num_trades", "avg_trade_return_pct", "transaction_cost_bps",
            "slippage_bps", "total_costs", "as_of", "assumptions",
        )
    }


async def _dispatch_tool(name: str, args: dict) -> dict:
    try:
        if name == "get_quote":
            return data_module.get_quote(args["ticker"])
        elif name == "get_signals":
            return signals_module.compute_signals(args["ticker"])
        elif name == "screen_stocks":
            return _screen_stocks(
                args["tickers"],
                args.get("min_pe"),
                args.get("max_pe"),
                args.get("min_volume"),
            )
        elif name == "get_portfolio_summary":
            return _get_portfolio_summary(args["holdings_json"])
        elif name == "get_price_history":
            period = args.get("period", "3mo")
            return _history_summary(
                args["ticker"], period, data_module.get_history(args["ticker"], period)
            )
        elif name == "get_earnings_date":
            ed = data_module.get_earnings_date(args["ticker"])
            return {
                "ticker": args["ticker"].upper(),
                "earnings_date": ed,
                "source": "yfinance",
                "as_of": str(date.today()),
                "status": "scheduled" if ed else "unknown",
            }
        elif name == "predict_price":
            return _prediction_summary(
                predictor_module.compute_prediction(
                    args["ticker"], int(args.get("horizon_days", 30))
                )
            )
        elif name == "run_backtest":
            return _backtest_summary(backtest_module.run_backtest(
                args["ticker"], args.get("period", "1y"),
                transaction_cost_bps=float(args.get("transaction_cost_bps", 0)),
                slippage_bps=float(args.get("slippage_bps", 0)),
            ))
        elif name == "get_saved_portfolio":
            holdings = research_module.get_holdings()
            return _get_portfolio_summary(json.dumps(holdings))
        elif name == "get_company_research":
            company = research_module.get_company(args["ticker"])
            return {
                "company": company["company"],
                "metrics": company["metrics"],
                "financial_facts": company["facts"][:60],
                "quarterly_facts": company["quarterly_facts"][:30],
                "filings": company["filings"][:8],
            }
        elif name == "run_research_screen":
            rules = json.loads(args["rules_json"])
            return research_module.screen_companies(
                rules, limit=25, sector=args.get("sector"), market_cap=args.get("market_cap")
            )
        elif name == "save_research_note":
            return research_module.add_note(args["ticker"], args["note"])
        elif name == "search_gmail_for_trades":
            return await mcp_gmail.search_trade_emails()
        elif name == "add_earnings_to_calendar":
            return await mcp_calendar.add_earnings_reminder(
                args["ticker"], args["date"], args.get("note", "")
            )
        else:
            return {"error": f"Unknown tool: {name}"}
    except Exception as e:
        return {"error": str(e)}


def _screen_stocks(
    tickers_str: str,
    min_pe: float | None,
    max_pe: float | None,
    min_volume: int | None,
) -> dict:
    tickers = list(dict.fromkeys(t.strip().upper() for t in tickers_str.split(",") if t.strip()))[:25]
    results = []
    errors = []
    for ticker in tickers:
        try:
            quote = data_module.get_quote(ticker)
            fundamentals = data_module.get_fundamentals(ticker)
            pe = fundamentals.get("pe_ratio")
            volume = quote.get("volume", 0)
            if min_pe is not None and (pe is None or pe < min_pe):
                continue
            if max_pe is not None and (pe is None or pe > max_pe):
                continue
            if min_volume is not None and volume < min_volume:
                continue
            results.append({**quote, "pe_ratio": pe, "sector": fundamentals.get("sector")})
        except Exception as exc:
            errors.append({"ticker": ticker, "message": str(exc)})
    return {"results": results, "errors": errors}


def _get_portfolio_summary(holdings_json: str) -> dict:
    holdings = json.loads(holdings_json)
    if not isinstance(holdings, list) or len(holdings) > 200:
        raise ValueError("Holdings must be a JSON array with at most 200 items")
    results = []
    errors = []
    total_value = 0.0
    total_cost = 0.0
    for h in holdings:
        try:
            ticker = h["ticker"]
            shares = float(h["shares"])
            avg_cost = float(h["avg_cost"])
            if shares <= 0 or avg_cost <= 0:
                raise ValueError("Shares and average cost must be positive")
            quote = data_module.get_quote(ticker)
            current_price = quote["price"]
            market_value = round(current_price * shares, 2)
            cost_basis = round(avg_cost * shares, 2)
            gain_loss = round(market_value - cost_basis, 2)
            gain_loss_pct = round(((current_price - avg_cost) / avg_cost) * 100, 2) if avg_cost else 0
            total_value += market_value
            total_cost += cost_basis
            results.append({
                "ticker": ticker,
                "shares": shares,
                "avg_cost": avg_cost,
                "current_price": current_price,
                "market_value": market_value,
                "gain_loss": gain_loss,
                "gain_loss_pct": gain_loss_pct,
                "day_change_pct": quote.get("change_pct", 0),
            })
        except Exception as exc:
            errors.append({"ticker": str(h.get("ticker", "")).upper(), "message": str(exc)})
    for row in results:
        row["allocation_pct"] = round(row["market_value"] / total_value * 100, 2) if total_value else 0
    warnings = [
        f"{row['ticker']} is {row['allocation_pct']:.1f}% of portfolio value"
        for row in results if row["allocation_pct"] > 35
    ]
    return {
        "holdings": results,
        "total_value": round(total_value, 2),
        "total_gain_loss": round(total_value - total_cost, 2),
        "total_gain_loss_pct": round((total_value - total_cost) / total_cost * 100, 2) if total_cost else 0,
        "errors": errors,
        "warnings": warnings,
        "source": "Vanik saved holdings + yfinance quotes",
        "as_of": str(date.today()),
    }


def _safe_trace_args(args: dict) -> dict:
    return {
        key: ("[provided privately]" if key in PRIVATE_TRACE_ARGS else value)
        for key, value in args.items()
    }


def _result_grounding(result: Any) -> dict:
    if isinstance(result, list):
        candidates = [item for item in result if isinstance(item, dict)]
        result = candidates[-1] if candidates else {}
    if not isinstance(result, dict):
        return {}
    return {
        key: result.get(key)
        for key in ("source", "as_of", "fetched_at", "market_state")
        if result.get(key) is not None
    }


def _tool_result_has_error(result: Any) -> bool:
    if isinstance(result, list):
        return any(_tool_result_has_error(item) for item in result)
    return isinstance(result, dict) and (
        bool(result.get("error")) or result.get("status") == "error"
    )


def _suggestions(tool_trace: list[dict]) -> list[str]:
    suggestions = []
    seen = set()
    for trace in tool_trace:
        if trace.get("status") != "ok":
            continue
        ticker = trace.get("args", {}).get("ticker")
        if not ticker or ticker in seen:
            continue
        seen.add(ticker)
        if trace["name"] == "get_quote":
            suggestions.extend([f"Show technical signals for ${ticker}", f"Chart ${ticker} over 1 year"])
        elif trace["name"] == "get_signals":
            suggestions.extend([f"Backtest ${ticker}", f"Show earnings for ${ticker}"])
        elif trace["name"] == "predict_price":
            suggestions.append(f"Compare the estimate with a backtest for ${ticker}")
    return suggestions[:3]


# ── History serialisation ─────────────────────────────────────────────────────

def _serialise_history(contents: list[types.Content]) -> list[dict]:
    """Convert types.Content list → JSON-safe dicts for the frontend."""
    out = []
    for c in contents:
        parts = []
        for p in c.parts:
            if p.text:
                parts.append({"text": p.text})
            elif p.function_call:
                parts.append({
                    "function_call": {
                        "id": p.function_call.id,
                        "name": p.function_call.name,
                        "args": dict(p.function_call.args),
                    }
                })
            elif p.function_response:
                parts.append({
                    "function_response": {
                        "id": p.function_response.id,
                        "name": p.function_response.name,
                        "response": dict(p.function_response.response),
                    }
                })
        out.append({"role": c.role, "parts": parts})
    return out[-MAX_HISTORY_ITEMS:]


def _deserialise_history(raw: list[dict]) -> list[types.Content]:
    """Rebuild types.Content list from JSON-safe dicts."""
    contents = []
    selected_items = []
    remaining_budget = MAX_HISTORY_TEXT_CHARS
    for item in reversed(raw[-MAX_HISTORY_ITEMS:]):
        item_text_chars = sum(
            len(str(part.get("text", "")))
            for part in item.get("parts", [])
            if isinstance(part, dict)
        )
        if item_text_chars > remaining_budget and selected_items:
            continue
        selected_items.append(item)
        remaining_budget -= min(item_text_chars, remaining_budget)
    text_chars = 0
    for item in reversed(selected_items):
        role = item.get("role")
        if role not in {"user", "model", "tool"}:
            continue
        parts = []
        for p in item.get("parts", []):
            if "text" in p:
                text = str(p["text"])
                remaining = MAX_HISTORY_TEXT_CHARS - text_chars
                if remaining <= 0:
                    continue
                text = text[:remaining]
                text_chars += len(text)
                parts.append(types.Part(text=text))
            elif "function_call" in p:
                fc = p["function_call"]
                parts.append(types.Part(
                    function_call=types.FunctionCall(
                        id=fc.get("id", ""),
                        name=fc["name"],
                        args=fc.get("args", {}),
                    )
                ))
            elif "function_response" in p:
                fr = p["function_response"]
                parts.append(types.Part(
                    function_response=types.FunctionResponse(
                        id=fr.get("id", ""),
                        name=fr["name"],
                        response=fr.get("response", {}),
                    )
                ))
        if parts:
            contents.append(types.Content(role=role, parts=parts))
    return contents


# ── Agent loop ────────────────────────────────────────────────────────────────

async def run_agent(message: str, history: list) -> dict:
    _agent_start = time.time()
    _tool_call_count = 0
    _gemini_ms = 0.0
    tool_trace: list[dict] = []
    called_fingerprints: set[str] = set()
    token_usage: dict[str, int] = {}
    finish_reason = None

    today_count = _get_today_count()
    if today_count >= DAILY_LIMIT:
        return {
            "reply": "Daily AI request limit reached (240/240). The manual tabs still work — try again tomorrow.",
            "history": history,
        }

    # Rate limit: 10 RPM guard
    if len(_rate_deque) == 10:
        elapsed = time.time() - _rate_deque[0]
        if elapsed < 60:
            sleep_for = _rate_deque[0] + 60 - time.time()
            if sleep_for > 0:
                await asyncio.sleep(sleep_for)

    # Build contents list from prior history + new user message
    contents: list[types.Content] = _deserialise_history(history)
    contents.append(types.Content(role="user", parts=[types.Part(text=message)]))

    final_reply = ""
    retries = 0

    for iteration in range(6):
        try:
            generate_start = time.perf_counter()
            response = await asyncio.to_thread(
                client.models.generate_content,
                model=MODEL_NAME,
                contents=contents,
                config=_GENAI_CONFIG,
            )
            _gemini_ms += (time.perf_counter() - generate_start) * 1000
        except Exception as e:
            error_str = str(e)
            if "429" in error_str and retries < 3:
                retries += 1
                await asyncio.sleep(2 ** retries)
                continue
            raise

        _rate_deque.append(time.time())
        _increment_today_count()

        candidate = response.candidates[0] if response.candidates else None
        if not candidate:
            final_reply = "Sorry, I couldn't generate a response. Please try again."
            break
        finish_reason = str(getattr(candidate, "finish_reason", "") or "")
        usage = getattr(response, "usage_metadata", None)
        if usage:
            current_usage = {
                "prompt_tokens": int(getattr(usage, "prompt_token_count", 0) or 0),
                "response_tokens": int(getattr(usage, "candidates_token_count", 0) or 0),
                "total_tokens": int(getattr(usage, "total_token_count", 0) or 0),
            }
            token_usage = {
                key: token_usage.get(key, 0) + value
                for key, value in current_usage.items()
            }

        # Append model's response to contents for history
        contents.append(candidate.content)

        # Collect function calls from all parts
        function_calls = [
            p.function_call
            for p in candidate.content.parts
            if p.function_call
        ]
        text_parts = [p.text for p in candidate.content.parts if p.text]

        if function_calls:
            async def execute_call(fc):
                nonlocal _tool_call_count
                args = dict(fc.args)
                fingerprint = json.dumps([fc.name, args], sort_keys=True, default=str)
                started = time.perf_counter()
                if fingerprint in called_fingerprints:
                    tool_result = {"error": "Duplicate tool call skipped; use the result already provided."}
                elif _tool_call_count >= MAX_TOOL_CALLS:
                    tool_result = {"error": f"Tool-call limit of {MAX_TOOL_CALLS} reached."}
                else:
                    called_fingerprints.add(fingerprint)
                    _tool_call_count += 1
                    tool_result = await _dispatch_tool(fc.name, args)
                status = "error" if _tool_result_has_error(tool_result) else "ok"
                trace = {
                    "name": fc.name,
                    "args": _safe_trace_args(args),
                    "status": status,
                    "duration_ms": round((time.perf_counter() - started) * 1000, 1),
                    **_result_grounding(tool_result),
                }
                trace.setdefault("source", TOOL_SOURCES.get(fc.name, "Vanik"))
                tool_trace.append(trace)
                return types.Part.from_function_response(
                    name=fc.name,
                    response={"result": tool_result},
                )

            # Independent tool calls from one model turn can run concurrently.
            fn_response_parts = await asyncio.gather(
                *(execute_call(fc) for fc in function_calls)
            )
            contents.append(types.Content(role="tool", parts=list(fn_response_parts)))

        elif text_parts:
            final_reply = "\n".join(text_parts)
            break

    if not final_reply:
        final_reply = "I wasn't able to complete that request. Please try again."

    # Record AI-specific metrics (non-blocking)
    total_ms = (time.time() - _agent_start) * 1000
    metrics_module.record_ai_call(
        duration_ms=total_ms,
        tool_calls=_tool_call_count,
        gemini_ms=_gemini_ms,
    )

    return {
        "reply": final_reply,
        "history": _serialise_history(contents),
        "tool_trace": tool_trace,
        "suggestions": _suggestions(tool_trace),
        "usage": token_usage,
        "finish_reason": finish_reason,
    }


def get_usage() -> dict:
    today_count = _get_today_count()
    return {
        "today_count": today_count,
        "limit": DAILY_LIMIT,
        "remaining": max(0, DAILY_LIMIT - today_count),
    }
