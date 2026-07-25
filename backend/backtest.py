"""
Strategy backtester — complex skill.

Replays the signals.py BUY/SELL/HOLD logic day-by-day on historical OHLCV data
and produces performance analytics comparable to a quantitative fund report.

Algorithm:
  - Walk forward through each trading day with a 200-day look-back window.
  - Re-compute RSI, MACD, SMA50/200 on the window ending on that day.
  - Derive a BUY/SELL/HOLD signal using the same scoring from signals.py.
  - Simulate a simple long-only strategy:
      BUY  → enter full position at next-day open (if not already in)
      SELL → exit full position at next-day open (if in position)
      HOLD → do nothing
  - Starting capital: $10,000.
"""

import json
from typing import Optional

import numpy as np
import pandas as pd
from fastapi import HTTPException

import cache
import data as data_module
import indicators as ind
import signals as signals_module


INITIAL_CAPITAL = 10_000.0
RISK_FREE_RATE = 0.045


def _compute_signal_for_window(close: pd.Series) -> tuple[str, int]:
    rsi_s = ind.rsi(close, 14)
    rsi = float(rsi_s.dropna().iloc[-1]) if not rsi_s.dropna().empty else 50.0

    macd_line, signal_line, _ = ind.macd(close, 12, 26, 9)
    macd_val = float(macd_line.dropna().iloc[-1]) if not macd_line.dropna().empty else 0.0
    macd_sig = float(signal_line.dropna().iloc[-1]) if not signal_line.dropna().empty else 0.0

    sma50_s = ind.sma(close, 50)
    sma200_s = ind.sma(close, 200)
    sma50 = float(sma50_s.dropna().iloc[-1]) if not sma50_s.dropna().empty else 0.0
    sma200 = float(sma200_s.dropna().iloc[-1]) if not sma200_s.dropna().empty else 0.0

    return signals_module.score_indicators(rsi, macd_val, macd_sig, sma50, sma200)


