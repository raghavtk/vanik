import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { addResearchNote, addToWatchlist, fetchCompany, fetchEarnings, refreshCompany } from '../api.js'
import FinancialChart from './FinancialChart.jsx'

const GROUPS = {
  growth: 'Growth',
  profitability: 'Profitability',
  health: 'Financial health',
  valuation: 'Valuation',
}

function display(value, unit) {
  if (value == null) return 'Not available'
  if (unit === 'percent') return `${Number(value).toFixed(1)}%`
  if (unit === 'usd') return Intl.NumberFormat('en-US', { notation: 'compact', style: 'currency', currency: 'USD' }).format(value)
  return Number(value).toFixed(2)
}

export default function CompanyResearch() {
  const { ticker: routeTicker } = useParams()
  const navigate = useNavigate()
  const ticker = routeTicker?.toUpperCase()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState(ticker || '')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [earnings, setEarnings] = useState(null)

  function load() {
    setLoading(true)
    setError('')
    fetchCompany(ticker).then(setData).catch((err) => setError(err.message)).finally(() => setLoading(false))
  }

  useEffect(load, [ticker])
  useEffect(() => {
    fetchEarnings(ticker).then((result) => setEarnings(result.results?.[0] || null)).catch(() => setEarnings(null))
  }, [ticker])

  const factsByConcept = useMemo(() => {
    const grouped = {}
    data?.facts?.forEach((fact) => {
      grouped[fact.concept] ||= []
      grouped[fact.concept].push(fact)
    })
    Object.values(grouped).forEach((facts) => facts.sort((a, b) => a.fiscal_year - b.fiscal_year))
    return grouped
  }, [data])

  async function refresh() {
    setRefreshing(true)
    setError('')
    try {
      setData(await refreshCompany(ticker, true))
      setMessage('Company profile and SEC financial facts refreshed.')
    } catch (err) {
      setError(err.message)
    } finally {
      setRefreshing(false)
    }
  }

  if (loading) return <div className="p-12 text-center text-gray-400">Building the {ticker} research workspace…</div>
  if (error && !data) return <div className="mx-auto max-w-3xl p-8"><p role="alert" className="rounded bg-red-950 p-4 text-red-300">{error}</p></div>
  const company = data?.company || {}

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <header className="space-y-4">
        <form onSubmit={(event) => { event.preventDefault(); if (search.trim()) navigate(`/company/${search.trim().toUpperCase()}`) }} className="flex max-w-md gap-2">
          <input aria-label="Company ticker" value={search} onChange={(event) => setSearch(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 px-3 py-2" placeholder="Search a ticker, e.g. AAPL" />
          <button className="rounded-lg bg-emerald-600 px-4 py-2 text-sm hover:bg-emerald-500">Open</button>
        </form>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3"><h1 className="text-3xl font-semibold text-white">{company.name}</h1><span className="rounded bg-gray-800 px-2 py-1 font-mono text-sm text-emerald-300">{ticker}</span></div>
            <p className="mt-1 text-sm text-gray-400">{[company.sector, company.industry, company.exchange].filter(Boolean).join(' · ') || 'Classification not loaded'}</p>
            <p className="mt-1 text-xs text-gray-500">Profile source: {company.source || 'unknown'} · refreshed {company.updated_at?.slice(0, 10) || 'never'}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => addToWatchlist(ticker).then(() => setMessage(`${ticker} added to your watchlist.`))} className="rounded-lg border border-gray-700 px-4 py-2 text-sm">Add to watchlist</button>
            <button onClick={refresh} disabled={refreshing} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm hover:bg-emerald-500 disabled:opacity-50">{refreshing ? 'Refreshing…' : 'Refresh data'}</button>
          </div>
        </div>
        {message && <p role="status" className="text-sm text-emerald-400">{message}</p>}
        {error && <p role="alert" className="rounded bg-red-950 p-3 text-sm text-red-300">{error}</p>}
      </header>

      <section className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <article className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <h2 className="font-semibold text-white">What the company does</h2>
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-gray-300">{company.description || 'Refresh this company to load its business description.'}</p>
        </article>
        <article className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <h2 className="font-semibold text-white">Next earnings & research note</h2>
          <div className="mt-3 rounded-lg bg-gray-950 p-3"><p className="text-xs uppercase text-gray-500">Expected earnings date</p><p className="mt-1 text-lg font-medium text-white">{earnings?.earnings_date || 'Not currently available'}</p><p className="text-xs text-gray-600">{earnings?.earnings_date ? `${earnings.days_away} days away · ${earnings.source}` : 'Check the company’s investor-relations site before relying on a calendar date.'}</p></div>
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={4} className="mt-3 w-full rounded border border-gray-700 bg-gray-950 p-3 text-sm" placeholder="Write what you want to verify later…" />
          <button onClick={() => addResearchNote(ticker, note).then(() => { setNote(''); setMessage('Research note saved locally.') })} disabled={!note.trim()} className="mt-2 rounded bg-gray-700 px-3 py-2 text-sm disabled:opacity-40">Save note</button>
        </article>
      </section>

      <section>
        <div className="mb-3"><h2 className="text-xl font-semibold text-white">Financial scorecard</h2><p className="text-sm text-gray-400">A number is shown only when its source and period are known. Hover a metric to see what it means.</p></div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Object.entries(GROUPS).map(([category, label]) => (
            <article key={category} className="rounded-xl border border-gray-800 bg-gray-900 p-4">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-400">{label}</h3>
              <dl className="space-y-3">
                {Object.entries(data.metric_definitions).filter(([, definition]) => definition.category === category).map(([key, definition]) => {
                  const metric = data.metrics[key]
                  return <div key={key} title={definition.description} className="border-b border-gray-800 pb-2 last:border-0"><dt className="text-xs text-gray-400">{definition.label}</dt><dd className="mt-1 text-lg font-medium text-white">{display(metric?.value, definition.unit)}</dd><p className="text-[11px] text-gray-600">{metric ? `${metric.source} · ${metric.period}` : 'Missing; not estimated'}</p></div>
                })}
              </dl>
            </article>
          ))}
        </div>
      </section>

      <FinancialChart ticker={ticker} />

      <section className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <h2 className="font-semibold text-white">Five-year financial history</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm"><thead className="text-left text-xs text-gray-500"><tr><th className="py-2">Metric</th>{[...new Set(data.facts.map((fact) => fact.fiscal_year))].sort().slice(-5).map((year) => <th key={year} className="px-2 text-right">{year}</th>)}</tr></thead>
              <tbody>{['revenue', 'operating_income', 'net_income', 'operating_cash_flow'].map((concept) => <tr key={concept} className="border-t border-gray-800"><td className="py-2 capitalize text-gray-300">{concept.replaceAll('_', ' ')}</td>{[...new Set(data.facts.map((fact) => fact.fiscal_year))].sort().slice(-5).map((year) => {
                const fact = factsByConcept[concept]?.find((item) => item.fiscal_year === year)
                return <td key={year} className="px-2 text-right text-gray-300">{fact ? Intl.NumberFormat('en-US', { notation: 'compact' }).format(fact.value) : '—'}</td>
              })}</tr>)}</tbody>
            </table>
          </div>
        </article>
        <article className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <h2 className="font-semibold text-white">Recent reported quarters</h2>
          <p className="mt-1 text-xs text-gray-500">Reported SEC values, not analyst estimates or “surprises.”</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {data.quarterly_facts?.filter((fact) => fact.concept === 'revenue').slice(0, 3).map((fact) => <div key={`${fact.fiscal_year}-${fact.fiscal_period}`} className="rounded bg-gray-950 p-2"><p className="text-[11px] text-gray-500">FY{fact.fiscal_year} {fact.fiscal_period}</p><p className="mt-1 text-sm font-medium">{Intl.NumberFormat('en-US', { notation: 'compact' }).format(fact.value)}</p><p className="text-[10px] text-gray-600">Revenue</p></div>)}
          </div>
          <h2 className="mt-5 font-semibold text-white">Recent SEC filings</h2>
          <p className="mt-1 text-xs text-gray-500">Official events and reports, not AI-generated news.</p>
          <ul className="mt-3 divide-y divide-gray-800">{data.filings.map((filing) => <li key={filing.accession} className="flex items-center justify-between py-3"><div><span className="font-medium text-gray-200">{filing.form}</span><p className="text-xs text-gray-500">{filing.filed_at}</p></div><a href={filing.url} target="_blank" rel="noreferrer" className="text-sm text-emerald-400">Open filing ↗</a></li>)}</ul>
          {!data.filings.length && <p className="mt-4 text-sm text-gray-500">Refresh with SEC data to load filings and annual statements.</p>}
        </article>
      </section>
    </div>
  )
}
