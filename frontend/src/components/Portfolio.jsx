import { useState, useEffect } from 'react'
import { fetchPortfolioSummary } from '../api.js'

const LS_KEY = 'stock_helper_portfolio'

function loadHoldings() {
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY)) || []
    return Array.isArray(saved) ? mergeHoldings(saved) : []
  } catch {
    return []
  }
}

function saveHoldings(h) {
  localStorage.setItem(LS_KEY, JSON.stringify(h))
}

function mergeHoldings(items) {
  const merged = new Map()
  items.forEach((item) => {
    const ticker = String(item.ticker || '').trim().toUpperCase()
    const shares = Number(item.shares)
    const avgCost = Number(item.avg_cost)
    if (!ticker || !Number.isFinite(shares) || shares <= 0 || !Number.isFinite(avgCost) || avgCost <= 0) {
      throw new Error('Each holding needs a ticker, positive shares, and a positive average cost.')
    }
    const existing = merged.get(ticker)
    if (existing) {
      const totalShares = existing.shares + shares
      existing.avg_cost = ((existing.shares * existing.avg_cost) + (shares * avgCost)) / totalShares
      existing.shares = totalShares
    } else {
      merged.set(ticker, { ticker, shares, avg_cost: avgCost })
    }
  })
  return [...merged.values()]
}

