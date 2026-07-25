import json

import pandas as pd
from fastapi import HTTPException

import cache
import data as data_module
import indicators as ind


def score_indicators(rsi: float, macd_value: float, macd_signal: float,
                     sma50: float, sma200: float) -> tuple[str, int]:
    """Return the canonical Vanik signal and score (range -5..5)."""
    score = 0
    if rsi < 35:
        score += 2
    elif rsi > 70:
        score -= 2
    elif rsi <= 50:
        score += 1
    else:
        score -= 1
    score += 1 if macd_value > macd_signal else -1
    score += 2 if sma50 > sma200 else -2
    return ("BUY" if score >= 3 else "SELL" if score <= -3 else "HOLD", score)


def explain_indicators(rsi: float, macd_value: float, macd_signal: float,
                       sma50: float, sma200: float) -> list[dict]:
    rsi_score = 2 if rsi < 35 else -2 if rsi > 70 else 1 if rsi <= 50 else -1
    return [
        {
            "indicator": "RSI (14)", "contribution": rsi_score, "value": round(rsi, 2),
            "explanation": "Lower RSI adds positive momentum-reversion context; high RSI adds caution.",
        },
        {
            "indicator": "MACD (12, 26, 9)", "contribution": 1 if macd_value > macd_signal else -1,
            "value": round(macd_value - macd_signal, 4),
            "explanation": "MACD above its signal line indicates positive recent momentum.",
        },
        {
            "indicator": "50/200-day trend", "contribution": 2 if sma50 > sma200 else -2,
            "value": round(sma50 - sma200, 2),
            "explanation": "The 50-day average above the 200-day average indicates a positive long-term trend.",
        },
    ]


def _latest_cross(sma50: pd.Series, sma200: pd.Series) -> tuple[str | None, str | None]:
    aligned = pd.concat([sma50.rename("fast"), sma200.rename("slow")], axis=1).dropna()
    if len(aligned) < 2:
        return None, None
    above = aligned["fast"] > aligned["slow"]
    changes = above.ne(above.shift()).iloc[1:]
    if not changes.any():
        return None, None
    cross_date = changes[changes].index[-1]
    return ("golden" if bool(above.loc[cross_date]) else "death", str(cross_date.date()))


def compute_signals(ticker: str) -> dict:
    cache_key = f"signals:{ticker}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        history = data_module.get_history(ticker, "1y")
        if not history:
            raise ValueError("Empty history returned")

        df = pd.DataFrame(history)
        df["date"] = pd.to_datetime(df["date"])
        df = df.set_index("date").sort_index()

        close = df["close"]

        # RSI
        rsi_series = ind.rsi(close, length=14)
        rsi = float(rsi_series.dropna().iloc[-1]) if not rsi_series.dropna().empty else 50.0

        # MACD
        macd_line, signal_line, _ = ind.macd(close, fast=12, slow=26, signal=9)
        macd_val = float(macd_line.dropna().iloc[-1]) if not macd_line.dropna().empty else 0.0
        macd_signal_val = float(signal_line.dropna().iloc[-1]) if not signal_line.dropna().empty else 0.0

        # SMAs
        sma50_series = ind.sma(close, 50)
        sma200_series = ind.sma(close, 200)
        sma50 = float(sma50_series.dropna().iloc[-1]) if not sma50_series.dropna().empty else 0.0
        sma200 = float(sma200_series.dropna().iloc[-1]) if not sma200_series.dropna().empty else 0.0

        above_sma200 = sma50 > sma200
        cross_type, cross_date = _latest_cross(sma50_series, sma200_series)
        signal, score = score_indicators(rsi, macd_val, macd_signal_val, sma50, sma200)

        result = {
            "ticker": ticker.upper(),
            "rsi": round(rsi, 2),
            "macd": round(macd_val, 4),
            "macd_signal": round(macd_signal_val, 4),
            "sma50": round(sma50, 2),
            "sma200": round(sma200, 2),
            "golden_cross": above_sma200,
            "sma_position": "above" if above_sma200 else "below",
            "latest_cross": cross_type,
            "latest_cross_date": cross_date,
            "signal": signal,
            "score": score,
            "score_max": 5,
            "assessment": "positive" if score >= 3 else "negative" if score <= -3 else "mixed",
            "breakdown": explain_indicators(rsi, macd_val, macd_signal_val, sma50, sma200),
            "methodology": "A descriptive technical snapshot from daily RSI, MACD, and moving averages. It is not a recommendation.",
            "as_of": str(df.index[-1].date()),
            "source": "yfinance daily bars",
        }

        cache.set(cache_key, json.dumps(result), 900)
        return result

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Signal computation failed for {ticker}: {str(e)}")
