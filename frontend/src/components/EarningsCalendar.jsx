import { useState } from 'react'
import { fetchEarnings, chatWithAgent } from '../api.js'

function daysColor(days) {
  if (days == null) return 'text-gray-400'
  if (days > 30) return 'text-green-400'
  if (days >= 7) return 'text-amber-400'
  return 'text-red-400'
}

function Toast({ message, onClose }) {
  return (
    <div className="fixed bottom-6 right-6 bg-green-700 text-white px-5 py-3 rounded-xl shadow-lg flex items-center gap-3 z-50 animate-bounce-once">
      <span>{message}</span>
      <button onClick={onClose} className="text-green-200 hover:text-white">✕</button>
    </div>
  )
}

export default function EarningsCalendar() {
  const [tickers, setTickers] = useState('AAPL, MSFT, NVDA, TSLA, GOOGL')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [calLoading, setCalLoading] = useState({})
  const [toast, setToast] = useState(null)

  async function fetchDates() {
    const tickerList = tickers.split(',').map((t) => t.trim()).filter(Boolean)
    if (!tickerList.length) return
    setLoading(true)
    setError('')
    try {
      const data = await fetchEarnings(tickerList.join(','))
      setResults(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function addToCalendar(ticker, date) {
    setCalLoading((prev) => ({ ...prev, [ticker]: true }))
    try {
      await chatWithAgent(`Add ${ticker} earnings on ${date} to my calendar`, [])
      setToast(`Added ${ticker} earnings (${date}) to your calendar!`)
      setTimeout(() => setToast(null), 4000)
    } catch (err) {
      setToast(`Error: ${err.message}`)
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
          className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-blue-500 mb-3"
        />
        <button
          onClick={fetchDates}
          disabled={loading}
          className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors"
        >
          {loading ? 'Fetching…' : 'Fetch Dates'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4">{error}</div>}

      {results && (
        <div className="overflow-x-auto rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-900 border-b border-gray-800">
                {['Ticker', 'Earnings Date', 'Days Away', 'Add to Calendar'].map((h) => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-400 uppercase">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {results.map((row) => (
                <tr key={row.ticker} className="border-b border-gray-800 hover:bg-gray-900">
                  <td className="px-4 py-3 font-mono font-bold text-blue-400">{row.ticker}</td>
                  <td className="px-4 py-3 text-gray-300">{row.earnings_date || '—'}</td>
                  <td className={`px-4 py-3 font-medium ${daysColor(row.days_away)}`}>
                    {row.days_away != null ? `${row.days_away}d` : '—'}
                  </td>
                  <td className="px-4 py-3">
                    {row.earnings_date ? (
                      <button
                        onClick={() => addToCalendar(row.ticker, row.earnings_date)}
                        disabled={!!calLoading[row.ticker]}
                        className="text-xs bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white px-3 py-1.5 rounded-lg transition-colors"
                      >
                        {calLoading[row.ticker] ? 'Adding…' : '+ Calendar'}
                      </button>
                    ) : (
                      <span className="text-gray-600 text-xs">N/A</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  )
}
