import time

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import backtest
import cache
import data
import indicators
import main
import predictor
import signals


def test_indicator_reference_values():
    values = pd.Series([1.0, 2.0, 3.0, 4.0, 5.0])
    assert indicators.sma(values, 3).iloc[-1] == pytest.approx(4.0)
    assert indicators.rsi(pd.Series(range(1, 30)), 14).iloc[-1] == pytest.approx(100.0)
    assert indicators.rsi(pd.Series([5.0] * 30), 14).iloc[-1] == pytest.approx(50.0)


def test_signal_score_boundaries():
    assert signals.score_indicators(20, 1, 0, 200, 100) == ("BUY", 5)
    assert signals.score_indicators(80, -1, 0, 100, 200) == ("SELL", -5)
    assert signals.score_indicators(45, -1, 0, 100, 200) == ("HOLD", -2)


@pytest.mark.parametrize("ticker", ["", "../AAPL", "AAPL?", "TOO-LONG-SYMBOL"])
def test_ticker_validation_rejects_malformed_values(ticker):
    with pytest.raises(Exception) as exc:
        data.normalize_ticker(ticker)
    assert getattr(exc.value, "status_code", None) == 422


def test_cache_ttl_and_expired_cleanup(tmp_path, monkeypatch):
    monkeypatch.setattr(cache, "DB_PATH", tmp_path / "cache.db")
    cache.set("quote:TEST", "fresh", 30)
    assert cache.get("quote:TEST") == "fresh"
    cache.set("quote:OLD", "old", -1)
    assert cache.get("quote:OLD") is None


def test_portfolio_request_validation():
    with TestClient(main.app) as client:
        response = client.post(
            "/portfolio/summary",
            json={"holdings": [{"ticker": "AAPL", "shares": -1, "avg_cost": 100}]},
        )
    assert response.status_code == 422


def test_screener_reports_partial_errors(monkeypatch):
    def fake_quote(ticker):
        if ticker == "BAD":
            raise RuntimeError("provider unavailable")
        return {"ticker": ticker, "price": 10, "avg_volume_3mo": 1_000, "volume": 900}

    monkeypatch.setattr(main.data_module, "get_quote", fake_quote)
    monkeypatch.setattr(
        main.data_module,
        "get_fundamentals",
        lambda ticker: {"pe_ratio": 15, "sector": "Technology"},
    )
    with TestClient(main.app) as client:
        response = client.get("/screen", params={"tickers": "GOOD,BAD"})
    payload = response.json()
    assert response.status_code == 200
    assert [row["ticker"] for row in payload["results"]] == ["GOOD"]
    assert payload["errors"][0]["ticker"] == "BAD"


def test_backtest_honors_period_and_cost_inputs(monkeypatch):
    periods = []
    dates = pd.bdate_range("2024-01-01", periods=260)
    close = 100 + np.sin(np.arange(260) / 8) * 8 + np.arange(260) * 0.05
    history = [
        {
            "date": str(day.date()),
            "open": float(price * 1.001),
            "high": float(price * 1.01),
            "low": float(price * 0.99),
            "close": float(price),
            "volume": 1_000_000,
        }
        for day, price in zip(dates, close)
    ]

    def fake_history(ticker, period):
        periods.append(period)
        return history

    monkeypatch.setattr(backtest.data_module, "get_history", fake_history)
    monkeypatch.setattr(backtest.cache, "get", lambda key: None)
    monkeypatch.setattr(backtest.cache, "set", lambda *args: None)
    result = backtest.run_backtest(
        "TEST", "2y", transaction_cost_bps=10, slippage_bps=5
    )
    assert periods == ["2y"]
    assert result["period"] == "2y"
    assert result["transaction_cost_bps"] == 10
    assert result["slippage_bps"] == 5
    assert result["as_of"] == str(dates[-1].date())


def test_prediction_uses_purged_walk_forward_validation(monkeypatch):
    class DummyForest:
        feature_importances_ = np.ones(len(predictor.FEATURE_COLS)) / len(predictor.FEATURE_COLS)

    class DummyModel:
        def __init__(self):
            self.named_steps = {"rf": DummyForest()}

        def fit(self, x, y):
            return self

        def predict(self, x):
            return np.zeros(len(x))

    monkeypatch.setattr(predictor, "_make_model", DummyModel)
    dates = pd.bdate_range("2023-01-01", periods=340)
    base = np.linspace(100, 140, len(dates))
    frame = pd.DataFrame({
        "open": base,
        "high": base + 1,
        "low": base - 1,
        "close": base + np.sin(np.arange(len(dates)) / 5),
        "volume": np.linspace(1_000_000, 1_200_000, len(dates)),
    }, index=dates)
    _, quality, _, _ = predictor._predict_horizon(frame, 14)
    assert quality["test_samples"] > 0
    assert quality["baseline_r2"] == pytest.approx(quality["r2"])
