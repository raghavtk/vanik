"""
Strategy backtester — complex skill.

Replays the signals.py BUY/SELL/HOLD logic day-by-day on historical OHLCV data
and produces performance analytics comparable to a quantitative fund report.

Algorithm:
  - Walk forward through each trading day with a 200-day look-back window.
  - Re-compute RSI, MACD, SMA50/200 on the window ending at that day.
  - Derive a BUY/SELL/HOLD signal using the same scoring from signals.py.
  - Simulate a simple long-only strategy:
      BUY  → enter full position at next-day open (if not already in)
      SELL → exit full position at next-day open (if in position)
      HOLD → do nothing
  - Starting capital: $10,000.

Returns analytics:
  total_return_pct, buy_hold_return_pct,
  sharpe_ratio, max_drawdown_pct, win_rate_pct,
  num_trades, avg_trade_return_pct,
  equity_curve: [{date, portfolio_value, benchmark_value, signal}]
  trade_log: [{entry_date, entry_price, exit_date, exit_price, return_pct, signal}]
"""

import json
from typing import Optional

import numpy as np
import pandas as pd
import pandas_ta as ta
from fastapi import HTTPException

import cache
import data as data_module


INITIAL_CAPITAL = 10_000.0
RISK_FREE_RATE = 0.045  # annualised (approx US T-bill rate)


def _compute_signal_for_window(window: pd.DataFrame) -> tuple[str, int]:
    """
    Given a OHLCV window, compute the same signal as signals.py.
    Returns (signal_str, score).
    """
    close = window["close"]

    rsi_s = ta.rsi(close, length=14)
    rsi = float(rsi_s.dropna().iloc[-1]) if rsi_s is not None and not rsi_s.dropna().empty else 50.0

    macd_df = ta.macd(close, fast=12, slow=26, signal=9)
    if macd_df is not None and not macd_df.empty:
        mc = [c for c in macd_df.columns if c.startswith("MACD_") and "s" not in c.lower() and "h" not in c.lower()]
        sc = [c for c in macd_df.columns if "MACDs" in c]
        macd_val = float(macd_df[mc[0]].dropna().iloc[-1]) if mc else 0.0
        macd_sig = float(macd_df[sc[0]].dropna().iloc[-1]) if sc else 0.0
    else:
        macd_val = macd_sig = 0.0

    sma50_s = ta.sma(close, length=50)
    sma200_s = ta.sma(close, length=200)
    sma50 = float(sma50_s.dropna().iloc[-1]) if sma50_s is not None and not sma50_s.dropna().empty else 0.0
    sma200 = float(sma200_s.dropna().iloc[-1]) if sma200_s is not None and not sma200_s.dropna().empty else 0.0

    score = 0
    if rsi < 35:
        score += 2
    elif rsi > 70:
        score -= 2
    elif 35 <= rsi <= 50:
        score += 1
    elif 50 < rsi <= 70:
        score -= 1

    score += 1 if macd_val > macd_sig else -1
    score += 2 if sma50 > sma200 else -2

    if score >= 3:
        return "BUY", score
    elif score <= -3:
        return "SELL", score
    else:
        return "HOLD", score


