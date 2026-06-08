import json

import pandas as pd
import pandas_ta as ta
from fastapi import HTTPException

import cache
import data as data_module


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
        df = df.set_index("date")
        df = df.rename(columns={"open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"})

        # RSI
        rsi_series = ta.rsi(df["Close"], length=14)
        rsi = float(rsi_series.dropna().iloc[-1]) if rsi_series is not None and not rsi_series.dropna().empty else 50.0

        # MACD
        macd_df = ta.macd(df["Close"], fast=12, slow=26, signal=9)
        if macd_df is not None and not macd_df.empty:
            macd_col = [c for c in macd_df.columns if c.startswith("MACD_") and "s" not in c.lower() and "h" not in c.lower()]
            signal_col = [c for c in macd_df.columns if "MACDs" in c]
            macd_val = float(macd_df[macd_col[0]].dropna().iloc[-1]) if macd_col else 0.0
            macd_signal_val = float(macd_df[signal_col[0]].dropna().iloc[-1]) if signal_col else 0.0
        else:
            macd_val = 0.0
            macd_signal_val = 0.0

        # SMAs
        sma50_series = ta.sma(df["Close"], length=50)
        sma200_series = ta.sma(df["Close"], length=200)
        sma50 = float(sma50_series.dropna().iloc[-1]) if sma50_series is not None and not sma50_series.dropna().empty else 0.0
        sma200 = float(sma200_series.dropna().iloc[-1]) if sma200_series is not None and not sma200_series.dropna().empty else 0.0

        golden_cross = sma50 > sma200

        # Scoring
        score = 0
        if rsi < 35:
            score += 2
        elif rsi > 70:
            score -= 2
        elif 35 <= rsi <= 50:
            score += 1
        elif 50 < rsi <= 70:
            score -= 1

        if macd_val > macd_signal_val:
            score += 1
        else:
            score -= 1

        if golden_cross:
            score += 2
        else:
            score -= 2

        if score >= 3:
            signal = "BUY"
        elif score <= -3:
            signal = "SELL"
        else:
            signal = "HOLD"

        result = {
            "ticker": ticker.upper(),
            "rsi": round(rsi, 2),
            "macd": round(macd_val, 4),
            "macd_signal": round(macd_signal_val, 4),
            "sma50": round(sma50, 2),
            "sma200": round(sma200, 2),
            "golden_cross": golden_cross,
            "signal": signal,
            "score": score,
        }

        cache.set(cache_key, json.dumps(result), 900)
        return result

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Signal computation failed for {ticker}: {str(e)}")
