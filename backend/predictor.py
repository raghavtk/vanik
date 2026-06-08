"""
ML price prediction module.

Uses 1 year of OHLCV data + technical indicators as features, trains a
RandomForestRegressor, and predicts the next 7 / 14 / 30 calendar days.

Returns:
  {
    ticker, last_price, horizon_days,
    predicted_prices: [{date, predicted, lower, upper}],
    trend: "Bullish" | "Bearish" | "Neutral",
    trend_pct: float,          # expected % move over horizon
    model_r2: float,           # in-sample R² (0–1)
    feature_importance: {name: score},
    disclaimer: str
  }
"""

import json
from datetime import date, timedelta

import numpy as np
import pandas as pd
import pandas_ta as ta
from fastapi import HTTPException
from sklearn.ensemble import RandomForestRegressor, GradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import r2_score
from sklearn.model_selection import TimeSeriesSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

import cache
import data as data_module


# ── Feature engineering ───────────────────────────────────────────────────────

def _build_features(df: pd.DataFrame) -> pd.DataFrame:
    """Add all indicator-based features to a Close/Volume dataframe."""
    df = df.copy()

    # Price-derived
    df["return_1d"] = df["close"].pct_change(1)
    df["return_5d"] = df["close"].pct_change(5)
    df["return_10d"] = df["close"].pct_change(10)
    df["return_20d"] = df["close"].pct_change(20)

    # Volatility
    df["vol_10d"] = df["return_1d"].rolling(10).std()
    df["vol_20d"] = df["return_1d"].rolling(20).std()

    # Technicals
    df["rsi_14"] = ta.rsi(df["close"], length=14)
    df["rsi_7"] = ta.rsi(df["close"], length=7)

    macd_df = ta.macd(df["close"], fast=12, slow=26, signal=9)
    if macd_df is not None and not macd_df.empty:
        macd_col = [c for c in macd_df.columns if c.startswith("MACD_") and "s" not in c.lower() and "h" not in c.lower()]
        sig_col = [c for c in macd_df.columns if "MACDs" in c]
        hist_col = [c for c in macd_df.columns if "MACDh" in c]
        if macd_col:
            df["macd"] = macd_df[macd_col[0]]
        if sig_col:
            df["macd_signal"] = macd_df[sig_col[0]]
        if hist_col:
            df["macd_hist"] = macd_df[hist_col[0]]

    df["sma_10"] = ta.sma(df["close"], length=10)
    df["sma_20"] = ta.sma(df["close"], length=20)
    df["sma_50"] = ta.sma(df["close"], length=50)
    df["sma_200"] = ta.sma(df["close"], length=200)

    # Price relative to SMAs (normalised)
    for col in ["sma_10", "sma_20", "sma_50", "sma_200"]:
        df[f"price_vs_{col}"] = (df["close"] - df[col]) / df[col]

    # Bollinger Bands width
    bb = ta.bbands(df["close"], length=20)
    if bb is not None and not bb.empty:
        bbu = [c for c in bb.columns if "BBU" in c]
        bbl = [c for c in bb.columns if "BBL" in c]
        bbm = [c for c in bb.columns if "BBM" in c]
        if bbu and bbl and bbm:
            df["bb_width"] = (bb[bbu[0]] - bb[bbl[0]]) / bb[bbm[0]]
            df["bb_pct"] = (df["close"] - bb[bbl[0]]) / (bb[bbu[0]] - bb[bbl[0]])

    # Volume
    df["vol_ratio"] = df["volume"] / df["volume"].rolling(20).mean()

    # High/Low range
    df["hl_pct"] = (df["high"] - df["low"]) / df["close"]

    return df


def _make_target(df: pd.DataFrame, horizon: int) -> pd.Series:
    """Future return over `horizon` days as the regression target."""
    return df["close"].shift(-horizon) / df["close"] - 1


FEATURE_COLS = [
    "return_1d", "return_5d", "return_10d", "return_20d",
    "vol_10d", "vol_20d",
    "rsi_14", "rsi_7",
    "macd", "macd_signal", "macd_hist",
    "price_vs_sma_10", "price_vs_sma_20", "price_vs_sma_50", "price_vs_sma_200",
    "bb_width", "bb_pct",
    "vol_ratio", "hl_pct",
]


# ── Core prediction ───────────────────────────────────────────────────────────

