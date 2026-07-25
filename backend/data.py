import json
import os
import re
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import yfinance as yf
import exchange_calendars as xcals
import pandas as pd
from dotenv import load_dotenv
from fastapi import HTTPException
from tenacity import retry, stop_after_attempt, wait_exponential

import cache

load_dotenv()

ALPHA_VANTAGE_KEY = os.getenv("ALPHA_VANTAGE_KEY", "")
TICKER_RE = re.compile(r"^[A-Z][A-Z0-9.-]{0,9}$")
NYSE = xcals.get_calendar("XNYS")


def normalize_ticker(ticker: str) -> str:
    value = ticker.strip().upper()
    if not TICKER_RE.fullmatch(value):
        raise HTTPException(status_code=422, detail=f"Invalid ticker symbol: {ticker!r}")
    return value


def _market_state() -> str:
    now = datetime.now(ZoneInfo("America/New_York"))
    if not NYSE.is_session(pd.Timestamp(now.date())):
        return "closed"
    if NYSE.is_open_on_minute(pd.Timestamp.now(tz="UTC")):
        return "open"
    minutes = now.hour * 60 + now.minute
    if 570 <= minutes < 960:
        return "open"
    if 240 <= minutes < 570:
        return "pre_market"
    if 960 <= minutes < 1200:
        return "after_hours"
    return "closed"


def next_trading_dates(after_date, count: int) -> list:
    """Return upcoming NYSE session dates, excluding ``after_date``."""
    start = pd.Timestamp(after_date) + pd.Timedelta(days=1)
    end = start + pd.Timedelta(days=max(count * 3, 30))
    sessions = NYSE.sessions_in_range(start, end)
    return [session.date() for session in sessions[:count]]


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=1, max=8))
def get_quote(ticker: str) -> dict:
    ticker = normalize_ticker(ticker)
    cache_key = f"quote:{ticker}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        t = yf.Ticker(ticker)
        fi = t.fast_info
        fetched_at = datetime.now(timezone.utc).isoformat()
        result = {
            "ticker": ticker.upper(),
            "price": round(float(fi.last_price or 0), 2),
            "change_pct": None,
            "volume": 0,
            "avg_volume_3mo": int(fi.three_month_average_volume or 0),
            "week_52_high": round(float(fi.year_high or 0), 2),
            "week_52_low": round(float(fi.year_low or 0), 2),
            "market_cap": int(fi.market_cap or 0),
            "as_of": fetched_at,
            "source": "yfinance",
            "market_state": _market_state(),
        }
        # Get day change from history
        try:
            hist = t.history(period="2d")
            if not hist.empty:
                latest = hist.iloc[-1]
                result["price"] = round(float(latest["Close"]), 2)
                result["volume"] = int(latest.get("Volume", 0) or 0)
                result["as_of"] = hist.index[-1].isoformat()
            if len(hist) >= 2:
                prev_close = hist["Close"].iloc[-2]
                curr_close = hist["Close"].iloc[-1]
                result["change_pct"] = round(((curr_close - prev_close) / prev_close) * 100, 2)
        except Exception:
            pass

        quote_ttl = 60 if result["market_state"] == "open" else 120 if result["market_state"] in {"pre_market", "after_hours"} else 300
        cache.set(cache_key, json.dumps(result), quote_ttl)
        return result
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Could not fetch {ticker}: {str(e)}")


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=1, max=8))
def get_history(ticker: str, period: str = "3mo") -> list[dict]:
    ticker = normalize_ticker(ticker)
    valid_periods = {"1mo", "3mo", "6mo", "1y", "2y"}
    if period not in valid_periods:
        period = "3mo"

    cache_key = f"history:{ticker}:{period}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        t = yf.Ticker(ticker)
        hist = t.history(period=period)
        if hist.empty:
            raise ValueError("No price history returned")
        fetched_at = datetime.now(timezone.utc).isoformat()
        result = [
            {
                "date": str(idx.date()),
                "open": round(float(row["Open"]), 2),
                "high": round(float(row["High"]), 2),
                "low": round(float(row["Low"]), 2),
                "close": round(float(row["Close"]), 2),
                "volume": int(row["Volume"]),
                "as_of": idx.isoformat(),
                "fetched_at": fetched_at,
                "source": "yfinance",
            }
            for idx, row in hist.iterrows()
        ]
        cache.set(cache_key, json.dumps(result), 900 if _market_state() == "open" else 1800)
        return result
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Could not fetch history for {ticker}: {str(e)}")


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=1, max=8))
def get_fundamentals(ticker: str) -> dict:
    ticker = normalize_ticker(ticker)
    cache_key = f"fundamentals:{ticker}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    result = _fetch_alpha_vantage_fundamentals(ticker)
    if not result:
        result = _fetch_yfinance_fundamentals(ticker)

    cache.set(cache_key, json.dumps(result), 86400)
    return result


def _fetch_alpha_vantage_fundamentals(ticker: str) -> dict | None:
    if not ALPHA_VANTAGE_KEY or ALPHA_VANTAGE_KEY == "your_key_here":
        return None
    try:
        import urllib.request
        url = (
            f"https://www.alphavantage.co/query?function=OVERVIEW"
            f"&symbol={ticker}&apikey={ALPHA_VANTAGE_KEY}"
        )
        with urllib.request.urlopen(url, timeout=10) as resp:
            data = json.loads(resp.read())

        if not data or "Symbol" not in data:
            return None

        eps = data.get("EPS", "N/A")
        pe = data.get("PERatio", "N/A")
        earnings_date = data.get("NextEarningsDate", None)

        return {
            "pe_ratio": float(pe) if pe not in ("None", "N/A", "-") else None,
            "eps": float(eps) if eps not in ("None", "N/A", "-") else None,
            "earnings_date": earnings_date,
            "sector": data.get("Sector", "N/A"),
            "description": data.get("Description", "N/A")[:500] if data.get("Description") else "N/A",
        }
    except Exception:
        return None


def _fetch_yfinance_fundamentals(ticker: str) -> dict:
    try:
        info = yf.Ticker(ticker).info
        earnings_date = None
        try:
            cal = yf.Ticker(ticker).calendar
            if cal is not None and not cal.empty:
                earnings_date = str(cal.iloc[0, 0].date()) if hasattr(cal.iloc[0, 0], "date") else None
        except Exception:
            pass

        return {
            "pe_ratio": info.get("trailingPE") or info.get("forwardPE"),
            "eps": info.get("trailingEps"),
            "earnings_date": earnings_date,
            "sector": info.get("sector", "N/A"),
            "description": (info.get("longBusinessSummary", "N/A") or "N/A")[:500],
        }
    except Exception:
        return {
            "pe_ratio": None,
            "eps": None,
            "earnings_date": None,
            "sector": "N/A",
            "description": "N/A",
        }


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=1, max=8))
def get_earnings_date(ticker: str) -> str | None:
    ticker = normalize_ticker(ticker)
    cache_key = f"earnings:{ticker}"
    cached = cache.get(cache_key)
    if cached:
        data = json.loads(cached)
        return data.get("date")

    try:
        t = yf.Ticker(ticker)
        cal = t.calendar
        date_str = None
        if cal is not None and not cal.empty:
            val = cal.iloc[0, 0]
            if hasattr(val, "date"):
                date_str = str(val.date())
            else:
                date_str = str(val)
        cache.set(cache_key, json.dumps({"date": date_str}), 3600)
        return date_str
    except Exception:
        cache.set(cache_key, json.dumps({"date": None}), 3600)
        return None