def run_backtest(
    ticker: str,
    period: str = "1y",
    initial_capital: float = INITIAL_CAPITAL,
) -> dict:
    cache_key = f"backtest:{ticker}:{period}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        history = data_module.get_history(ticker, "1y")
        if len(history) < 220:
            # Try to get max data — fall back to what we have
            if len(history) < 60:
                raise ValueError("Need at least 60 rows of history to backtest")

        df = pd.DataFrame(history)
        df["date"] = pd.to_datetime(df["date"])
        df = df.set_index("date").sort_index()

        LOOKBACK = min(200, len(df) - 20)
        START_IDX = LOOKBACK  # first day we can compute signals

        if START_IDX >= len(df) - 1:
            raise ValueError("Not enough data after the lookback window")

        # ── Simulation ───────────────────────────────────────────────────────
        cash = initial_capital
        shares = 0.0
        in_position = False
        pending_action: Optional[str] = None  # action decided today, executed tomorrow

        equity_curve = []
        trade_log = []
        current_trade: Optional[dict] = None

        dates = df.index
        closes = df["close"].values
        opens = df["open"].values

        # Signal for each day (computed on window ending on that day)
        signals_by_day: list[tuple[str, int]] = []
        for i in range(START_IDX, len(df)):
            window = df.iloc[max(0, i - LOOKBACK + 1): i + 1]
            sig, score = _compute_signal_for_window(window)
            signals_by_day.append((sig, score))

        benchmark_start = closes[START_IDX]
        benchmark_shares = initial_capital / benchmark_start

        for step, i in enumerate(range(START_IDX, len(df))):
            date_str = str(dates[i].date())
            close = closes[i]

            # Execute pending action at today's open (from yesterday's signal)
            if pending_action == "BUY" and not in_position and cash > 0:
                entry_price = opens[i]
                shares = cash / entry_price
                cash = 0.0
                in_position = True
                current_trade = {
                    "entry_date": date_str,
                    "entry_price": round(entry_price, 2),
                    "signal": "BUY",
                }
            elif pending_action == "SELL" and in_position:
                exit_price = opens[i]
                proceeds = shares * exit_price
                trade_return_pct = round(((exit_price - current_trade["entry_price"]) / current_trade["entry_price"]) * 100, 2)
                trade_log.append({
                    **current_trade,
                    "exit_date": date_str,
                    "exit_price": round(exit_price, 2),
                    "return_pct": trade_return_pct,
                })
                cash = proceeds
                shares = 0.0
                in_position = False
                current_trade = None

            # Portfolio value at close
            portfolio_value = cash + (shares * close)
            benchmark_value = benchmark_shares * close

            sig, score = signals_by_day[step]
            pending_action = sig if sig in ("BUY", "SELL") else None

            equity_curve.append({
                "date": date_str,
                "portfolio_value": round(portfolio_value, 2),
                "benchmark_value": round(benchmark_value, 2),
                "signal": sig,
                "score": score,
            })

        # Close any open position at final close
        if in_position and current_trade:
            final_price = closes[-1]
            final_date = str(dates[-1].date())
            trade_return_pct = round(((final_price - current_trade["entry_price"]) / current_trade["entry_price"]) * 100, 2)
            trade_log.append({
                **current_trade,
                "exit_date": final_date,
                "exit_price": round(final_price, 2),
                "return_pct": trade_return_pct,
                "note": "Position closed at end of backtest period",
            })
            cash += shares * final_price

        final_portfolio = cash
        final_benchmark = benchmark_shares * closes[-1]

        total_return_pct = round(((final_portfolio - initial_capital) / initial_capital) * 100, 2)
        buy_hold_return_pct = round(((final_benchmark - initial_capital) / initial_capital) * 100, 2)

        # ── Risk metrics ─────────────────────────────────────────────────────
        pv_series = pd.Series([e["portfolio_value"] for e in equity_curve])
        daily_returns = pv_series.pct_change().dropna()

        # Sharpe ratio (annualised, assuming 252 trading days)
        excess = daily_returns - (RISK_FREE_RATE / 252)
        sharpe = float((excess.mean() / excess.std()) * np.sqrt(252)) if excess.std() > 0 else 0.0

        # Maximum drawdown
        rolling_max = pv_series.cummax()
        drawdown = (pv_series - rolling_max) / rolling_max
        max_drawdown_pct = round(float(drawdown.min()) * 100, 2)

        # Trade stats
        num_trades = len(trade_log)
        winning_trades = [t for t in trade_log if t["return_pct"] > 0]
        win_rate_pct = round(len(winning_trades) / num_trades * 100, 1) if num_trades else 0.0
        avg_trade_return_pct = round(
            sum(t["return_pct"] for t in trade_log) / num_trades, 2
        ) if num_trades else 0.0

        # Best/worst trades
        sorted_trades = sorted(trade_log, key=lambda t: t["return_pct"])
        worst_trade = sorted_trades[0] if sorted_trades else None
        best_trade = sorted_trades[-1] if sorted_trades else None

        result = {
            "ticker": ticker.upper(),
            "period": period,
            "initial_capital": initial_capital,
            "final_value": round(final_portfolio, 2),
            "total_return_pct": total_return_pct,
            "buy_hold_return_pct": buy_hold_return_pct,
            "alpha_pct": round(total_return_pct - buy_hold_return_pct, 2),
            "sharpe_ratio": round(sharpe, 3),
            "max_drawdown_pct": max_drawdown_pct,
            "win_rate_pct": win_rate_pct,
            "num_trades": num_trades,
            "avg_trade_return_pct": avg_trade_return_pct,
            "best_trade": best_trade,
            "worst_trade": worst_trade,
            "equity_curve": equity_curve,
            "trade_log": trade_log,
        }

        cache.set(cache_key, json.dumps(result), 3600)  # 1 hr cache
        return result

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Backtest failed for {ticker}: {str(e)}")