def _predict_horizon(df: pd.DataFrame, horizon: int) -> tuple[float, float, float]:
    """
    Train on the first 80% of data, evaluate R², predict the next `horizon`-day
    forward return from the most recent row.

    Returns (predicted_return, r2, std_of_residuals)
    """
    feat_df = _build_features(df)
    feat_df["target"] = _make_target(feat_df, horizon)

    available_cols = [c for c in FEATURE_COLS if c in feat_df.columns]
    feat_df = feat_df.dropna(subset=available_cols + ["target"])

    if len(feat_df) < 60:
        raise ValueError("Not enough data for prediction (need ≥ 60 rows after dropna)")

    X = feat_df[available_cols].values
    y = feat_df["target"].values

    split = int(len(X) * 0.8)
    X_train, X_test = X[:split], X[split:]
    y_train, y_test = y[:split], y[split:]

    model = Pipeline([
        ("scaler", StandardScaler()),
        ("rf", RandomForestRegressor(n_estimators=200, max_depth=6, random_state=42, n_jobs=-1)),
    ])
    model.fit(X_train, y_train)

    y_pred_test = model.predict(X_test)
    r2 = float(r2_score(y_test, y_pred_test))
    residual_std = float(np.std(y_test - y_pred_test))

    # Predict on last known row (which has no target yet)
    last_features = feat_df[available_cols].iloc[[-1]].values
    predicted_return = float(model.predict(last_features)[0])

    # Feature importance from the RF inside the pipeline
    fi = dict(zip(available_cols, model.named_steps["rf"].feature_importances_))
    fi_top = dict(sorted(fi.items(), key=lambda x: -x[1])[:8])

    return predicted_return, r2, residual_std, fi_top


def compute_prediction(ticker: str, horizon_days: int = 30) -> dict:
    cache_key = f"prediction:{ticker}:{horizon_days}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        history = data_module.get_history(ticker, "1y")
        if len(history) < 80:
            raise ValueError("Need at least 80 trading days of history")

        df = pd.DataFrame(history)
        df["date"] = pd.to_datetime(df["date"])
        df = df.set_index("date").sort_index()

        last_price = float(df["close"].iloc[-1])
        last_date = df.index[-1].date()

        # Get predictions for each sub-horizon to build the curve
        sub_horizons = sorted({7, 14, min(horizon_days, 30), horizon_days})
        sub_horizons = sorted(set(h for h in sub_horizons if h <= 30))

        # Use the main horizon for R²/feature importance
        pred_return, r2, res_std, feat_imp = _predict_horizon(df, min(horizon_days, 30))

        # Build a daily prediction curve (linear interpolation between sub-horizon points)
        points = {}
        for h in sub_horizons:
            try:
                pr, _, _, _ = _predict_horizon(df, h)
                points[h] = pr
            except Exception:
                points[h] = pred_return * (h / horizon_days)

        # Interpolate day-by-day
        predicted_prices = []
        trading_days = 0
        cal_day = 0
        while trading_days < min(horizon_days, 30):
            cal_day += 1
            target_date = last_date + timedelta(days=cal_day)
            if target_date.weekday() >= 5:  # skip weekends
                continue
            trading_days += 1

            # Interpolate return for this trading day
            frac = trading_days / min(horizon_days, 30)
            # Use closest horizon points
            sorted_h = sorted(points.keys())
            interp_return = 0.0
            for i, h in enumerate(sorted_h):
                if trading_days <= h:
                    if i == 0:
                        interp_return = points[h] * (trading_days / h)
                    else:
                        prev_h = sorted_h[i - 1]
                        t = (trading_days - prev_h) / (h - prev_h)
                        interp_return = points[prev_h] + t * (points[h] - points[prev_h])
                    break
            else:
                interp_return = points[sorted_h[-1]]

            predicted_price = round(last_price * (1 + interp_return), 2)
            # Confidence band widens over time
            ci_width = res_std * last_price * (trading_days / min(horizon_days, 30)) ** 0.5
            predicted_prices.append({
                "date": str(target_date),
                "predicted": predicted_price,
                "lower": round(predicted_price - 1.96 * ci_width, 2),
                "upper": round(predicted_price + 1.96 * ci_width, 2),
            })

        final_pred_price = predicted_prices[-1]["predicted"] if predicted_prices else last_price
        trend_pct = round(((final_pred_price - last_price) / last_price) * 100, 2)

        if trend_pct > 2:
            trend = "Bullish"
        elif trend_pct < -2:
            trend = "Bearish"
        else:
            trend = "Neutral"

        result = {
            "ticker": ticker.upper(),
            "last_price": round(last_price, 2),
            "horizon_days": min(horizon_days, 30),
            "predicted_prices": predicted_prices,
            "trend": trend,
            "trend_pct": trend_pct,
            "model_r2": round(max(r2, 0.0), 4),
            "feature_importance": {k: round(v, 4) for k, v in feat_imp.items()},
            "disclaimer": "ML predictions are probabilistic estimates, not financial advice. Past model performance does not guarantee future accuracy.",
        }

        cache.set(cache_key, json.dumps(result), 1800)  # 30 min cache
        return result

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Prediction failed for {ticker}: {str(e)}")
