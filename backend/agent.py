import asyncio
import json
import os
import sqlite3
import time
from collections import deque
from datetime import date
from pathlib import Path

import google.generativeai as genai
from dotenv import load_dotenv

import backtest as backtest_module
import cache
import data as data_module
import mcp_calendar
import mcp_gmail
import predictor as predictor_module
import signals as signals_module

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
genai.configure(api_key=GEMINI_API_KEY)

MODEL_NAME = "gemini-2.5-flash"

SYSTEM_PROMPT = (
    "You are a stock trading assistant. You have tools to look up stock quotes, technical signals, "
    "screen stocks, check portfolios, look up earnings dates, search trade confirmation emails, and "
    "add earnings reminders to Google Calendar. When the user asks about a stock, always call the "
    "relevant tool rather than guessing. Format numbers cleanly. Never give financial advice — always "
    "remind the user to do their own research."
)

_rate_deque: deque = deque(maxlen=10)
DB_PATH = Path(__file__).parent / "cache.db"

DAILY_LIMIT = 240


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


def _build_tool_declarations() -> list:
    return [
        genai.protos.FunctionDeclaration(
            name="get_quote",
            description="Get the current stock quote for a ticker symbol.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "ticker": genai.protos.Schema(type=genai.protos.Type.STRING, description="Stock ticker symbol"),
                },
                required=["ticker"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="get_signals",
            description="Get technical analysis signals (RSI, MACD, SMA) for a ticker.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "ticker": genai.protos.Schema(type=genai.protos.Type.STRING, description="Stock ticker symbol"),
                },
                required=["ticker"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="screen_stocks",
            description="Screen a list of stocks by PE ratio and volume.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "tickers": genai.protos.Schema(type=genai.protos.Type.STRING, description="Comma-separated ticker symbols"),
                    "min_pe": genai.protos.Schema(type=genai.protos.Type.NUMBER, description="Minimum PE ratio"),
                    "max_pe": genai.protos.Schema(type=genai.protos.Type.NUMBER, description="Maximum PE ratio"),
                    "min_volume": genai.protos.Schema(type=genai.protos.Type.INTEGER, description="Minimum daily volume"),
                },
                required=["tickers"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="get_portfolio_summary",
            description="Get portfolio summary with current values and P&L for a list of holdings.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "holdings_json": genai.protos.Schema(
                        type=genai.protos.Type.STRING,
                        description='JSON array of holdings: [{"ticker":"AAPL","shares":10,"avg_cost":150}]',
                    ),
                },
                required=["holdings_json"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="get_price_history",
            description="Get historical price data for a ticker.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "ticker": genai.protos.Schema(type=genai.protos.Type.STRING, description="Stock ticker symbol"),
                    "period": genai.protos.Schema(
                        type=genai.protos.Type.STRING,
                        description="Period: 1mo, 3mo, 6mo, or 1y",
                    ),
                },
                required=["ticker"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="get_earnings_date",
            description="Get the next earnings date for a ticker.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "ticker": genai.protos.Schema(type=genai.protos.Type.STRING, description="Stock ticker symbol"),
                },
                required=["ticker"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="search_gmail_for_trades",
            description="Search Gmail for trade confirmation emails from brokerages.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={},
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="predict_price",
            description="Run ML price prediction for a stock over the next 7–30 trading days.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "ticker": genai.protos.Schema(type=genai.protos.Type.STRING, description="Stock ticker symbol"),
                    "horizon_days": genai.protos.Schema(type=genai.protos.Type.INTEGER, description="Prediction horizon in trading days (7, 14, or 30)"),
                },
                required=["ticker"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="run_backtest",
            description="Backtest the BUY/SELL/HOLD signal strategy on historical data and return performance metrics.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "ticker": genai.protos.Schema(type=genai.protos.Type.STRING, description="Stock ticker symbol"),
                },
                required=["ticker"],
            ),
        ),
        genai.protos.FunctionDeclaration(
            name="add_earnings_to_calendar",
            description="Add an earnings reminder to Google Calendar.",
            parameters=genai.protos.Schema(
                type=genai.protos.Type.OBJECT,
                properties={
                    "ticker": genai.protos.Schema(type=genai.protos.Type.STRING, description="Stock ticker symbol"),
                    "date": genai.protos.Schema(type=genai.protos.Type.STRING, description="Earnings date in ISO format (YYYY-MM-DD)"),
                    "note": genai.protos.Schema(type=genai.protos.Type.STRING, description="Optional note to add to the calendar event"),
                },
                required=["ticker", "date"],
            ),
        ),
    ]


