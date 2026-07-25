import json
import logging
import time
import urllib.parse
from contextlib import asynccontextmanager
from datetime import date, datetime

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from starlette.types import ASGIApp, Receive, Scope, Send

import agent as agent_module
import backtest as backtest_module
import cache
import data as data_module
import metrics as metrics_module
import predictor as predictor_module
import research as research_module
import signals as signals_module
import mcp_calendar

load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("vanik")


@asynccontextmanager
async def lifespan(app: FastAPI):
    cache.init_db()
    metrics_module.init_metrics_table()
    research_module.init_db()
    yield


app = FastAPI(title="Vanik — Stock Trading Helper", lifespan=lifespan)


# ── Metrics middleware ────────────────────────────────────────────────────────
# Pure-ASGI middleware avoids BaseHTTPMiddleware's known header-stripping bug
# that can break CORSMiddleware.  It wraps the send channel to capture the
# status code, then records metrics after the response is sent.

def _normalise_path(path: str) -> str:
    parts = path.strip("/").split("/")
    if not parts or parts[0] == "":
        return "/"
    base = parts[0]
    if len(parts) >= 2 and base in ("quote", "history", "signals", "predict", "backtest"):
        return f"/{base}"
    return "/" + "/".join(parts)


def _extract_ticker(path: str, query: str) -> str | None:
    parts = path.strip("/").split("/")
    if len(parts) >= 2 and parts[0] in ("quote", "history", "signals", "predict", "backtest"):
        return parts[1].upper()
    for kv in query.split("&"):
        if kv.startswith("tickers="):
            return kv.split("=", 1)[1].split("%2C")[0].split(",")[0].upper()
    return None


_SKIP_PREFIXES = ("/metrics", "/health", "/docs", "/openapi", "/redoc", "/favicon")


class _MetricsMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope.get("method", "")
        path = scope.get("path", "")

        # Skip OPTIONS (CORS preflight) and non-instrumented paths
        if method == "OPTIONS" or any(path.startswith(p) for p in _SKIP_PREFIXES):
            await self.app(scope, receive, send)
            return

        cache.cache_hit_flag.set(False)
        t0 = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: dict) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            query = scope.get("query_string", b"").decode()
            duration_ms = (time.perf_counter() - t0) * 1000
            metrics_module.record(
                endpoint=_normalise_path(path),
                duration_ms=duration_ms,
                status_code=status_code,
                cache_hit=cache.cache_hit_flag.get(),
                ticker=_extract_ticker(path, query),
            )
            if status_code >= 500:
                logger.error(
                    "request_failed method=%s path=%s status=%s duration_ms=%.1f",
                    method, path, status_code, duration_ms,
                )


app.add_middleware(_MetricsMiddleware)


# CORS must be added LAST so it becomes the outermost middleware layer.
# allow_origin_regex covers both localhost and 127.0.0.1 on any port so
# the dev server works regardless of how the user opens the browser.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Quote ─────────────────────────────────────────────────────────────────────

@app.get("/quote/{ticker}")
async def quote(ticker: str):
    try:
        return data_module.get_quote(ticker.upper())
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── History ───────────────────────────────────────────────────────────────────

@app.get("/history/{ticker}")
async def history(ticker: str, period: str = Query("3mo")):
    try:
        return data_module.get_history(ticker.upper(), period)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Signals ───────────────────────────────────────────────────────────────────

@app.get("/signals/{ticker}")
async def signals_endpoint(ticker: str):
    try:
        return signals_module.compute_signals(ticker.upper())
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Screener ──────────────────────────────────────────────────────────────────

