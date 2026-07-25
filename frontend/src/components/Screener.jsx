import { useEffect, useState } from 'react'
import { screenStocks } from '../api.js'

const LS_KEY = 'stock_helper_screener_filters'
const DEFAULT_FILTERS = {
  tickers: 'AAPL, MSFT, GOOGL, META, NVDA, TSLA',
  minPE: '',
  maxPE: '',
  minVolume: '',
}

function loadFilters() {
  try {
    return { ...DEFAULT_FILTERS, ...JSON.parse(localStorage.getItem(LS_KEY)) }
  } catch {
    return DEFAULT_FILTERS
  }
}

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
  { key: 'volume', label: 'Avg Volume (3M)' },
  { key: 'sector', label: 'Sector' },
  { key: 'market_cap', label: 'Market Cap' },
  { key: 'week_52_high', label: '52W High' },
  { key: 'week_52_low', label: '52W Low' },
]

function normalizeErrors(errors) {
  if (!errors) return []
  if (Array.isArray(errors)) {
    return errors.map((item) =>
      typeof item === 'string'
        ? { ticker: '', message: item }
        : { ticker: item.ticker || item.symbol || '', message: item.message || item.error || JSON.stringify(item) },
    )
  }
  return Object.entries(errors).map(([ticker, message]) => ({
    ticker,
    message: typeof message === 'string' ? message : message?.message || JSON.stringify(message),
  }))
}

function csvCell(value) {
  const text = value == null ? '' : String(value)
  return `"${text.replaceAll('"', '""')}"`
}

export default function Screener({ onNavigate }) {
  const initialFilters = loadFilters()
  const [tickers, setTickers] = useState(initialFilters.tickers)
  const [minPE, setMinPE] = useState(initialFilters.minPE)
  const [maxPE, setMaxPE] = useState(initialFilters.maxPE)
  const [minVolume, setMinVolume] = useState(initialFilters.minVolume)
  const [results, setResults] = useState(null)
  const [symbolErrors, setSymbolErrors] = useState([])
  const [volumeBasis, setVolumeBasis] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [sortKey, setSortKey] = useState('ticker')
  const [sortAsc, setSortAsc] = useState(true)

  useEffect(() => {
    localStorage.setItem(LS_KEY, JSON.stringify({ tickers, minPE, maxPE, minVolume }))
  }, [tickers, minPE, maxPE, minVolume])

  async function handleScreen() {
    const tickerList = [...new Set(tickers.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean))]
    if (!tickerList.length) {
      setError('Enter at least one ticker.')
      return
    }
    if (tickerList.length > 25) {
      setError('Enter no more than 25 tickers.')
      return
    }
    setLoading(true)
    setError('')
    setSymbolErrors([])
    try {
      const data = await screenStocks(tickerList.join(','), minPE, maxPE, minVolume)
      setResults(data.results || [])
      setSymbolErrors(normalizeErrors(data.errors))
      setVolumeBasis(data.volume_basis || '')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function exportCsv() {
    const rows = [
      COLUMNS.map((column) => column.label),
      ...sorted.map((row) => COLUMNS.map((column) => row[column.key])),
    ]
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `stock-screener-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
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
            aria-describedby="ticker-limit"
            className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
          />
          <p id="ticker-limit" className="text-xs text-gray-500 mt-1">Maximum 25 tickers.</p>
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
        <div className="flex gap-3">
          <button
            onClick={handleScreen}
            disabled={loading}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors"
          >
            {loading ? 'Screening…' : 'Screen'}
          </button>
          {results !== null && results.length > 0 && (
            <button
              onClick={exportCsv}
              className="bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
            >
              Export CSV
            </button>
          )}
        </div>
      </div>

      {error && <div role="alert" className="text-red-400 text-sm mb-4">{error}</div>}
      {symbolErrors.length > 0 && (
        <div role="alert" className="bg-red-950/30 border border-red-900 rounded-lg p-3 mb-4">
          <p className="text-xs font-medium text-red-300 uppercase mb-1">Ticker errors</p>
          {symbolErrors.map((item, index) => (
            <p key={`${item.ticker}-${index}`} className="text-sm text-red-400">
              {item.ticker && <span className="font-mono font-bold">{item.ticker}: </span>}
              {item.message}
            </p>
          ))}
        </div>
      )}

      {results !== null && (
        <>
          <div className="flex flex-wrap justify-between gap-2 mb-3">
            <p className="text-gray-400 text-sm">
              {sorted.length} result{sorted.length !== 1 ? 's' : ''} matched
            </p>
            {volumeBasis && <p className="text-gray-500 text-xs">Volume basis: {volumeBasis}</p>}
          </div>
          {sorted.length === 0 ? (
            <div className="text-gray-500 text-sm">No stocks matched your criteria.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-gray-800">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-900 border-b border-gray-800">
                    {COLUMNS.map((col) => (
                      <th key={col.key} scope="col" aria-sort={sortKey === col.key ? (sortAsc ? 'ascending' : 'descending') : 'none'} className="px-4 py-3 text-left">
                        <button
                          type="button"
                          onClick={() => handleSort(col.key)}
                          className="text-xs font-medium text-gray-400 uppercase hover:text-white"
                        >
                          {col.label}
                          {sortKey === col.key && <span aria-hidden="true" className="ml-1">{sortAsc ? '↑' : '↓'}</span>}
                        </button>
                      </th>
                    ))}
                    {onNavigate && <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-400 uppercase">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((row) => (
                    <tr
                      key={row.ticker}
                      className="border-b border-gray-800 hover:bg-gray-900 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-bold text-blue-400">
                        {onNavigate ? (
                          <button onClick={() => onNavigate('chart', row.ticker)} className="hover:text-blue-300">{row.ticker}</button>
                        ) : row.ticker}
                      </td>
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
                      <td className="px-4 py-3 text-gray-300">{row.sector || '—'}</td>
                      <td className="px-4 py-3 text-gray-300">{fmtMktCap(row.market_cap)}</td>
                      <td className="px-4 py-3 text-gray-300">${fmt(row.week_52_high)}</td>
                      <td className="px-4 py-3 text-gray-300">${fmt(row.week_52_low)}</td>
                      {onNavigate && (
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button onClick={() => onNavigate('chart', row.ticker)} className="text-xs text-blue-400 hover:text-blue-300 mr-3">Chart</button>
                          <button onClick={() => onNavigate('signals', row.ticker)} className="text-xs text-gray-400 hover:text-white">Signals</button>
                        </td>
                      )}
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
