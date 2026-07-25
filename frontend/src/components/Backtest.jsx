import { useEffect, useState } from 'react'
import {
  ComposedChart, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, ReferenceLine,
} from 'recharts'
import { fetchBacktest } from '../api.js'

function StatCard({ label, value, sub, color }) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className={`text-lg font-bold ${color || 'text-white'}`}>{value}</p>
      {sub && <p className="text-xs text-gray-600 mt-0.5">{sub}</p>}
    </div>
  )
}

function pct(n) {
  if (n == null) return '—'
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`
}

function dollar(n) {
  if (n == null) return '—'
  return `$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function CustomEquityTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-3 text-xs shadow-lg min-w-[160px]">
      <p className="font-bold text-white mb-1">{label}</p>
      {payload.map((p) => (
        <p key={p.name} style={{ color: p.color }}>
          {p.name}: ${Number(p.value).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
        </p>
      ))}
    </div>
  )
}

function TradeMarker({ cx, cy, payload, type }) {
  if (cx == null || cy == null || payload?.[type] == null) return null
  const isBuy = type === 'buyMarker'
  return (
    <g aria-label={`${isBuy ? 'BUY' : 'SELL'} trade marker`}>
      <circle cx={cx} cy={cy} r={6} fill={isBuy ? '#22c55e' : '#ef4444'} stroke="#111827" strokeWidth={2} />
      <text x={cx} y={cy + 3} textAnchor="middle" fill="white" fontSize={7} fontWeight="bold">
        {isBuy ? 'B' : 'S'}
      </text>
    </g>
  )
}

const PERIODS = [
  { value: '6mo', label: '6 months' },
  { value: '1y', label: '1 year' },
  { value: '2y', label: '2 years' },
]