@app.get("/screen")
async def screen(
    tickers: str = Query(...),
    min_pe: float | None = Query(None),
    max_pe: float | None = Query(None),
    min_volume: int | None = Query(None),
):
    try:
        ticker_list = list(dict.fromkeys(t.strip().upper() for t in tickers.split(",") if t.strip()))
        if len(ticker_list) > 25:
            raise HTTPException(status_code=422, detail="Screening is limited to 25 tickers per request")
        if min_pe is not None and max_pe is not None and min_pe > max_pe:
            raise HTTPException(status_code=422, detail="Minimum P/E cannot exceed maximum P/E")
        results = []
        errors = []
        for ticker in ticker_list:
            try:
                q = data_module.get_quote(ticker)
                fundamentals = data_module.get_fundamentals(ticker)
                pe = fundamentals.get("pe_ratio")
                volume = q.get("avg_volume_3mo", 0)

                if min_pe is not None and (pe is None or pe < min_pe):
                    continue
                if max_pe is not None and (pe is None or pe > max_pe):
                    continue
                if min_volume is not None and volume < min_volume:
                    continue

                results.append({**q, "pe_ratio": pe, "sector": fundamentals.get("sector")})
            except Exception as exc:
                errors.append({"ticker": ticker, "code": "FETCH_FAILED", "message": str(exc)})
        return {"results": results, "errors": errors, "volume_basis": "3-month average daily volume"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Portfolio ─────────────────────────────────────────────────────────────────

class Holding(BaseModel):
    ticker: str = Field(min_length=1, max_length=10)
    shares: float = Field(gt=0)
    avg_cost: float = Field(gt=0)


class PortfolioRequest(BaseModel):
    holdings: list[Holding] = Field(max_length=200)


class PersistentHolding(Holding):
    category: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=500)


class HoldingsRequest(BaseModel):
    holdings: list[PersistentHolding] = Field(max_length=200)


class ScreenRequest(BaseModel):
    rules: dict
    sector: str | None = None
    market_cap: str | None = None
    limit: int = Field(default=100, ge=1, le=500)


class SavedScreenRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    rules: dict


class NoteRequest(BaseModel):
    note: str = Field(min_length=1, max_length=4000)


def _portfolio_summary(parsed: list[dict]) -> dict:
    try:
        results = []
        errors = []
        total_value = 0.0
        total_cost = 0.0

        for h in parsed:
            try:
                ticker = data_module.normalize_ticker(h["ticker"])
                shares = float(h["shares"])
                avg_cost = float(h["avg_cost"])
                if shares <= 0 or avg_cost <= 0:
                    raise ValueError("Shares and average cost must be positive")
                q = data_module.get_quote(ticker)
                current_price = q["price"]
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
                    "day_change_pct": q.get("change_pct", 0),
                    "as_of": q.get("as_of"),
                })
            except Exception as exc:
                errors.append({"ticker": str(h.get("ticker", "")).upper(), "code": "FETCH_FAILED", "message": str(exc)})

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
            "total_gain_loss_pct": round(((total_value - total_cost) / total_cost) * 100, 2) if total_cost else 0,
            "errors": errors,
            "warnings": warnings,
            "as_of": datetime.utcnow().isoformat() + "Z",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/portfolio/summary")
async def portfolio_summary_post(req: PortfolioRequest):
    return _portfolio_summary([h.model_dump() for h in req.holdings])


@app.get("/portfolio/summary")
async def portfolio_summary_legacy(holdings: str = Query(...)):
    """Backward-compatible endpoint; new clients should use POST JSON."""
    try:
        parsed = json.loads(urllib.parse.unquote(holdings))
        return _portfolio_summary(parsed)
    except (json.JSONDecodeError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f"Invalid holdings JSON: {exc}")


# ── Persistent research workspace ─────────────────────────────────────────────

@app.get("/research/metrics")
async def research_metrics():
    return {"metrics": research_module.metric_catalog()}


@app.get("/research/companies")
async def research_companies(q: str = Query(""), limit: int = Query(50, ge=1, le=200)):
    return {"results": research_module.list_companies(q, limit)}


@app.post("/research/sync-universe")
async def research_sync_universe():
    try:
        return research_module.sync_universe()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not sync SEC universe: {exc}")


