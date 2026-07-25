import { useEffect, useState } from 'react'
import {
  ComposedChart, Line, Area,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ReferenceLine, ResponsiveContainer,
} from 'recharts'
import { fetchPrediction } from '../api.js'

const HORIZONS = [
  { label: '7 days', value: 7 },
  { label: '14 days', value: 14 },
  { label: '30 days', value: 30 },
]

function TrendBadge({ trend, pct, reliable }) {
  if (!reliable) {
    return (
      <span className="px-3 py-1 rounded-lg text-sm font-bold bg-amber-900/40 text-amber-300 border border-amber-700">
        Direction withheld
      </span>
    )
  }
  const styles = {
    Bullish: 'bg-green-900 text-green-400 border border-green-700',
    Bearish: 'bg-red-900 text-red-400 border border-red-700',
    Neutral: 'bg-gray-800 text-gray-300 border border-gray-600',
  }
  const arrows = { Bullish: '↑', Bearish: '↓', Neutral: '→' }
  return (
    <span className={`px-3 py-1 rounded-lg text-sm font-bold ${styles[trend] || styles.Neutral}`}>
      {arrows[trend]} {trend} ({pct > 0 ? '+' : ''}{pct}%)
    </span>
  )
}

function R2Bar({ value }) {
  const pct = Math.min(Math.max(value * 100, 0), 100)
  const color = pct > 60 ? 'bg-green-500' : pct > 35 ? 'bg-amber-500' : 'bg-red-500'
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-2 bg-gray-700 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs font-mono text-gray-300 w-10 text-right">{(value * 100).toFixed(1)}%</span>
    </div>
  )
}

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-3 text-xs shadow-lg">
      <p className="font-bold text-white mb-1">{label}</p>
      {payload.map((p) => (
        <p key={p.name} style={{ color: p.color }}>
          {p.name}: ${typeof p.value === 'number' ? p.value.toFixed(2) : p.value}
        </p>
      ))}
    </div>
  )
}

