import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts'
import { fetchHistory } from '../api.js'

const TICKER_STORAGE_KEY = 'vanik_chart_ticker'
const PERIOD_STORAGE_KEY = 'vanik_chart_period'

const PERIODS = [
  { label: '1M', value: '1mo' },
  { label: '3M', value: '3mo' },
  { label: '6M', value: '6mo' },
  { label: '1Y', value: '1y' },
  { label: '2Y', value: '2y' },
]

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const d = payload[0]?.payload
  if (!d) return null
  return (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-3 text-xs text-gray-200 shadow-lg">
      <p className="font-bold text-white mb-1">{label}</p>
      <p>Open: <span className="font-mono">${d.open}</span></p>
      <p>High: <span className="font-mono">${d.high}</span></p>
      <p>Low: <span className="font-mono">${d.low}</span></p>
      <p>Close: <span className="font-mono text-emerald-300">${d.close}</span></p>
      {d.sma50 != null && <p>SMA 50: <span className="font-mono text-amber-300">${d.sma50}</span></p>}
      {d.sma200 != null && <p>SMA 200: <span className="font-mono text-purple-300">${d.sma200}</span></p>}
      <p>Volume: <span className="font-mono">{d.volume?.toLocaleString()}</span></p>
    </div>
  )
}

function fmtDate(dateStr) {
  return dateStr ? dateStr.slice(5) : ''
}

function addMovingAverage(rows, window) {
  let sum = 0
  return rows.map((row, index) => {
    sum += row.close
    if (index >= window) sum -= rows[index - window].close
    return index >= window - 1 ? Math.round((sum / window) * 100) / 100 : null
  })
}