@app.post("/research/company/{ticker}/refresh")
async def research_refresh_company(ticker: str, include_sec: bool = Query(True)):
    try:
        return research_module.refresh_company(ticker, include_sec)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not refresh {ticker.upper()}: {exc}")


@app.get("/research/company/{ticker}")
async def research_company(ticker: str):
    try:
        return research_module.get_company(ticker)
    except HTTPException as exc:
        if exc.status_code == 404:
            return research_module.refresh_company(ticker, include_sec=False)
        raise


@app.post("/research/screen")
async def research_screen(req: ScreenRequest):
    return research_module.screen_companies(req.rules, req.limit, req.sector, req.market_cap)


@app.get("/research/screens")
async def research_screens():
    return {"results": research_module.list_screens()}


@app.post("/research/screens")
async def research_save_screen(req: SavedScreenRequest):
    return research_module.save_screen(req.name, req.rules)


@app.get("/portfolio/holdings")
async def portfolio_holdings():
    return {"holdings": research_module.get_holdings()}


@app.put("/portfolio/holdings")
async def portfolio_replace_holdings(req: HoldingsRequest):
    return {"holdings": research_module.replace_holdings([holding.model_dump() for holding in req.holdings])}


@app.get("/portfolio/workspace")
async def portfolio_workspace():
    holdings = research_module.get_holdings()
    summary = _portfolio_summary(holdings) if holdings else {
        "holdings": [], "total_value": 0, "total_gain_loss": 0,
        "total_gain_loss_pct": 0, "errors": [], "warnings": [],
        "as_of": datetime.utcnow().isoformat() + "Z",
    }
    for row in summary["holdings"]:
        stored = next((holding for holding in holdings if holding["ticker"] == row["ticker"]), {})
        row["category"] = stored.get("category")
        try:
            company = research_module.get_company(row["ticker"])["company"]
        except Exception:
            company = {}
        row["sector"] = company.get("sector") or "Unclassified"
        market_cap = data_module.get_quote(row["ticker"]).get("market_cap", 0)
        row["market_cap"] = market_cap
        row["market_cap_bucket"] = (
            "Mega" if market_cap >= 200_000_000_000 else "Large" if market_cap >= 10_000_000_000
            else "Mid" if market_cap >= 2_000_000_000 else "Small" if market_cap >= 300_000_000
            else "Micro"
        )
    return summary


@app.post("/research/watchlist/{ticker}")
async def research_watchlist_add(ticker: str):
    return research_module.set_watchlist(ticker, True)


@app.delete("/research/watchlist/{ticker}")
async def research_watchlist_remove(ticker: str):
    return research_module.set_watchlist(ticker, False)


@app.post("/research/company/{ticker}/notes")
async def research_add_note(ticker: str, req: NoteRequest):
    return research_module.add_note(ticker, req.note)


# ── Earnings ──────────────────────────────────────────────────────────────────

@app.get("/earnings")
async def earnings(tickers: str = Query(...)):
    try:
        ticker_list = [t.strip().upper() for t in tickers.split(",") if t.strip()]
        results = []
        errors = []
        today = date.today()

        for ticker in ticker_list:
            try:
                ed = data_module.get_earnings_date(ticker)
                days_away = None
                if ed:
                    try:
                        ed_date = datetime.fromisoformat(ed).date()
                        days_away = (ed_date - today).days
                    except Exception:
                        pass
                results.append({
                    "ticker": ticker, "earnings_date": ed, "days_away": days_away,
                    "source": "yfinance", "status": "scheduled" if ed else "unknown",
                })
            except Exception as exc:
                results.append({"ticker": ticker, "earnings_date": None, "days_away": None, "source": "yfinance", "status": "unknown"})
                errors.append({"ticker": ticker, "code": "FETCH_FAILED", "message": str(exc)})

        return {"results": results, "errors": errors}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Prediction ────────────────────────────────────────────────────────────────

@app.get("/predict/{ticker}")
async def predict(ticker: str, horizon: int = Query(30, ge=7, le=30)):
    try:
        return predictor_module.compute_prediction(ticker.upper(), horizon)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Backtest ──────────────────────────────────────────────────────────────────