async def _dispatch_tool(name: str, args: dict) -> str:
    try:
        if name == "get_quote":
            result = data_module.get_quote(args["ticker"])
        elif name == "get_signals":
            result = signals_module.compute_signals(args["ticker"])
        elif name == "screen_stocks":
            result = _screen_stocks(
                args["tickers"],
                args.get("min_pe"),
                args.get("max_pe"),
                args.get("min_volume"),
            )
        elif name == "get_portfolio_summary":
            result = _get_portfolio_summary(args["holdings_json"])
        elif name == "get_price_history":
            result = data_module.get_history(args["ticker"], args.get("period", "3mo"))
        elif name == "get_earnings_date":
            ed = data_module.get_earnings_date(args["ticker"])
            result = {"ticker": args["ticker"], "earnings_date": ed}
        elif name == "predict_price":
            result = predictor_module.compute_prediction(
                args["ticker"], int(args.get("horizon_days", 30))
            )
        elif name == "run_backtest":
            result = backtest_module.run_backtest(args["ticker"])
        elif name == "search_gmail_for_trades":
            result = await mcp_gmail.search_trade_emails()
        elif name == "add_earnings_to_calendar":
            result = await mcp_calendar.add_earnings_reminder(
                args["ticker"], args["date"], args.get("note", "")
            )
        else:
            result = {"error": f"Unknown tool: {name}"}
    except Exception as e:
        result = {"error": str(e)}

    return json.dumps(result)


def _screen_stocks(
    tickers_str: str,
    min_pe: float | None,
    max_pe: float | None,
    min_volume: int | None,
) -> list[dict]:
    tickers = [t.strip().upper() for t in tickers_str.split(",") if t.strip()]
    results = []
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
        except Exception:
            continue
    return results


def _get_portfolio_summary(holdings_json: str) -> list[dict]:
    holdings = json.loads(holdings_json)
    results = []
    for h in holdings:
        try:
            ticker = h["ticker"]
            shares = float(h["shares"])
            avg_cost = float(h["avg_cost"])
            quote = data_module.get_quote(ticker)
            current_price = quote["price"]
            market_value = round(current_price * shares, 2)
            cost_basis = round(avg_cost * shares, 2)
            gain_loss = round(market_value - cost_basis, 2)
            gain_loss_pct = round(((current_price - avg_cost) / avg_cost) * 100, 2) if avg_cost else 0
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
        except Exception:
            continue
    return results


async def run_agent(message: str, history: list) -> dict:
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

    tools = _build_tool_declarations()
    tool_config = genai.protos.Tool(function_declarations=tools)

    # Build conversation history for Gemini
    gemini_history = []
    for entry in history:
        role = entry.get("role", "user")
        text = entry.get("parts", [entry.get("text", "")])
        if isinstance(text, str):
            text = [text]
        gemini_history.append({"role": role, "parts": text})

    model = genai.GenerativeModel(
        model_name=MODEL_NAME,
        system_instruction=SYSTEM_PROMPT,
        tools=[tool_config],
    )

    chat = model.start_chat(history=gemini_history)

    final_reply = ""
    retries = 0

    for iteration in range(5):
        try:
            response = await asyncio.to_thread(chat.send_message, message if iteration == 0 else "")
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

        # Check for function call
        function_call = None
        text_part = None

        for part in candidate.content.parts:
            if hasattr(part, "function_call") and part.function_call.name:
                function_call = part.function_call
            elif hasattr(part, "text") and part.text:
                text_part = part.text

        if function_call:
            fn_name = function_call.name
            fn_args = dict(function_call.args)
            tool_result = await _dispatch_tool(fn_name, fn_args)

            # Send function response back and continue loop
            function_response = genai.protos.Part(
                function_response=genai.protos.FunctionResponse(
                    name=fn_name,
                    response={"result": json.loads(tool_result)},
                )
            )
            message = ""  # consumed; next iter sends function response
            try:
                response = await asyncio.to_thread(
                    chat.send_message,
                    genai.protos.Content(parts=[function_response], role="user"),
                )
                _rate_deque.append(time.time())
                _increment_today_count()

                for part in response.candidates[0].content.parts:
                    if hasattr(part, "text") and part.text:
                        final_reply = part.text
                        break
                if final_reply:
                    break
            except Exception as e:
                if "429" in str(e) and retries < 3:
                    retries += 1
                    await asyncio.sleep(2 ** retries)
                    continue
                raise
        elif text_part:
            final_reply = text_part
            break

    if not final_reply:
        final_reply = "I wasn't able to complete that request. Please try again."

    # Serialize updated history
    updated_history = []
    for msg in chat.history:
        updated_history.append({
            "role": msg.role,
            "parts": [p.text if hasattr(p, "text") else str(p) for p in msg.parts],
        })

    return {"reply": final_reply, "history": updated_history}


def get_usage() -> dict:
    today_count = _get_today_count()
    return {
        "today_count": today_count,
        "limit": DAILY_LIMIT,
        "remaining": max(0, DAILY_LIMIT - today_count),
    }