export default function Backtest({ defaultTicker, onNavigate }) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem('vanik:backtest-inputs') || '{}')
    } catch {
      return {}
    }
  })()
  const [ticker, setTicker] = useState(defaultTicker || saved.ticker || '')
  const [period, setPeriod] = useState(saved.period || '1y')
  const [transactionCostBps, setTransactionCostBps] = useState(saved.transactionCostBps ?? 0)
  const [slippageBps, setSlippageBps] = useState(saved.slippageBps ?? 0)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState('equity')

  useEffect(() => {
    if (defaultTicker) setTicker(defaultTicker)
  }, [defaultTicker])

  useEffect(() => {
    localStorage.setItem('vanik:backtest-inputs', JSON.stringify({
      ticker, period, transactionCostBps, slippageBps,
    }))
  }, [ticker, period, transactionCostBps, slippageBps])

  async function run() {
    if (!ticker.trim()) return
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const data = await fetchBacktest(
        ticker.trim().toUpperCase(),
        period,
        Number(transactionCostBps),
        Number(slippageBps),
      )
      setResult(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // Thin the equity curve for performance (max 120 points)
  const equityData = result?.equity_curve
    ? (() => {
        const curve = result.equity_curve
        const step = Math.max(1, Math.floor(curve.length / 120))
        const buyDates = new Set(result.trade_log.map((trade) => trade.entry_date))
        const sellDates = new Set(result.trade_log.map((trade) => trade.exit_date))
        return curve
          .filter((d, i) => i % step === 0 || i === curve.length - 1 || buyDates.has(d.date) || sellDates.has(d.date))
          .map((d) => ({
            ...d,
            date: d.date.slice(5),
            buyMarker: buyDates.has(d.date) ? d.portfolio_value : null,
            sellMarker: sellDates.has(d.date) ? d.portfolio_value : null,
          }))
      })()
    : []

  const alphaPositive = result && result.alpha_pct >= 0
  const returnPositive = result && result.total_return_pct >= 0
  const selectedPeriodLabel = PERIODS.find((option) => option.value === period)?.label || period

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <h2 className="text-xl font-bold text-white">Strategy Backtester</h2>
        <span className="text-xs bg-emerald-900 text-emerald-300 px-2 py-0.5 rounded font-medium">Simulation</span>
      </div>
      <p className="text-xs text-gray-500 mb-5">
        Replays the RSI + MACD + SMA BUY/SELL/HOLD signal strategy on {selectedPeriodLabel} of history.
        Long-only, full-position entries. $10,000 starting capital.
      </p>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6 items-end">
        <label className="col-span-2 md:col-span-1 text-xs text-gray-400">
          Ticker
          <input
            type="text"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && run()}
            placeholder="e.g. NVDA"
            className="mt-1 w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500"
          />
        </label>
        <label className="text-xs text-gray-400">
          Period
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="mt-1 w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-gray-100"
          >
            {PERIODS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-400">
          Transaction cost (bps)
          <input
            type="number"
            min="0"
            max="500"
            step="1"
            value={transactionCostBps}
            onChange={(e) => setTransactionCostBps(e.target.value)}
            className="mt-1 w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-gray-100"
          />
        </label>
        <label className="text-xs text-gray-400">
          Slippage (bps)
          <input
            type="number"
            min="0"
            max="500"
            step="1"
            value={slippageBps}
            onChange={(e) => setSlippageBps(e.target.value)}
            className="mt-1 w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-gray-100"
          />
        </label>
        <button
          onClick={run}
          disabled={loading || !ticker.trim() || transactionCostBps === '' || slippageBps === ''}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
        >
          {loading ? 'Running…' : 'Run Backtest'}
        </button>
      </div>

      {error && (
        <div className="text-red-400 text-sm mb-4 bg-red-900/20 border border-red-800 rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      {loading && (
        <div className="flex flex-col items-center gap-3 py-16 text-gray-500">
          <div className="w-8 h-8 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm">Walking forward through {selectedPeriodLabel} of data…</p>
        </div>
      )}

      {result && !loading && (
        <div className="space-y-5">
          {/* KPI grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard
              label="Strategy Return"
              value={pct(result.total_return_pct)}
              sub={`Final: ${dollar(result.final_value)}`}
              color={returnPositive ? 'text-green-400' : 'text-red-400'}
            />
            <StatCard
              label="Buy & Hold Return"
              value={pct(result.buy_hold_return_pct)}
              sub="If you just held the stock"
            />
            <StatCard
              label="Alpha vs B&H"
              value={pct(result.alpha_pct)}
              sub="Strategy outperformance"
              color={alphaPositive ? 'text-green-400' : 'text-red-400'}
            />
            <StatCard
              label="Sharpe Ratio"
              value={result.sharpe_ratio?.toFixed(3)}
              sub="> 1.0 is good, > 2.0 is excellent"
              color={result.sharpe_ratio > 1 ? 'text-green-400' : result.sharpe_ratio > 0 ? 'text-amber-400' : 'text-red-400'}
            />
            <StatCard
              label="Max Drawdown"
              value={pct(result.max_drawdown_pct)}
              sub="Worst peak-to-trough loss"
              color="text-red-400"
            />
            <StatCard
              label="Win Rate"
              value={`${result.win_rate_pct}%`}
              sub={`${result.num_trades} total trades`}
              color={result.win_rate_pct >= 50 ? 'text-green-400' : 'text-amber-400'}
            />
            <StatCard
              label="Avg Trade Return"
              value={pct(result.avg_trade_return_pct)}
              sub="Per completed trade"
              color={result.avg_trade_return_pct >= 0 ? 'text-green-400' : 'text-red-400'}
            />
            <StatCard
              label="Initial Capital"
              value={dollar(result.initial_capital)}
              sub="$10,000 starting"
            />
            <StatCard
              label="Total Explicit Costs"
              value={dollar(result.total_costs)}
              sub={`${result.transaction_cost_bps} bps per transaction`}
            />
          </div>

          {/* Best/Worst trades */}
          {(result.best_trade || result.worst_trade) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {result.best_trade && (
                <div className="bg-green-900/20 border border-green-800 rounded-xl p-4">
                  <p className="text-xs text-green-600 uppercase mb-2">Best Trade</p>
                  <p className="font-bold text-green-400 text-lg">{pct(result.best_trade.return_pct)}</p>
                  <p className="text-xs text-gray-400 mt-1">
                    Entered {result.best_trade.entry_date} @ ${result.best_trade.entry_price} →
                    Exited {result.best_trade.exit_date} @ ${result.best_trade.exit_price}
                  </p>
                </div>
              )}
              {result.worst_trade && (
                <div className="bg-red-900/20 border border-red-800 rounded-xl p-4">
                  <p className="text-xs text-red-600 uppercase mb-2">Worst Trade</p>
                  <p className="font-bold text-red-400 text-lg">{pct(result.worst_trade.return_pct)}</p>
                  <p className="text-xs text-gray-400 mt-1">
                    Entered {result.worst_trade.entry_date} @ ${result.worst_trade.entry_price} →
                    Exited {result.worst_trade.exit_date} @ ${result.worst_trade.exit_price}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Chart tabs */}
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
            <div className="flex gap-2 mb-4">
              {[
                { id: 'equity', label: 'Equity Curve' },
                { id: 'trades', label: 'Trade Log' },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`px-3 py-1.5 text-xs rounded-lg font-medium transition-colors ${
                    activeTab === t.id ? 'bg-emerald-600 text-white' : 'text-gray-400 hover:text-white bg-gray-800'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {activeTab === 'equity' && (
              <>
                <p className="text-xs text-gray-600 mb-3">
                  Purple = Strategy · Blue = Buy &amp; Hold · Green B = BUY · Red S = SELL
                </p>
                <ResponsiveContainer width="100%" height={300}>
                  <ComposedChart data={equityData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 9, fill: '#9ca3af' }}
                      tickLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#9ca3af' }}
                      tickLine={false}
                      tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                      width={45}
                    />
                    <Tooltip content={<CustomEquityTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 11, color: '#9ca3af' }} />
                    <ReferenceLine
                      y={result.initial_capital}
                      stroke="#4b5563"
                      strokeDasharray="3 3"
                    />
                    <Line
                      type="monotone"
                      dataKey="portfolio_value"
                      stroke="#a78bfa"
                      strokeWidth={2}
                      dot={false}
                      name="Strategy"
                    />
                    <Line
                      type="monotone"
                      dataKey="benchmark_value"
                      stroke="#60a5fa"
                      strokeWidth={1.5}
                      dot={false}
                      strokeDasharray="4 2"
                      name="Buy & Hold"
                    />
                    <Line
                      dataKey="buyMarker"
                      stroke="none"
                      dot={(props) => <TradeMarker {...props} type="buyMarker" />}
                      activeDot={false}
                      isAnimationActive={false}
                      name="BUY"
                    />
                    <Line
                      dataKey="sellMarker"
                      stroke="none"
                      dot={(props) => <TradeMarker {...props} type="sellMarker" />}
                      activeDot={false}
                      isAnimationActive={false}
                      name="SELL"
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </>
            )}

            {activeTab === 'trades' && (
              <div className="overflow-x-auto">
                {result.trade_log.length === 0 ? (
                  <p className="text-gray-500 text-sm py-8 text-center">No trades were executed in this period.</p>
                ) : (
                  <table className="w-full text-xs">
                    <caption className="sr-only">Completed trades for the selected backtest period</caption>
                    <thead>
                      <tr className="border-b border-gray-800">
                        {['#', 'Entry Date', 'Entry $', 'Exit Date', 'Exit $', 'Return'].map((h) => (
                          <th key={h} className="px-3 py-2 text-left text-gray-500 uppercase font-medium">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.trade_log.map((t, i) => (
                        <tr key={i} className="border-b border-gray-800/50 hover:bg-gray-800/30">
                          <td className="px-3 py-2 text-gray-500">{i + 1}</td>
                          <td className="px-3 py-2 text-gray-300">{t.entry_date}</td>
                          <td className="px-3 py-2 font-mono text-gray-200">${t.entry_price}</td>
                          <td className="px-3 py-2 text-gray-300">{t.exit_date}</td>
                          <td className="px-3 py-2 font-mono text-gray-200">${t.exit_price}</td>
                          <td className={`px-3 py-2 font-bold ${t.return_pct >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {pct(t.return_pct)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>

          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 text-xs text-gray-400">
            <p className="font-semibold text-gray-200 mb-2">Simulation assumptions</p>
            <ul className="list-disc pl-5 space-y-1">
              {result.assumptions?.map((assumption) => <li key={assumption}>{assumption}</li>)}
              <li>Transaction cost: {result.transaction_cost_bps} bps per execution; slippage: {result.slippage_bps} bps per side.</li>
            </ul>
            <div className="flex flex-wrap justify-between gap-2 mt-3 pt-3 border-t border-gray-800">
              <span>Total explicit transaction costs: {dollar(result.total_costs)}</span>
              {result.benchmark_total_costs != null && <span> · Benchmark costs: {dollar(result.benchmark_total_costs)}</span>}
              <span>Data as of {result.as_of}</span>
            </div>
          </div>
          {onNavigate && (
            <div className="text-right">
              <button onClick={() => onNavigate('chart')} className="text-xs text-emerald-400 hover:text-emerald-300">
                View historical chart →
              </button>
            </div>
          )}
          <p className="text-xs text-gray-600 text-center">
            Past performance does not guarantee future results. This simplified simulation excludes taxes, dividends, and cash yield.
          </p>
        </div>
      )}
    </div>
  )
}