@app.get("/backtest/{ticker}")
async def backtest(
    ticker: str,
    period: str = Query("1y"),
    transaction_cost_bps: float = Query(0, ge=0, le=500),
    slippage_bps: float = Query(0, ge=0, le=500),
):
    try:
        return backtest_module.run_backtest(
            ticker.upper(), period,
            transaction_cost_bps=transaction_cost_bps,
            slippage_bps=slippage_bps,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Agent ─────────────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: list = Field(default_factory=list, max_length=40)


@app.post("/agent/chat")
async def agent_chat(req: ChatRequest):
    try:
        result = await agent_module.run_agent(req.message, req.history)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/agent/usage")
async def agent_usage():
    try:
        return agent_module.get_usage()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class CalendarRequest(BaseModel):
    ticker: str = Field(min_length=1, max_length=10)
    earnings_date: date
    note: str = Field(default="", max_length=500)


@app.post("/calendar/earnings")
async def calendar_earnings(req: CalendarRequest):
    ticker = data_module.normalize_ticker(req.ticker)
    result = await mcp_calendar.add_earnings_reminder(ticker, str(req.earnings_date), req.note)
    if result.get("status") == "error":
        raise HTTPException(status_code=503, detail=result.get("message", "Calendar unavailable"))
    return result


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "time": datetime.utcnow().isoformat() + "Z",
        "providers": {
            "yfinance": "configured",
            "alpha_vantage": "configured" if data_module.ALPHA_VANTAGE_KEY else "not_configured",
            "gemini": "configured" if agent_module.GEMINI_API_KEY else "not_configured",
        },
    }


# ── Metrics ───────────────────────────────────────────────────────────────────

@app.get("/metrics/summary")
async def metrics_summary():
    try:
        return metrics_module.get_summary()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/metrics/history")
async def metrics_history(hours: int = Query(24, ge=1, le=168)):
    try:
        return metrics_module.get_history(hours)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.delete("/metrics")
async def metrics_clear():
    try:
        return metrics_module.clear()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/metrics/probe")
async def metrics_probe(ticker: str = Query("AAPL")):
    """
    Fires each heavy module once (bypassing cache) and returns per-probe
    timing, status, and cache hit flag.
    """
    ticker = ticker.upper()
    probes = []
    total_start = time.perf_counter()

    # Invalidate cache for fresh readings
    for key_prefix in ("quote", "history", "signals", "prediction", "backtest"):
        cache.invalidate(f"{key_prefix}:{ticker}")
        cache.invalidate(f"{key_prefix}:{ticker}:3mo")
        cache.invalidate(f"{key_prefix}:{ticker}:1y")
        cache.invalidate(f"{key_prefix}:{ticker}:30")

    def run_probe(name: str, fn, *args):
        cache.cache_hit_flag.set(False)
        t0 = time.perf_counter()
        status = "ok"
        error = None
        try:
            fn(*args)
        except Exception as exc:
            status = "error"
            error = str(exc)
        duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        hit = cache.cache_hit_flag.get()
        return {
            "name": name,
            "duration_ms": duration_ms,
            "status": status,
            "cache_hit": hit,
            **({"error": error} if error else {}),
        }

    probes.append(run_probe("Quote", data_module.get_quote, ticker))
    probes.append(run_probe("History (3mo)", data_module.get_history, ticker, "3mo"))
    probes.append(run_probe("Signals", signals_module.compute_signals, ticker))
    probes.append(run_probe("Prediction (30d)", predictor_module.compute_prediction, ticker, 30))
    probes.append(run_probe("Backtest (1y)", backtest_module.run_backtest, ticker))

    total_ms = round((time.perf_counter() - total_start) * 1000, 1)

    return {
        "ticker": ticker,
        "probes": probes,
        "total_ms": total_ms,
        "timestamp": datetime.utcnow().isoformat(),
    }
