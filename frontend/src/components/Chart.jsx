import { useState } from 'react'
import {
  LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import { fetchHistory } from '../api.js'

const PERIODS = [
  { label: '1M', value: '1mo' },
  { label: '3M', value: '3mo' },
  { label: '6M', value: '6mo' },
  { label: '1Y', value: '1y' },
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
      <p>Close: <span className="font-mono text-blue-300">${d.close}</span></p>
      <p>Volume: <span className="font-mono">{d.volume?.toLocaleString()}</span></p>
    </div>
  )
}

function fmtDate(dateStr) {
  return dateStr ? dateStr.slice(5) : ''
}

export default function Chart() {
  const [ticker, setTicker] = useState('')
  const [period, setPeriod] = useState('3mo')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    if (!ticker.trim()) return
    setLoading(true)
    setError('')
    try {
      const hist = await fetchHistory(ticker.trim().toUpperCase(), period)
      setData(hist)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const priceColor =
    data && data.length >= 2
      ? data[data.length - 1].close >= data[0].close
        ? '#4ade80'
        : '#f87171'
      : '#60a5fa'

  const chartData = data?.map((d) => ({ ...d, date: fmtDate(d.date) })) || []

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-4">Price Chart</h2>

      <div className="flex flex-wrap gap-3 mb-6 items-end">
        <div className="flex-1 min-w-[140px]">
          <label className="text-xs text-gray-400 mb-1 block">Ticker</label>
          <input
            type="text"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="e.g. AAPL"
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500"
          />
        </div>
        <div className="flex gap-1 bg-gray-800 border border-gray-700 rounded-xl p-1">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              onClick={() => setPeriod(p.value)}
              className={`px-3 py-1.5 text-sm rounded-lg font-medium transition-colors ${
                period === p.value
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <button
          onClick={load}
          disabled={loading || !ticker.trim()}
          className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
        >
          {loading ? 'Loading…' : 'Load'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4">{error}</div>}

      {data && data.length > 0 && (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-4">
          {/* Price chart */}
          <div>
            <p className="text-xs text-gray-500 uppercase mb-2">Close Price</p>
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
                <Line
                  type="monotone"
                  dataKey="close"
                  stroke={priceColor}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Volume chart */}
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
        </div>
      )}
    </div>
  )
}
