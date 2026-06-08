import json
import urllib.parse
from contextlib import asynccontextmanager
from datetime import date, datetime

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import agent as agent_module
import backtest as backtest_module
import cache
import data as data_module
import predictor as predictor_module
import signals as signals_module

load_dotenv()


@asynccontextmanager
async def lifespan(app: FastAPI):
    cache.init_db()
    yield


app = FastAPI(title="Stock Trading Helper", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Quote ────────────────────────────────────────────────────────────────────

@app.get("/quote/{ticker}")
async def quote(ticker: str):
    try:
        return data_module.get_quote(ticker.upper())
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── History ──────────────────────────────────────────────────────────────────

@app.get("/history/{ticker}")
async def history(ticker: str, period: str = Query("3mo")):
    try:
        return data_module.get_history(ticker.upper(), period)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Signals ──────────────────────────────────────────────────────────────────

@app.get("/signals/{ticker}")
async def signals(ticker: str):
    try:
        return signals_module.compute_signals(ticker.upper())
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Screener ─────────────────────────────────────────────────────────────────

@app.get("/screen")
async def screen(
    tickers: str = Query(...),
    min_pe: float | None = Query(None),
    max_pe: float | None = Query(None),
    min_volume: int | None = Query(None),
):
    try:
        ticker_list = [t.strip().upper() for t in tickers.split(",") if t.strip()]
        results = []
        for ticker in ticker_list:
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

                results.append({
                    **quote,
                    "pe_ratio": pe,
                    "sector": fundamentals.get("sector"),
                })
            except Exception:
                continue
        return results
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Portfolio ─────────────────────────────────────────────────────────────────

@app.get("/portfolio/summary")
async def portfolio_summary(holdings: str = Query(...)):
    try:
        parsed = json.loads(urllib.parse.unquote(holdings))
        results = []
        total_value = 0.0
        total_cost = 0.0

        for h in parsed:
            try:
                ticker = h["ticker"].upper()
                shares = float(h["shares"])
                avg_cost = float(h["avg_cost"])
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
            except Exception:
                continue

        return {
            "holdings": results,
            "total_value": round(total_value, 2),
            "total_gain_loss": round(total_value - total_cost, 2),
            "total_gain_loss_pct": round(((total_value - total_cost) / total_cost) * 100, 2) if total_cost else 0,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Earnings ──────────────────────────────────────────────────────────────────

@app.get("/earnings")
async def earnings(tickers: str = Query(...)):
    try:
        ticker_list = [t.strip().upper() for t in tickers.split(",") if t.strip()]
        results = []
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
                    "ticker": ticker,
                    "earnings_date": ed,
                    "days_away": days_away,
                })
            except Exception:
                results.append({"ticker": ticker, "earnings_date": None, "days_away": None})

        return results
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Prediction ───────────────────────────────────────────────────────────────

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
async def backtest(ticker: str, period: str = Query("1y")):
    try:
        return backtest_module.run_backtest(ticker.upper(), period)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Agent ─────────────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    message: str
    history: list = []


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
