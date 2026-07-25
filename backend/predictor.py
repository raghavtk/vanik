"""
ML price prediction module.

Uses 2 years of OHLCV data + technical indicators as features, validates a
RandomForestRegressor with purged walk-forward folds, and predicts the next
7 / 14 / 30 NYSE sessions.

Returns:
  {
    ticker, last_price, horizon_days,
    predicted_prices: [{date, predicted, lower, upper}],
    trend: "Bullish" | "Bearish" | "Neutral",
    trend_pct: float,
    model_r2: float,
    feature_importance: {name: score},
    disclaimer: str
  }
"""

import json
import numpy as np
import pandas as pd
from fastapi import HTTPException
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.model_selection import TimeSeriesSplit

import cache
import data as data_module
import indicators as ind


# ── Feature engineering ───────────────────────────────────────────────────────

def _build_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    close = df["close"]

    # Momentum
    df["return_1d"] = close.pct_change(1)
    df["return_5d"] = close.pct_change(5)
    df["return_10d"] = close.pct_change(10)
    df["return_20d"] = close.pct_change(20)

    # Volatility
    df["vol_10d"] = df["return_1d"].rolling(10).std()
    df["vol_20d"] = df["return_1d"].rolling(20).std()

    # RSI
    df["rsi_14"] = ind.rsi(close, 14)
    df["rsi_7"] = ind.rsi(close, 7)

    # MACD
    macd_line, signal_line, hist = ind.macd(close, 12, 26, 9)
    df["macd"] = macd_line
    df["macd_signal"] = signal_line
    df["macd_hist"] = hist

    # SMAs & price-relative features
    for n in [10, 20, 50, 200]:
        sma_val = ind.sma(close, n)
        df[f"sma_{n}"] = sma_val
        df[f"price_vs_sma_{n}"] = (close - sma_val) / sma_val

    # Bollinger Bands
    upper, lower, middle = ind.bbands(close, 20)
    band_width = upper - lower
    df["bb_width"] = band_width / middle.replace(0, np.nan)
    df["bb_pct"] = (close - lower) / band_width.replace(0, np.nan)

    # Volume
    df["vol_ratio"] = df["volume"] / df["volume"].rolling(20).mean()

    # High/low range
    df["hl_pct"] = (df["high"] - df["low"]) / close

    return df


FEATURE_COLS = [
    "return_1d", "return_5d", "return_10d", "return_20d",
    "vol_10d", "vol_20d",
    "rsi_14", "rsi_7",
    "macd", "macd_signal", "macd_hist",
    "price_vs_sma_10", "price_vs_sma_20", "price_vs_sma_50", "price_vs_sma_200",
    "bb_width", "bb_pct",
    "vol_ratio", "hl_pct",
]


def _make_model() -> Pipeline:
    return Pipeline([
        ("scaler", StandardScaler()),
        ("rf", RandomForestRegressor(n_estimators=120, max_depth=6, random_state=42, n_jobs=-1)),
    ])


def _predict_horizon(df: pd.DataFrame, horizon: int, validate: bool = True):
    feat_df = _build_features(df)
    feat_df["target"] = feat_df["close"].shift(-horizon) / feat_df["close"] - 1

    available_cols = [c for c in FEATURE_COLS if c in feat_df.columns]
    latest_features = feat_df.dropna(subset=available_cols)[available_cols].iloc[[-1]].values
    training_df = feat_df.dropna(subset=available_cols + ["target"])

    if len(training_df) < 60:
        raise ValueError("Not enough data after dropna")

    X = training_df[available_cols].values
    y = training_df["target"].values

    if validate:
        fold_truth = []
        fold_predictions = []
        splitter = TimeSeriesSplit(n_splits=3, gap=horizon)
        for train_index, test_index in splitter.split(X):
            fold_model = _make_model()
            fold_model.fit(X[train_index], y[train_index])
            fold_truth.extend(y[test_index])
            fold_predictions.extend(fold_model.predict(X[test_index]))
        y_test = np.asarray(fold_truth)
        y_pred_test = np.asarray(fold_predictions)
    else:
        split = max(1, int(len(X) * 0.8))
        y_test = y[split:]
        y_pred_test = np.zeros_like(y_test)

    r2 = float(r2_score(y_test, y_pred_test)) if validate else 0.0
    baseline_pred = np.zeros_like(y_test)
    baseline_r2 = float(r2_score(y_test, baseline_pred)) if validate else 0.0
    mae = float(mean_absolute_error(y_test, y_pred_test)) if validate else 0.0
    rmse = float(np.sqrt(mean_squared_error(y_test, y_pred_test))) if validate else 0.0
    residuals = y_test - y_pred_test
    # A held-out absolute-error quantile is an empirical, walk-forward interval
    # width. It is more honest than presenting a normal-theory confidence band.
    residual_q90 = float(np.quantile(np.abs(residuals), 0.90))
    direction_accuracy = float(np.mean(np.sign(y_test) == np.sign(y_pred_test)))

    model = _make_model()
    model.fit(X, y)
    predicted_return = float(model.predict(latest_features)[0])

    fi = dict(zip(available_cols, model.named_steps["rf"].feature_importances_))
    fi_top = dict(sorted(fi.items(), key=lambda x: -x[1])[:8])

    quality = {
        "r2": r2,
        "baseline_r2": baseline_r2,
        "mae_pct": mae * 100,
        "rmse_pct": rmse * 100,
        "test_samples": len(y_test),
        "direction_accuracy_pct": direction_accuracy * 100,
    }
    return predicted_return, quality, residual_q90, fi_top


