import { useState } from 'react'
import { screenStocks } from '../api.js'

function fmt(n) {
  if (n == null) return '—'
  if (typeof n === 'number') return n.toLocaleString()
  return n
}

function fmtPct(n) {
  if (n == null) return '—'
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`
}

function fmtMktCap(n) {
  if (!n) return '—'
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`
  return `$${n.toLocaleString()}`
}

const COLUMNS = [
  { key: 'ticker', label: 'Ticker' },
  { key: 'price', label: 'Price' },
  { key: 'change_pct', label: 'Change %' },
  { key: 'pe_ratio', label: 'P/E' },
  { key: 'volume', label: 'Volume' },
  { key: 'week_52_high', label: '52W High' },
  { key: 'week_52_low', label: '52W Low' },
]

export default function Screener() {
  const [tickers, setTickers] = useState('AAPL, MSFT, GOOGL, META, NVDA, TSLA')
  const [minPE, setMinPE] = useState('')
  const [maxPE, setMaxPE] = useState('')
  const [minVolume, setMinVolume] = useState('')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [sortKey, setSortKey] = useState('ticker')
  const [sortAsc, setSortAsc] = useState(true)

  async function handleScreen() {
    const tickerList = tickers.split(',').map((t) => t.trim()).filter(Boolean)
    if (!tickerList.length) return
    setLoading(true)
    setError('')
    try {
      const data = await screenStocks(tickerList.join(','), minPE, maxPE, minVolume)
      setResults(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function handleSort(key) {
    if (sortKey === key) {
      setSortAsc(!sortAsc)
    } else {
      setSortKey(key)
      setSortAsc(true)
    }
  }

  const sorted = results
    ? [...results].sort((a, b) => {
        const av = a[sortKey] ?? -Infinity
        const bv = b[sortKey] ?? -Infinity
        if (typeof av === 'string') return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av)
        return sortAsc ? av - bv : bv - av
      })
    : []

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-4">Stock Screener</h2>

      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 mb-6">
        <div className="mb-3">
          <label className="text-xs text-gray-400 mb-1 block">Tickers (comma-separated)</label>
          <textarea
            value={tickers}
            onChange={(e) => setTickers(e.target.value)}
            rows={2}
            className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
          />
        </div>
        <div className="grid grid-cols-3 gap-3 mb-4">
          {[
            { label: 'Min P/E', value: minPE, set: setMinPE },
            { label: 'Max P/E', value: maxPE, set: setMaxPE },
            { label: 'Min Volume', value: minVolume, set: setMinVolume },
          ].map(({ label, value, set }) => (
            <div key={label}>
              <label className="text-xs text-gray-400 mb-1 block">{label}</label>
              <input
                type="number"
                value={value}
                onChange={(e) => set(e.target.value)}
                placeholder="Any"
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          ))}
        </div>
        <button
          onClick={handleScreen}
          disabled={loading}
          className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors"
        >
          {loading ? 'Screening…' : 'Screen'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4">{error}</div>}

      {results !== null && (
        <>
          <p className="text-gray-400 text-sm mb-3">
            {sorted.length} result{sorted.length !== 1 ? 's' : ''} matched
          </p>
          {sorted.length === 0 ? (
            <div className="text-gray-500 text-sm">No stocks matched your criteria.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-gray-800">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-900 border-b border-gray-800">
                    {COLUMNS.map((col) => (
                      <th
                        key={col.key}
                        onClick={() => handleSort(col.key)}
                        className="px-4 py-3 text-left text-xs font-medium text-gray-400 uppercase cursor-pointer hover:text-white select-none"
                      >
                        {col.label}
                        {sortKey === col.key && (
                          <span className="ml-1">{sortAsc ? '↑' : '↓'}</span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((row) => (
                    <tr
                      key={row.ticker}
                      className="border-b border-gray-800 hover:bg-gray-900 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-bold text-blue-400">{row.ticker}</td>
                      <td className="px-4 py-3 text-gray-100">${fmt(row.price)}</td>
                      <td
                        className={`px-4 py-3 font-medium ${
                          row.change_pct > 0 ? 'text-green-400' : row.change_pct < 0 ? 'text-red-400' : 'text-gray-400'
                        }`}
                      >
                        {fmtPct(row.change_pct)}
                      </td>
                      <td className="px-4 py-3 text-gray-300">{row.pe_ratio != null ? row.pe_ratio.toFixed(1) : '—'}</td>
                      <td className="px-4 py-3 text-gray-300">{fmt(row.volume)}</td>
                      <td className="px-4 py-3 text-gray-300">${fmt(row.week_52_high)}</td>
                      <td className="px-4 py-3 text-gray-300">${fmt(row.week_52_low)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