function formatTimestamp(value) {
  if (!value) return 'Unknown'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function formatFreshness(value) {
  const fetched = new Date(value)
  if (!value || Number.isNaN(fetched.getTime())) return 'Freshness unknown'
  const minutes = Math.max(0, Math.round((Date.now() - fetched.getTime()) / 60000))
  if (minutes < 1) return 'Fetched less than a minute ago'
  if (minutes < 60) return `Fetched ${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.round(minutes / 60)
  return `Fetched ${hours} hour${hours === 1 ? '' : 's'} ago`
}

export default function Chart({ defaultTicker = '', onNavigate }) {
  const [ticker, setTicker] = useState(
    () => defaultTicker || localStorage.getItem(TICKER_STORAGE_KEY) || '',
  )
  const [period, setPeriod] = useState(() => {
    const saved = localStorage.getItem(PERIOD_STORAGE_KEY)
    return PERIODS.some((option) => option.value === saved) ? saved : '3mo'
  })
  const [data, setData] = useState(null)
  const [loadedTicker, setLoadedTicker] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showSma50, setShowSma50] = useState(false)
  const [showSma200, setShowSma200] = useState(false)
  const [showVolume, setShowVolume] = useState(true)
  const previousPeriod = useRef(period)

  useEffect(() => {
    if (defaultTicker) setTicker(defaultTicker.toUpperCase())
  }, [defaultTicker])

  useEffect(() => {
    localStorage.setItem(TICKER_STORAGE_KEY, ticker)
  }, [ticker])

  useEffect(() => {
    localStorage.setItem(PERIOD_STORAGE_KEY, period)
  }, [period])

  const load = useCallback(async (symbol, selectedPeriod) => {
    const normalizedTicker = symbol.trim().toUpperCase()
    if (!normalizedTicker) return
    setLoading(true)
    setError('')
    try {
      const hist = await fetchHistory(normalizedTicker, selectedPeriod)
      setData(hist)
      setLoadedTicker(normalizedTicker)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (loadedTicker && previousPeriod.current !== period) load(loadedTicker, period)
    previousPeriod.current = period
  }, [loadedTicker, period, load])

  const priceColor =
    data && data.length >= 2
      ? data[data.length - 1].close >= data[0].close
        ? '#4ade80'
        : '#f87171'
      : '#60a5fa'

  const chartData = useMemo(() => {
    if (!data?.length) return []
    const sma50 = addMovingAverage(data, 50)
    const sma200 = addMovingAverage(data, 200)
    return data.map((row, index) => ({
      ...row,
      date: fmtDate(row.date),
      sma50: sma50[index],
      sma200: sma200[index],
    }))
  }, [data])

  const summary = useMemo(() => {
    if (!data?.length) return ''
    const first = data[0]
    const last = data[data.length - 1]
    const change = last.close - first.close
    const percent = first.close ? (change / first.close) * 100 : 0
    return `${loadedTicker} close-price line chart from ${first.date} to ${last.date}, with ${data.length} daily observations. The close moved from $${first.close.toFixed(2)} to $${last.close.toFixed(2)}, a ${change >= 0 ? 'gain' : 'decline'} of ${Math.abs(percent).toFixed(2)}%.`
  }, [data, loadedTicker])

  const latest = data?.[data.length - 1]

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-4">Close-Price Line Chart</h2>

      <div className="flex flex-wrap gap-3 mb-6 items-end">
        <div className="flex-1 min-w-[140px]">
          <label className="text-xs text-gray-400 mb-1 block">Ticker</label>
          <input
            type="text"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && load(ticker, period)}
            placeholder="e.g. AAPL"
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div className="flex gap-1 bg-gray-800 border border-gray-700 rounded-xl p-1">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              onClick={() => setPeriod(p.value)}
              className={`px-3 py-1.5 text-sm rounded-lg font-medium transition-colors ${
                period === p.value
                  ? 'bg-emerald-600 text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
              aria-pressed={period === p.value}
            >
              {p.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => load(ticker, period)}
          disabled={loading || !ticker.trim()}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
        >
          {loading ? 'Loading…' : 'Load'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4">{error}</div>}

      {data && data.length > 0 && (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-gray-400">
              <span>Source: {latest?.source || 'Unknown'}</span>
              <span className="mx-2" aria-hidden="true">•</span>
              <span>Latest price date: {latest?.as_of ? formatTimestamp(latest.as_of) : latest?.date}</span>
              <span className="mx-2" aria-hidden="true">•</span>
              <span>{formatFreshness(latest?.fetched_at)} ({formatTimestamp(latest?.fetched_at)})</span>
            </div>
            {onNavigate && (
              <div className="flex gap-2">
                <button onClick={() => onNavigate('signals', loadedTicker)} className="text-xs text-emerald-400 hover:text-emerald-300">
                  View signals
                </button>
                <button onClick={() => onNavigate('prediction', loadedTicker)} className="text-xs text-emerald-400 hover:text-emerald-300">
                  View prediction
                </button>
              </div>
            )}
          </div>

          <fieldset className="flex flex-wrap gap-4 text-xs text-gray-300">
            <legend className="sr-only">Chart overlays and panels</legend>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showSma50} onChange={(e) => setShowSma50(e.target.checked)} />
              SMA 50
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showSma200} onChange={(e) => setShowSma200(e.target.checked)} />
              SMA 200
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showVolume} onChange={(e) => setShowVolume(e.target.checked)} />
              Volume
            </label>
          </fieldset>

          <div>
            <p className="text-xs text-gray-500 uppercase mb-2">Daily close price</p>
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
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
                  width={55}
                />
                <Tooltip content={<CustomTooltip />} />
                {(showSma50 || showSma200) && <Legend wrapperStyle={{ fontSize: 11 }} />}
                <Line
                  type="monotone"
                  dataKey="close"
                  name="Close"
                  stroke={priceColor}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
                {showSma50 && (
                  <Line type="monotone" dataKey="sma50" name="SMA 50" stroke="#fbbf24" strokeWidth={1.5} dot={false} connectNulls={false} />
                )}
                {showSma200 && (
                  <Line type="monotone" dataKey="sma200" name="SMA 200" stroke="#c084fc" strokeWidth={1.5} dot={false} connectNulls={false} />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>

          {showVolume && (
            <div>
              <p className="text-xs text-gray-500 uppercase mb-2">Volume</p>
              <ResponsiveContainer width="100%" height={90}>
                <BarChart data={chartData} margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                  <XAxis dataKey="date" tick={false} tickLine={false} axisLine={false} />
                  <YAxis
                    tick={{ fontSize: 9, fill: '#6b7280' }}
                    tickLine={false}
                    tickFormatter={(v) => v >= 1e6 ? `${(v / 1e6).toFixed(0)}M` : v}
                    width={40}
                  />
                  <Tooltip
                    formatter={(v) => [v.toLocaleString(), 'Volume']}
                    labelFormatter={(l) => l}
                    contentStyle={{ background: '#1f2937', border: '1px solid #374151', borderRadius: 8 }}
                    labelStyle={{ color: '#e5e7eb', fontSize: 11 }}
                  />
                  <Bar dataKey="volume" fill="#3b82f6" opacity={0.7} radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <p className="text-sm text-gray-300 border-t border-gray-800 pt-3">{summary}</p>
        </div>
      )}
    </div>
  )
}
