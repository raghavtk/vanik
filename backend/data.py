import json
import os
from datetime import datetime

import yfinance as yf
from dotenv import load_dotenv
from fastapi import HTTPException
from tenacity import retry, stop_after_attempt, wait_exponential

import cache

load_dotenv()

ALPHA_VANTAGE_KEY = os.getenv("ALPHA_VANTAGE_KEY", "")


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=1, max=8))
def get_quote(ticker: str) -> dict:
    cache_key = f"quote:{ticker}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        t = yf.Ticker(ticker)
        fi = t.fast_info
        result = {
            "ticker": ticker.upper(),
            "price": round(float(fi.last_price or 0), 2),
            "change_pct": round(float(getattr(fi, "three_month_return", 0) or 0) * 100, 2),
            "volume": int(fi.three_month_average_volume or 0),
            "week_52_high": round(float(fi.year_high or 0), 2),
            "week_52_low": round(float(fi.year_low or 0), 2),
            "market_cap": int(fi.market_cap or 0),
        }
        # Get day change from history
        try:
            hist = t.history(period="2d")
            if len(hist) >= 2:
                prev_close = hist["Close"].iloc[-2]
                curr_close = hist["Close"].iloc[-1]
                result["change_pct"] = round(((curr_close - prev_close) / prev_close) * 100, 2)
                result["price"] = round(float(curr_close), 2)
        except Exception:
            pass

        cache.set(cache_key, json.dumps(result), 300)
        return result
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Could not fetch {ticker}: {str(e)}")


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=1, max=8))
def get_history(ticker: str, period: str = "3mo") -> list[dict]:
    valid_periods = {"1mo", "3mo", "6mo", "1y"}
    if period not in valid_periods:
        period = "3mo"

    cache_key = f"history:{ticker}:{period}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        t = yf.Ticker(ticker)
        hist = t.history(period=period)
        result = [
            {
                "date": str(idx.date()),
                "open": round(float(row["Open"]), 2),
                "high": round(float(row["High"]), 2),
                "low": round(float(row["Low"]), 2),
                "close": round(float(row["Close"]), 2),
                "volume": int(row["Volume"]),
            }
            for idx, row in hist.iterrows()
        ]
        cache.set(cache_key, json.dumps(result), 1800)
        return result
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Could not fetch history for {ticker}: {str(e)}")


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=1, max=8))
def get_fundamentals(ticker: str) -> dict:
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