def compute_prediction(ticker: str, horizon_days: int = 30) -> dict:
    horizon_days = min(horizon_days, 30)
    cache_key = f"prediction:{ticker}:{horizon_days}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        history = data_module.get_history(ticker, "2y")
        if len(history) < 80:
            raise ValueError("Need at least 80 trading days of history")

        df = pd.DataFrame(history)
        df["date"] = pd.to_datetime(df["date"])
        df = df.set_index("date").sort_index()

        last_price = float(df["close"].iloc[-1])
        last_date = df.index[-1].date()

        sub_horizons = sorted({7, 14, horizon_days})

        pred_return, quality, error_q90, feat_imp = _predict_horizon(df, horizon_days)

        points = {}
        for h in sub_horizons:
            try:
                pr, _, _, _ = _predict_horizon(df, h, validate=False)
                points[h] = pr
            except Exception:
                points[h] = pred_return * (h / horizon_days)

        # Build day-by-day prediction curve
        predicted_prices = []
        for trading_days, target_date in enumerate(
            data_module.next_trading_dates(last_date, horizon_days), start=1
        ):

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
            ci_width = error_q90 * last_price * (trading_days / horizon_days) ** 0.5
            predicted_prices.append({
                "date": str(target_date),
                "predicted": predicted_price,
                "lower": round(max(0, predicted_price - ci_width), 2),
                "upper": round(predicted_price + ci_width, 2),
            })

        final_pred_price = predicted_prices[-1]["predicted"] if predicted_prices else last_price
        trend_pct = round(((final_pred_price - last_price) / last_price) * 100, 2)

        model_quality = "weak" if quality["r2"] <= 0 else "limited" if quality["r2"] < 0.25 else "moderate"
        if model_quality == "weak":
            trend = "Unreliable"
        elif trend_pct > 2:
            trend = "Bullish"
        elif trend_pct < -2:
            trend = "Bearish"
        else:
            trend = "Neutral"

        result = {
            "ticker": ticker.upper(),
            "last_price": round(last_price, 2),
            "horizon_days": horizon_days,
            "predicted_prices": predicted_prices,
            "trend": trend,
            "trend_pct": trend_pct,
            "model_r2": round(quality["r2"], 4),
            "baseline_r2": round(quality["baseline_r2"], 4),
            "model_mae_pct": round(quality["mae_pct"], 2),
            "model_rmse_pct": round(quality["rmse_pct"], 2),
            "test_samples": quality["test_samples"],
            "direction_accuracy_pct": round(quality["direction_accuracy_pct"], 1),
            "baseline_label": "zero-return baseline",
            "model_edge_vs_baseline": round(quality["r2"] - quality["baseline_r2"], 4),
            "model_quality": model_quality,
            "uncertainty_label": "Empirical 90% walk-forward absolute-error range (not a guarantee)",
            "as_of": str(last_date),
            "feature_importance": {k: round(v, 4) for k, v in feat_imp.items()},
            "disclaimer": "ML predictions are probabilistic estimates, not financial advice. Past model performance does not guarantee future accuracy.",
        }

        cache.set(cache_key, json.dumps(result), 1800)
        return result

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Prediction failed for {ticker}: {str(e)}")
