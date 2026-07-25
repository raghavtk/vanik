import { useEffect, useState } from 'react'
import { addEarningsToCalendar, fetchEarnings } from '../api.js'

const TICKERS_STORAGE_KEY = 'vanik_earnings_tickers'
const DEFAULT_TICKERS = 'AAPL, MSFT, NVDA, TSLA, GOOGL'

function daysColor(days) {
  if (days == null) return 'text-gray-400'
  if (days > 30) return 'text-green-400'
  if (days >= 7) return 'text-amber-400'
  return 'text-red-400'
}

function Toast({ message, type, onClose }) {
  return (
    <div
      className={`fixed bottom-6 right-6 text-white px-5 py-3 rounded-xl shadow-lg flex items-center gap-3 z-50 animate-bounce-once ${
        type === 'error' ? 'bg-red-700' : 'bg-green-700'
      }`}
      role={type === 'error' ? 'alert' : 'status'}
      aria-live={type === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      <span>{message}</span>
      <button onClick={onClose} className="text-white/80 hover:text-white" aria-label="Dismiss notification">✕</button>
    </div>
  )
}

export default function EarningsCalendar({ onNavigate }) {
  const [tickers, setTickers] = useState(
    () => localStorage.getItem(TICKERS_STORAGE_KEY) || DEFAULT_TICKERS,
  )
  const [results, setResults] = useState(null)
  const [resultErrors, setResultErrors] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [calLoading, setCalLoading] = useState({})
  const [toast, setToast] = useState(null)

  useEffect(() => {
    localStorage.setItem(TICKERS_STORAGE_KEY, tickers)
  }, [tickers])

  async function fetchDates() {
    const tickerList = tickers.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean)
    if (!tickerList.length) return
    setLoading(true)
    setError('')
    setResultErrors([])
    try {
      const data = await fetchEarnings(tickerList.join(','))
      setResults(data.results || [])
      setResultErrors(data.errors || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function addToCalendar(ticker, date) {
    setCalLoading((prev) => ({ ...prev, [ticker]: true }))
    try {
      await addEarningsToCalendar(ticker, date)
      setToast({ message: `Added ${ticker} earnings (${date}) to your calendar.`, type: 'success' })
      setTimeout(() => setToast(null), 4000)
    } catch (err) {
      setToast({ message: `Could not add ${ticker}: ${err.message}`, type: 'error' })
      setTimeout(() => setToast(null), 4000)
    } finally {
      setCalLoading((prev) => ({ ...prev, [ticker]: false }))
    }
  }

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-4">Earnings Calendar</h2>

      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 mb-6">
        <label className="text-xs text-gray-400 mb-1 block">Tickers (comma-separated)</label>
        <textarea
          value={tickers}
          onChange={(e) => setTickers(e.target.value)}
          rows={2}
          className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-emerald-500 mb-3"
        />
        <button
          onClick={fetchDates}
          disabled={loading}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors"
        >
          {loading ? 'Fetching…' : 'Fetch Dates'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4">{error}</div>}

      {resultErrors.length > 0 && (
        <div className="bg-red-950/40 border border-red-900 rounded-xl p-4 mb-4" role="alert">
          <p className="text-sm font-medium text-red-300 mb-2">Some earnings dates could not be fetched:</p>
          <ul className="space-y-1 text-xs text-red-400">
            {resultErrors.map((item, index) => (
              <li key={`${item.ticker}-${item.code || index}`}>
                <span className="font-mono font-bold">{item.ticker}</span>: {item.message || item.code || 'Unknown error'}
              </li>
            ))}
          </ul>
        </div>
      )}

      {results && (
        <div className="overflow-x-auto rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-900 border-b border-gray-800">
                {['Ticker', 'Earnings Date', 'Days Away', 'Source', 'Status', 'Actions'].map((h) => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-400 uppercase">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {results.map((row) => (
                <tr key={row.ticker} className="border-b border-gray-800 hover:bg-gray-900">
                  <td className="px-4 py-3">
                    {onNavigate ? (
                      <button
                        onClick={() => onNavigate('chart', row.ticker)}
                        className="font-mono font-bold text-emerald-400 hover:text-emerald-300"
                        aria-label={`Open ${row.ticker} chart`}
                      >
                        {row.ticker}
                      </button>
                    ) : (
                      <span className="font-mono font-bold text-emerald-400">{row.ticker}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-300">{row.earnings_date || 'Unknown'}</td>
                  <td className={`px-4 py-3 font-medium ${daysColor(row.days_away)}`}>
                    {row.days_away != null ? `${row.days_away}d` : 'Unknown'}
                  </td>
                  <td className="px-4 py-3 text-gray-400">{row.source || 'Unknown'}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${
                      row.status === 'scheduled'
                        ? 'bg-green-950 text-green-300'
                        : 'bg-gray-800 text-gray-400'
                    }`}>
                      {row.status || 'unknown'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      {row.earnings_date ? (
                        <button
                          onClick={() => addToCalendar(row.ticker, row.earnings_date)}
                          disabled={!!calLoading[row.ticker]}
                          className="text-xs bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white px-3 py-1.5 rounded-lg transition-colors"
                        >
                          {calLoading[row.ticker] ? 'Adding…' : '+ Calendar'}
                        </button>
                      ) : (
                        <span className="text-gray-600 text-xs">Date unavailable</span>
                      )}
                      {onNavigate && (
                        <button
                          onClick={() => onNavigate('signals', row.ticker)}
                          className="text-xs text-emerald-400 hover:text-emerald-300"
                        >
                          Signals
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {results.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-500">No earnings results returned.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
