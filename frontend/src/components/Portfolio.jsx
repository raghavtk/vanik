import { useState, useEffect } from 'react'
import { fetchPortfolioSummary } from '../api.js'

const LS_KEY = 'stock_helper_portfolio'

function loadHoldings() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY)) || []
  } catch {
    return []
  }
}

function saveHoldings(h) {
  localStorage.setItem(LS_KEY, JSON.stringify(h))
}

function colorPct(n) {
  if (n == null) return 'text-gray-400'
  if (n > 0) return 'text-green-400'
  if (n < 0) return 'text-red-400'
  return 'text-gray-400'
}

function fmtPct(n) {
  if (n == null) return '—'
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`
}

function fmtDollar(n) {
  if (n == null) return '—'
  return `${n >= 0 ? '+' : ''}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export default function Portfolio() {
  const [holdings, setHoldings] = useState(loadHoldings)
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [ticker, setTicker] = useState('')
  const [shares, setShares] = useState('')
  const [avgCost, setAvgCost] = useState('')

  useEffect(() => {
    saveHoldings(holdings)
  }, [holdings])

  function addHolding() {
    if (!ticker.trim() || !shares || !avgCost) return
    setHoldings((prev) => [
      ...prev,
      { ticker: ticker.trim().toUpperCase(), shares: parseFloat(shares), avg_cost: parseFloat(avgCost) },
    ])
    setTicker('')
    setShares('')
    setAvgCost('')
  }

  function removeHolding(idx) {
    setHoldings((prev) => prev.filter((_, i) => i !== idx))
    setSummary(null)
  }

  async function refresh() {
    if (!holdings.length) return
    setLoading(true)
    setError('')
    try {
      const data = await fetchPortfolioSummary(holdings)
      setSummary(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const displayRows = summary ? summary.holdings : holdings.map((h) => ({ ...h, current_price: null, market_value: null, gain_loss: null, gain_loss_pct: null, day_change_pct: null }))

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-4">Portfolio</h2>

      {/* Add holding form */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 mb-6">
        <p className="text-xs text-gray-400 mb-3 uppercase tracking-wide">Add Holding</p>
        <div className="flex flex-wrap gap-3 items-end">
          {[
            { label: 'Ticker', value: ticker, set: setTicker, placeholder: 'AAPL', w: 'w-24' },
            { label: 'Shares', value: shares, set: setShares, placeholder: '10', w: 'w-28', type: 'number' },
            { label: 'Avg Cost ($)', value: avgCost, set: setAvgCost, placeholder: '150.00', w: 'w-32', type: 'number' },
          ].map(({ label, value, set, placeholder, w, type }) => (
            <div key={label} className={w}>
              <label className="text-xs text-gray-400 mb-1 block">{label}</label>
              <input
                type={type || 'text'}
                value={value}
                onChange={(e) => set(e.target.value)}
                placeholder={placeholder}
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          ))}
          <button
            onClick={addHolding}
            disabled={!ticker.trim() || !shares || !avgCost}
            className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
          >
            Add
          </button>
          <button
            onClick={refresh}
            disabled={loading || !holdings.length}
            className="bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors ml-auto"
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="text-red-400 text-sm mb-4">{error}</div>}

      {holdings.length === 0 ? (
        <div className="text-gray-500 text-sm">No holdings yet. Add some above.</div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-gray-800 mb-4">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-900 border-b border-gray-800">
                  {['Ticker', 'Shares', 'Avg Cost', 'Current Price', 'Market Value', 'Gain/Loss $', 'Gain/Loss %', 'Day Change %', ''].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-400 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row, i) => (
                  <tr key={row.ticker + i} className="border-b border-gray-800 hover:bg-gray-900">
                    <td className="px-4 py-3 font-mono font-bold text-blue-400">{row.ticker}</td>
                    <td className="px-4 py-3 text-gray-300">{row.shares}</td>
                    <td className="px-4 py-3 text-gray-300">${row.avg_cost?.toFixed(2)}</td>
                    <td className="px-4 py-3 text-gray-100">{row.current_price != null ? `$${row.current_price.toFixed(2)}` : '—'}</td>
                    <td className="px-4 py-3 text-gray-100">{row.market_value != null ? `$${row.market_value.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—'}</td>
                    <td className={`px-4 py-3 font-medium ${colorPct(row.gain_loss)}`}>{row.gain_loss != null ? fmtDollar(row.gain_loss) : '—'}</td>
                    <td className={`px-4 py-3 font-medium ${colorPct(row.gain_loss_pct)}`}>{fmtPct(row.gain_loss_pct)}</td>
                    <td className={`px-4 py-3 font-medium ${colorPct(row.day_change_pct)}`}>{fmtPct(row.day_change_pct)}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => removeHolding(i)}
                        className="text-xs text-red-400 hover:text-red-300 transition-colors"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {summary && (
            <div className="flex gap-6 bg-gray-900 border border-gray-800 rounded-xl p-4">
              <div>
                <p className="text-xs text-gray-500 uppercase">Total Value</p>
                <p className="text-xl font-bold text-white">${summary.total_value.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase">Total Gain/Loss</p>
                <p className={`text-xl font-bold ${colorPct(summary.total_gain_loss)}`}>
                  {fmtDollar(summary.total_gain_loss)} ({fmtPct(summary.total_gain_loss_pct)})
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