def run_backtest(
    ticker: str,
    period: str = "1y",
    initial_capital: float = INITIAL_CAPITAL,
    transaction_cost_bps: float = 0.0,
    slippage_bps: float = 0.0,
) -> dict:
    if period not in {"6mo", "1y", "2y"}:
        raise HTTPException(status_code=422, detail="Backtest period must be 6mo, 1y, or 2y")
    if initial_capital <= 0 or not 0 <= transaction_cost_bps <= 500 or not 0 <= slippage_bps <= 500:
        raise HTTPException(status_code=422, detail="Invalid capital, transaction cost, or slippage")
    cache_key = f"backtest:{ticker}:{period}:{initial_capital}:{transaction_cost_bps}:{slippage_bps}"
    cached = cache.get(cache_key)
    if cached:
        return json.loads(cached)

    try:
        history = data_module.get_history(ticker, period)
        if len(history) < 60:
            raise ValueError("Need at least 60 rows of history to backtest")

        df = pd.DataFrame(history)
        df["date"] = pd.to_datetime(df["date"])
        df = df.set_index("date").sort_index()

        LOOKBACK = min(200, len(df) - 20)
        START_IDX = LOOKBACK

        if START_IDX >= len(df) - 1:
            raise ValueError("Not enough data after the lookback window")

        cash = initial_capital
        shares = 0.0
        in_position = False
        pending_action: Optional[str] = None

        equity_curve = []
        trade_log = []
        current_trade: Optional[dict] = None

        dates = df.index
        closes = df["close"].values
        opens = df["open"].values
        cost_rate = transaction_cost_bps / 10_000
        slippage_rate = slippage_bps / 10_000
        total_costs = 0.0

        # Pre-compute signals for each day
        signals_by_day: list[tuple[str, int]] = []
        for i in range(START_IDX, len(df)):
            window_close = df["close"].iloc[max(0, i - LOOKBACK + 1): i + 1]
            sig, score = _compute_signal_for_window(window_close)
            signals_by_day.append((sig, score))

        benchmark_start = closes[START_IDX]
        benchmark_entry_fee = initial_capital * cost_rate
        benchmark_shares = (initial_capital - benchmark_entry_fee) / (benchmark_start * (1 + slippage_rate))

        for step, i in enumerate(range(START_IDX, len(df))):
            date_str = str(dates[i].date())
            close = closes[i]

            # Execute pending action at today's open
            if pending_action == "BUY" and not in_position and cash > 0:
                entry_price = opens[i] * (1 + slippage_rate)
                fee = cash * cost_rate
                total_costs += fee
                shares = (cash - fee) / entry_price
                cash = 0.0
                in_position = True
                current_trade = {
                    "entry_date": date_str,
                    "entry_price": round(entry_price, 2),
                    "signal": "BUY",
                }
            elif pending_action == "SELL" and in_position:
                exit_price = opens[i] * (1 - slippage_rate)
                trade_return_pct = round(((exit_price - current_trade["entry_price"]) / current_trade["entry_price"]) * 100, 2)
                trade_log.append({
                    **current_trade,
                    "exit_date": date_str,
                    "exit_price": round(exit_price, 2),
                    "return_pct": trade_return_pct,
                })
                gross_proceeds = shares * exit_price
                fee = gross_proceeds * cost_rate
                total_costs += fee
                cash = gross_proceeds - fee
                shares = 0.0
                in_position = False
                current_trade = None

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

        # Close open position at final close
        if in_position and current_trade:
            final_price = closes[-1] * (1 - slippage_rate)
            final_date = str(dates[-1].date())
            trade_return_pct = round(((final_price - current_trade["entry_price"]) / current_trade["entry_price"]) * 100, 2)
            trade_log.append({
                **current_trade,
                "exit_date": final_date,
                "exit_price": round(final_price, 2),
                "return_pct": trade_return_pct,
                "note": "Position closed at end of backtest period",
            })
            gross_proceeds = shares * final_price
            fee = gross_proceeds * cost_rate
            total_costs += fee
            cash += gross_proceeds - fee
            if equity_curve:
                equity_curve[-1]["portfolio_value"] = round(cash, 2)

        final_portfolio = cash
        benchmark_gross_exit = benchmark_shares * closes[-1] * (1 - slippage_rate)
        benchmark_exit_fee = benchmark_gross_exit * cost_rate
        final_benchmark = benchmark_gross_exit - benchmark_exit_fee
        if equity_curve:
            equity_curve[-1]["benchmark_value"] = round(final_benchmark, 2)

        total_return_pct = round(((final_portfolio - initial_capital) / initial_capital) * 100, 2)
        buy_hold_return_pct = round(((final_benchmark - initial_capital) / initial_capital) * 100, 2)

        # Risk metrics
        pv_series = pd.Series([e["portfolio_value"] for e in equity_curve])
        daily_returns = pv_series.pct_change().dropna()

        excess = daily_returns - (RISK_FREE_RATE / 252)
        sharpe = float((excess.mean() / excess.std()) * np.sqrt(252)) if excess.std() > 0 else 0.0

        rolling_max = pv_series.cummax()
        drawdown = (pv_series - rolling_max) / rolling_max
        max_drawdown_pct = round(float(drawdown.min()) * 100, 2)

        num_trades = len(trade_log)
        winning_trades = [t for t in trade_log if t["return_pct"] > 0]
        win_rate_pct = round(len(winning_trades) / num_trades * 100, 1) if num_trades else 0.0
        avg_trade_return_pct = round(sum(t["return_pct"] for t in trade_log) / num_trades, 2) if num_trades else 0.0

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
            "transaction_cost_bps": transaction_cost_bps,
            "slippage_bps": slippage_bps,
            "total_costs": round(total_costs, 2),
            "benchmark_total_costs": round(benchmark_entry_fee + benchmark_exit_fee, 2),
            "as_of": str(dates[-1].date()),
            "assumptions": [
                "Signals use daily closing data and execute at the next session open.",
                "Long-only and fully invested on entry; no dividends, taxes, or cash yield.",
                "Any open position is liquidated at the final close.",
            ],
        }

        cache.set(cache_key, json.dumps(result), 3600)
        return result

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Backtest failed for {ticker}: {str(e)}")
