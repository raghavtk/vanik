import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { fetchPortfolioWorkspace, fetchSavedHoldings, saveHoldings } from '../api.js'

const COLORS = ['#3b82f6', '#8b5cf6', '#14b8a6', '#f59e0b', '#ef4444', '#ec4899', '#64748b']

function money(value) {
  return Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value || 0)
}

function group(rows, key) {
  const values = {}
  rows.forEach((row) => { values[row[key] || 'Unclassified'] = (values[row[key] || 'Unclassified'] || 0) + (row.market_value || 0) })
  return Object.entries(values).map(([name, value]) => ({ name, value }))
}

export default function PortfolioWorkspace() {
  const navigate = useNavigate()
  const fileRef = useRef(null)
  const [holdings, setHoldings] = useState([])
  const [workspace, setWorkspace] = useState(null)
  const [form, setForm] = useState({ ticker: '', shares: '', avg_cost: '', category: '' })
  const [view, setView] = useState('sector')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const [saved, summary] = await Promise.all([fetchSavedHoldings(), fetchPortfolioWorkspace()])
      setHoldings(saved.holdings)
      setWorkspace(summary)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  const pieData = useMemo(() => group(workspace?.holdings || [], view === 'market_cap' ? 'market_cap_bucket' : view), [workspace, view])

  async function persist(next) {
    setError('')
    try {
      await saveHoldings(next.map(({ ticker, shares, avg_cost, category, notes }) => ({ ticker, shares, avg_cost, category, notes })))
      setHoldings(next)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  function add(event) {
    event.preventDefault()
    const ticker = form.ticker.trim().toUpperCase()
    const next = [...holdings.filter((holding) => holding.ticker !== ticker), { ...form, ticker, shares: Number(form.shares), avg_cost: Number(form.avg_cost) }]
    persist(next)
    setForm({ ticker: '', shares: '', avg_cost: '', category: '' })
  }

  function exportPortfolio() {
    const blob = new Blob([JSON.stringify({ holdings }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = 'vanik-portfolio.json'; anchor.click(); URL.revokeObjectURL(url)
  }

  function importPortfolio(event) {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result)
        persist(Array.isArray(parsed) ? parsed : parsed.holdings)
      } catch {
        setError('That file is not a valid Vanik portfolio export.')
      }
    }
    reader.readAsText(file)
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="text-sm font-medium text-emerald-400">Portfolio</p><h1 className="text-3xl font-semibold text-white">Understand what you own</h1><p className="mt-2 text-sm text-gray-400">Allocation and concentration are shown before stock-by-stock noise.</p></div>
        <div className="flex gap-2"><button onClick={() => fileRef.current?.click()} className="rounded border border-gray-700 px-3 py-2 text-sm">Import</button><input ref={fileRef} type="file" accept=".json" className="hidden" onChange={importPortfolio} /><button onClick={exportPortfolio} className="rounded border border-gray-700 px-3 py-2 text-sm">Export</button><button onClick={load} className="rounded bg-emerald-600 px-3 py-2 text-sm hover:bg-emerald-500">Refresh prices</button></div>
      </header>

      {error && <p role="alert" className="rounded bg-red-950 p-3 text-sm text-red-300">{error}</p>}
      {loading && <p role="status" className="text-sm text-gray-400">Refreshing your holdings…</p>}

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5"><p className="text-xs uppercase text-gray-500">Portfolio value</p><p className="mt-2 text-2xl font-semibold">{money(workspace?.total_value)}</p></div>
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5"><p className="text-xs uppercase text-gray-500">Total gain / loss</p><p className={`mt-2 text-2xl font-semibold ${(workspace?.total_gain_loss || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{money(workspace?.total_gain_loss)} <span className="text-sm">({workspace?.total_gain_loss_pct || 0}%)</span></p></div>
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5"><p className="text-xs uppercase text-gray-500">Concentration</p><p className="mt-2 text-sm text-amber-300">{workspace?.warnings?.[0] || 'No holding exceeds 35% of current value.'}</p></div>
      </section>

      <section className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <div className="flex items-center justify-between"><h2 className="font-semibold">Allocation</h2><select value={view} onChange={(event) => setView(event.target.value)} className="rounded border border-gray-700 bg-gray-950 px-2 py-1 text-sm"><option value="sector">Sector</option><option value="market_cap">Company size</option><option value="category">Your category</option><option value="ticker">Holding</option></select></div>
          <div className="h-72"><ResponsiveContainer><PieChart><Pie data={pieData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={92} paddingAngle={2}>{pieData.map((entry, index) => <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />)}</Pie><Tooltip formatter={(value) => money(value)} contentStyle={{ background: '#111827', borderColor: '#374151' }} /><Legend /></PieChart></ResponsiveContainer></div>
        </div>
        <form onSubmit={add} className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <h2 className="font-semibold">Add or update a holding</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs text-gray-400">Ticker<input required value={form.ticker} onChange={(event) => setForm({ ...form, ticker: event.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 p-2 text-sm" placeholder="AAPL" /></label><label className="text-xs text-gray-400">Shares<input required type="number" step="any" min="0" value={form.shares} onChange={(event) => setForm({ ...form, shares: event.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 p-2 text-sm" /></label><label className="text-xs text-gray-400">Average cost<input required type="number" step="any" min="0" value={form.avg_cost} onChange={(event) => setForm({ ...form, avg_cost: event.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 p-2 text-sm" /></label><label className="text-xs text-gray-400">Your category<input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-950 p-2 text-sm" placeholder="Core, growth…" /></label></div>
          <button className="mt-4 rounded bg-emerald-600 px-4 py-2 text-sm hover:bg-emerald-500">Save holding</button>
          <button type="button" onClick={() => navigate('/assistant', { state: { prompt: 'Review my saved portfolio for concentration, diversification, and data gaps.' } })} className="ml-2 rounded border border-gray-700 px-4 py-2 text-sm">Ask Assistant</button>
        </form>
      </section>

      <section className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-gray-800 text-xs uppercase text-gray-400"><tr><th className="p-3">Holding</th><th className="p-3">Value</th><th className="p-3">Allocation</th><th className="p-3">Gain/loss</th><th className="p-3">Sector</th><th className="p-3">Size</th><th className="p-3"></th></tr></thead><tbody className="divide-y divide-gray-800">{workspace?.holdings?.map((holding) => <tr key={holding.ticker}><td className="p-3"><Link to={`/company/${holding.ticker}`} className="font-semibold text-emerald-400">{holding.ticker}</Link><div className="text-xs text-gray-500">{holding.shares} shares at {money(holding.avg_cost)}</div></td><td className="p-3">{money(holding.market_value)}</td><td className="p-3">{holding.allocation_pct}%</td><td className={`p-3 ${holding.gain_loss >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{money(holding.gain_loss)} ({holding.gain_loss_pct}%)</td><td className="p-3">{holding.sector}</td><td className="p-3">{holding.market_cap_bucket}</td><td className="p-3 text-right"><button onClick={() => persist(holdings.filter((item) => item.ticker !== holding.ticker))} className="text-xs text-red-400">Remove</button></td></tr>)}</tbody></table></div></section>
    </div>
  )
}