function FeatureBar({ name, score }) {
  const pct = (score * 100).toFixed(1)
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-gray-400 w-36 truncate">{name.replace(/_/g, ' ')}</span>
      <div className="flex-1 h-1.5 bg-gray-700 rounded-full overflow-hidden">
        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(pct * 5, 100)}%` }} />
      </div>
      <span className="text-gray-500 w-8 text-right">{pct}%</span>
    </div>
  )
}

export default function Prediction({ defaultTicker, onNavigate }) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem('vanik:prediction-inputs') || '{}')
    } catch {
      return {}
    }
  })()
  const [ticker, setTicker] = useState(defaultTicker || saved.ticker || '')
  const [horizon, setHorizon] = useState(saved.horizon || 30)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (defaultTicker) setTicker(defaultTicker)
  }, [defaultTicker])

  useEffect(() => {
    localStorage.setItem('vanik:prediction-inputs', JSON.stringify({ ticker, horizon }))
  }, [ticker, horizon])

  async function run() {
    if (!ticker.trim()) return
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const data = await fetchPrediction(ticker.trim().toUpperCase(), horizon)
      setResult(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // Build chart data: historical reference line + prediction band
  const chartData = result
    ? [
        // Anchor point (last known price)
        {
          date: 'Today',
          actual: result.last_price,
          predicted: result.last_price,
          lower: result.last_price,
          upper: result.last_price,
        },
        ...result.predicted_prices.map((p) => ({
          date: p.date.slice(5),   // MM-DD
          predicted: p.predicted,
          lower: p.lower,
          upper: p.upper,
        })),
      ]
    : []

  const reliable = result ? result.model_quality !== 'weak' && result.model_r2 > 0 : false
  const trendColor = !reliable
    ? '#fbbf24'
    : result?.trend === 'Bullish' ? '#4ade80' : result?.trend === 'Bearish' ? '#f87171' : '#94a3b8'
  const baselineDelta = result ? result.model_r2 - result.baseline_r2 : 0
  const accessibilitySummary = result
    ? `${result.ticker} ${result.horizon_days}-day model estimate: ${result.predicted_prices.at(-1)?.predicted ?? 'unavailable'} dollars, ` +
      `${result.trend_pct > 0 ? 'up' : 'down'} ${Math.abs(result.trend_pct)} percent. ` +
      `Model quality is ${result.model_quality}; R squared ${(result.model_r2 * 100).toFixed(1)} percent ` +
      `versus zero-return baseline ${(result.baseline_r2 * 100).toFixed(1)} percent.`
    : ''

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <h2 className="text-xl font-bold text-white">Price Prediction</h2>
        <span className="text-xs bg-emerald-900 text-emerald-300 px-2 py-0.5 rounded font-medium">ML</span>
      </div>
      <p className="text-xs text-gray-500 mb-5">RandomForest on RSI, MACD, SMA, volatility & momentum features — 3-fold purged walk-forward validation</p>

      <div className="flex flex-wrap gap-3 mb-6 items-end">
        <div className="flex-1 min-w-[140px]">
          <label className="text-xs text-gray-400 mb-1 block">Ticker</label>
          <input
            type="text"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && run()}
            placeholder="e.g. AAPL"
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div className="flex gap-1 bg-gray-800 border border-gray-700 rounded-xl p-1">
          {HORIZONS.map((h) => (
            <button
              key={h.value}
              onClick={() => setHorizon(h.value)}
              className={`px-3 py-1.5 text-sm rounded-lg font-medium transition-colors ${
                horizon === h.value ? 'bg-emerald-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              {h.label}
            </button>
          ))}
        </div>
        <button
          onClick={run}
          disabled={loading || !ticker.trim()}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
        >
          {loading ? 'Predicting…' : 'Predict'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4 bg-red-900/20 border border-red-800 rounded-lg px-4 py-3">{error}</div>}

      {loading && (
        <div className="flex flex-col items-center gap-3 py-16 text-gray-500">
          <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm">Training RandomForest on 1 year of data…</p>
        </div>
      )}

      {result && !loading && (
        <div className="space-y-5">
          <p className="sr-only" role="status">{accessibilitySummary}</p>
          {!reliable && (
            <div role="alert" className="bg-amber-900/20 border border-amber-700 rounded-xl px-4 py-3 text-sm text-amber-200">
              <span className="font-semibold">Weak model:</span> held-out R² is {result.model_r2.toFixed(3)}.
              This model performs poorly on unseen data, so Bullish/Bearish framing is intentionally withheld.
            </div>
          )}
          {/* Summary cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'Current Price', value: `$${result.last_price}` },
              {
                label: `${result.horizon_days}-Day Target`,
                value: `$${result.predicted_prices.at(-1)?.predicted ?? '—'}`,
                color: trendColor,
              },
              {
                label: reliable ? 'Expected Move' : 'Model Estimate Move',
                value: `${result.trend_pct > 0 ? '+' : ''}${result.trend_pct}%`,
                color: trendColor,
              },
              { label: 'Model R²', value: `${(result.model_r2 * 100).toFixed(1)}%` },
            ].map(({ label, value, color }) => (
              <div key={label} className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                <p className="text-xs text-gray-500 mb-1">{label}</p>
                <p className="text-lg font-bold" style={{ color: color || 'white' }}>{value}</p>
              </div>
            ))}
          </div>

          {/* Direction + model quality */}
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 flex flex-wrap gap-4 items-center">
            <div>
              <p className="text-xs text-gray-500 mb-1">{reliable ? 'Trend' : 'Directional assessment'}</p>
              <TrendBadge trend={result.trend} pct={result.trend_pct} reliable={reliable} />
            </div>
            <div className="flex-1 min-w-[180px]">
              <p className="text-xs text-gray-500 mb-1.5">Model Fit (R² on held-out data)</p>
              <R2Bar value={result.model_r2} />
              <p className="text-xs text-gray-600 mt-1">
                Negative R² means the model is worse than predicting the test-set mean.
              </p>
            </div>
          </div>

          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
            <div className="flex flex-wrap justify-between gap-3 mb-3">
              <div>
                <p className="text-sm font-semibold text-white capitalize">{result.model_quality} model quality</p>
                <p className="text-xs text-gray-500">
                  Compared with a zero-return baseline on {result.test_samples} walk-forward samples
                </p>
              </div>
              <span className={`text-sm font-mono font-semibold ${baselineDelta >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {baselineDelta >= 0 ? '+' : ''}{(baselineDelta * 100).toFixed(1)} pts vs baseline
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div><p className="text-xs text-gray-500">Model R²</p><p className="text-white font-mono">{result.model_r2.toFixed(3)}</p></div>
              <div><p className="text-xs text-gray-500">Zero-return baseline R²</p><p className="text-white font-mono">{result.baseline_r2.toFixed(3)}</p></div>
              <div><p className="text-xs text-gray-500">MAE</p><p className="text-white font-mono">{result.model_mae_pct.toFixed(2)}%</p></div>
              <div><p className="text-xs text-gray-500">Direction accuracy</p><p className="text-white font-mono">{result.direction_accuracy_pct?.toFixed(1) ?? '—'}%</p></div>
            </div>
          </div>

          {/* Prediction chart */}
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
            <p className="text-xs text-gray-500 uppercase mb-1">Predicted Price Trajectory + Uncertainty Range</p>
            <p className="text-xs text-gray-600 mb-3">{result.uncertainty_label}</p>
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                <defs>
                  <linearGradient id="ciGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={trendColor} stopOpacity={0.15} />
                    <stop offset="95%" stopColor={trendColor} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10, fill: '#9ca3af' }}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fontSize: 10, fill: '#9ca3af' }}
                  tickLine={false}
                  tickFormatter={(v) => `$${v}`}
                  width={60}
                />
                <Tooltip content={<CustomTooltip />} />
                <Area
                  type="monotone"
                  dataKey="upper"
                  stroke="none"
                  fill="url(#ciGrad)"
                  legendType="none"
                  name="95% CI Upper"
                />
                <Area
                  type="monotone"
                  dataKey="lower"
                  stroke="none"
                  fill="#111827"
                  legendType="none"
                  name="95% CI Lower"
                />
                <Line
                  type="monotone"
                  dataKey="predicted"
                  stroke={trendColor}
                  strokeWidth={2.5}
                  dot={false}
                  activeDot={{ r: 5 }}
                  name="Predicted Price"
                />
                <ReferenceLine
                  y={result.last_price}
                  stroke="#6b7280"
                  strokeDasharray="4 4"
                  label={{ value: 'Today', fill: '#6b7280', fontSize: 10 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Feature importance */}
          {result.feature_importance && (
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
              <p className="text-xs text-gray-500 uppercase mb-3">Top Feature Importances</p>
              <div className="space-y-2">
                {Object.entries(result.feature_importance)
                  .sort((a, b) => b[1] - a[1])
                  .map(([name, score]) => (
                    <FeatureBar key={name} name={name} score={score} />
                  ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-gray-500">
            <span>Data as of {result.as_of}</span>
            {onNavigate && (
              <button onClick={() => onNavigate('chart')} className="text-emerald-400 hover:text-emerald-300">
                View historical chart →
              </button>
            )}
          </div>
          <p className="text-xs text-gray-600 text-center px-4">{result.disclaimer}</p>
        </div>
      )}
    </div>
  )
}