function messages(value) {
  if (!value) return []
  if (Array.isArray(value)) {
    return value.map((item) => typeof item === 'string' ? item : `${item.ticker || item.symbol || ''}${item.ticker || item.symbol ? ': ' : ''}${item.message || item.error || JSON.stringify(item)}`)
  }
  return Object.entries(value).map(([key, item]) => `${key}: ${typeof item === 'string' ? item : item?.message || JSON.stringify(item)}`)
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

export default function Portfolio({ onNavigate, onAskAI }) {
  const [holdings, setHoldings] = useState(loadHoldings)
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [editingTicker, setEditingTicker] = useState('')
  const [lastUpdated, setLastUpdated] = useState('')

  const [ticker, setTicker] = useState('')
  const [shares, setShares] = useState('')
  const [avgCost, setAvgCost] = useState('')

  useEffect(() => {
    saveHoldings(holdings)
  }, [holdings])

  useEffect(() => {
    const existing = loadHoldings()
    if (!existing.length) return
    let active = true
    setLoading(true)
    fetchPortfolioSummary(existing)
      .then((data) => {
        if (!active) return
        setSummary(data)
        setLastUpdated(data.as_of || new Date().toISOString())
      })
      .catch((err) => active && setError(err.message))
      .finally(() => active && setLoading(false))
    return () => { active = false }
  }, [])

  function resetForm() {
    setTicker('')
    setShares('')
    setAvgCost('')
    setEditingTicker('')
    setFormError('')
  }

  function addHolding() {
    const cleanTicker = ticker.trim().toUpperCase()
    const shareCount = Number(shares)
    const cost = Number(avgCost)
    if (!cleanTicker || !Number.isFinite(shareCount) || shareCount <= 0 || !Number.isFinite(cost) || cost <= 0) {
      setFormError('Enter a ticker, positive shares, and a positive average cost.')
      return
    }
    setHoldings((prev) => {
      const withoutEdited = editingTicker ? prev.filter((item) => item.ticker !== editingTicker) : prev
      return mergeHoldings([...withoutEdited, { ticker: cleanTicker, shares: shareCount, avg_cost: cost }])
    })
    setSummary(null)
    resetForm()
  }

  function editHolding(holding) {
    setTicker(holding.ticker)
    setShares(String(holding.shares))
    setAvgCost(String(holding.avg_cost))
    setEditingTicker(holding.ticker)
    setFormError('')
  }

  function removeHolding(tickerToRemove) {
    setHoldings((prev) => prev.filter((item) => item.ticker !== tickerToRemove))
    setSummary(null)
    if (editingTicker === tickerToRemove) resetForm()
  }

  async function refresh(items = holdings) {
    if (!items.length) return
    setLoading(true)
    setError('')
    try {
      const data = await fetchPortfolioSummary(items)
      setSummary(data)
      setLastUpdated(data.as_of || new Date().toISOString())
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function exportJson() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ holdings }, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `portfolio-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  function importJson(event) {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result)
        const imported = Array.isArray(parsed) ? parsed : parsed.holdings
        if (!Array.isArray(imported)) throw new Error('JSON must contain a holdings array.')
        const next = mergeHoldings(imported)
        setHoldings(next)
        setSummary(null)
        setError('')
        resetForm()
        if (next.length) refresh(next)
      } catch (err) {
        setError(`Import failed: ${err.message}`)
      }
    }
    reader.readAsText(file)
    event.target.value = ''
  }

  const displayRows = summary ? (summary.holdings || []) : holdings.map((h) => ({ ...h, current_price: null, market_value: null, gain_loss: null, gain_loss_pct: null, day_change_pct: null }))
  const warnings = messages(summary?.warnings)
  const summaryErrors = messages(summary?.errors)

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-4">Portfolio</h2>

      {/* Add holding form */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 mb-6">
        <p className="text-xs text-gray-400 mb-3 uppercase tracking-wide">{editingTicker ? `Edit ${editingTicker}` : 'Add Holding'}</p>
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
                min={type === 'number' ? '0' : undefined}
                step={type === 'number' ? 'any' : undefined}
                value={value}
                onChange={(e) => set(e.target.value)}
                placeholder={placeholder}
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          ))}
          <button
            onClick={addHolding}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
          >
            {editingTicker ? 'Save' : 'Add'}
          </button>
          {editingTicker && (
            <button onClick={resetForm} className="bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded-lg text-sm font-medium">
              Cancel
            </button>
          )}
          <button
            onClick={refresh}
            disabled={loading || !holdings.length}
            className="bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors ml-auto"
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        {formError && <p role="alert" className="text-red-400 text-sm mt-3">{formError}</p>}
        <div className="flex flex-wrap items-center gap-3 mt-4 pt-4 border-t border-gray-800">
          <label className="cursor-pointer bg-gray-800 hover:bg-gray-700 text-gray-200 px-3 py-2 rounded-lg text-xs font-medium">
            Import JSON
            <input type="file" accept="application/json,.json" onChange={importJson} className="sr-only" />
          </label>
          <button onClick={exportJson} disabled={!holdings.length} className="bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-200 px-3 py-2 rounded-lg text-xs font-medium">
            Export JSON
          </button>
          {onAskAI && (
            <button
              onClick={() => onAskAI(holdings)}
              disabled={!holdings.length}
              className="bg-emerald-900 hover:bg-emerald-800 disabled:opacity-40 text-emerald-200 px-3 py-2 rounded-lg text-xs font-medium"
            >
              Analyze with AI
            </button>
          )}
          {lastUpdated && (
            <span className="text-xs text-gray-500 ml-auto">
              Last updated: {new Date(lastUpdated).toLocaleString()}
            </span>
          )}
        </div>
      </div>

      {error && <div role="alert" className="text-red-400 text-sm mb-4">{error}</div>}
      {(warnings.length > 0 || summaryErrors.length > 0) && (
        <div className="grid md:grid-cols-2 gap-3 mb-4">
          {warnings.length > 0 && (
            <div className="bg-yellow-950/30 border border-yellow-900 rounded-lg p-3">
              <p className="text-xs font-medium text-yellow-300 uppercase mb-1">Warnings</p>
              {warnings.map((message, i) => <p key={i} className="text-sm text-yellow-400">{message}</p>)}
            </div>
          )}
          {summaryErrors.length > 0 && (
            <div role="alert" className="bg-red-950/30 border border-red-900 rounded-lg p-3">
              <p className="text-xs font-medium text-red-300 uppercase mb-1">Errors</p>
              {summaryErrors.map((message, i) => <p key={i} className="text-sm text-red-400">{message}</p>)}
            </div>
          )}
        </div>
      )}

      {holdings.length === 0 ? (
        <div className="text-gray-500 text-sm">No holdings yet. Add some above.</div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-gray-800 mb-4">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-900 border-b border-gray-800">
                  {['Ticker', 'Shares', 'Avg Cost', 'Current Price', 'Market Value', 'Allocation', 'Gain/Loss $', 'Gain/Loss %', 'Day Change %', 'Actions'].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-400 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row) => (
                  <tr key={row.ticker} className="border-b border-gray-800 hover:bg-gray-900">
                    <td className="px-4 py-3 font-mono font-bold text-blue-400">
                      {onNavigate ? <button onClick={() => onNavigate('chart', row.ticker)} className="hover:text-blue-300">{row.ticker}</button> : row.ticker}
                    </td>
                    <td className="px-4 py-3 text-gray-300">{row.shares}</td>
                    <td className="px-4 py-3 text-gray-300">${row.avg_cost?.toFixed(2)}</td>
                    <td className="px-4 py-3 text-gray-100">{row.current_price != null ? `$${row.current_price.toFixed(2)}` : '—'}</td>
                    <td className="px-4 py-3 text-gray-100">{row.market_value != null ? `$${row.market_value.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—'}</td>
                    <td className="px-4 py-3 text-gray-300">{row.allocation_pct != null ? `${row.allocation_pct.toFixed(2)}%` : '—'}</td>
                    <td className={`px-4 py-3 font-medium ${colorPct(row.gain_loss)}`}>{row.gain_loss != null ? fmtDollar(row.gain_loss) : '—'}</td>
                    <td className={`px-4 py-3 font-medium ${colorPct(row.gain_loss_pct)}`}>{fmtPct(row.gain_loss_pct)}</td>
                    <td className={`px-4 py-3 font-medium ${colorPct(row.day_change_pct)}`}>{fmtPct(row.day_change_pct)}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => editHolding(holdings.find((item) => item.ticker === row.ticker) || row)}
                        className="text-xs text-blue-400 hover:text-blue-300 transition-colors mr-3"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => removeHolding(row.ticker)}
                        className="text-xs text-red-400 hover:text-red-300 transition-colors mr-3"
                      >
                        Remove
                      </button>
                      {onNavigate && <button onClick={() => onNavigate('chart', row.ticker)} className="text-xs text-gray-400 hover:text-white">Chart</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {summary && (
            <div className="flex flex-wrap gap-6 bg-gray-900 border border-gray-800 rounded-xl p-4">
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
              {summary.as_of && (
                <div>
                  <p className="text-xs text-gray-500 uppercase">As Of</p>
                  <p className="text-sm text-gray-300">{new Date(summary.as_of).toLocaleString()}</p>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
