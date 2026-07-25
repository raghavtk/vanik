import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchMetricCatalog, fetchSavedScreens, runResearchScreen, saveResearchScreen, syncUniverse } from '../api.js'

const FALLBACK_RULE = { metric: 'revenue_cagr_5y', operator: 'gt', value: 15 }

function formatMetric(value, unit) {
  if (value == null) return '—'
  if (unit === 'percent') return `${Number(value).toFixed(1)}%`
  if (unit === 'usd') return Intl.NumberFormat('en-US', { notation: 'compact', style: 'currency', currency: 'USD' }).format(value)
  return Number(value).toFixed(2)
}

export default function Discover() {
  const [catalog, setCatalog] = useState([])
  const [saved, setSaved] = useState([])
  const [rules, setRules] = useState({ op: 'and', rules: [{ ...FALLBACK_RULE }] })
  const [results, setResults] = useState([])
  const [marketCap, setMarketCap] = useState('')
  const [sector, setSector] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    Promise.all([fetchMetricCatalog(), fetchSavedScreens()])
      .then(([metrics, screens]) => {
        setCatalog(metrics.metrics)
        setSaved(screens.results)
        const quality = screens.results.find((screen) => screen.name === 'Quality Growth')
        if (quality) setRules(quality.rules)
      })
      .catch((err) => setError(err.message))
  }, [])

  const byKey = useMemo(() => Object.fromEntries(catalog.map((metric) => [metric.key, metric])), [catalog])
  const sectors = useMemo(() => [...new Set(results.map((result) => result.sector).filter(Boolean))], [results])

  function updateRule(index, field, value) {
    setRules((current) => ({ ...current, rules: current.rules.map((rule, ruleIndex) => ruleIndex === index ? { ...rule, [field]: field === 'value' ? Number(value) : value } : rule) }))
  }

  async function run() {
    setStatus('Screening the locally stored US universe…')
    setError('')
    try {
      const data = await runResearchScreen(rules, { market_cap: marketCap || null, sector: sector || null })
      setResults(data.results)
      setStatus(`${data.count} companies matched. Missing metrics never pass a numeric rule.`)
    } catch (err) {
      setError(err.message)
      setStatus('')
    }
  }

  async function sync() {
    setStatus('Downloading the official SEC company directory…')
    setError('')
    try {
      const data = await syncUniverse()
      setStatus(`Synced ${data.companies.toLocaleString()} US reporting companies. Refresh individual companies to load fundamentals.`)
    } catch (err) {
      setError(err.message)
      setStatus('')
    }
  }

  async function save() {
    const name = window.prompt('Name this screen', 'My screen')
    if (!name) return
    const screen = await saveResearchScreen(name, rules)
    setSaved((current) => [...current.filter((item) => item.name !== screen.name), screen])
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-emerald-400">Discover</p>
          <h1 className="text-3xl font-semibold text-white">Find companies that fit your method</h1>
          <p className="mt-2 max-w-3xl text-sm text-gray-400">Start with a field and company size, then describe the financial qualities you want. Each result shows why it matched.</p>
        </div>
        <button onClick={sync} className="rounded-lg border border-gray-700 px-4 py-2 text-sm text-gray-200 hover:bg-gray-800">Sync US universe</button>
      </header>

      <section className="rounded-xl border border-gray-800 bg-gray-900 p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label className="text-sm text-gray-300">Saved screen
            <select className="ml-2 rounded border border-gray-700 bg-gray-950 px-2 py-2" onChange={(event) => {
              const screen = saved.find((item) => item.name === event.target.value)
              if (screen) setRules(screen.rules)
            }}>
              <option value="">Custom</option>
              {saved.map((screen) => <option key={screen.id} value={screen.name}>{screen.name}</option>)}
            </select>
          </label>
          <label className="text-sm text-gray-300">Company size
            <select value={marketCap} onChange={(event) => setMarketCap(event.target.value)} className="ml-2 rounded border border-gray-700 bg-gray-950 px-2 py-2">
              <option value="">Any</option><option value="mega">Mega</option><option value="large">Large</option><option value="mid">Mid</option><option value="small">Small</option><option value="micro">Micro</option>
            </select>
          </label>
          {sectors.length > 0 && <label className="text-sm text-gray-300">Sector
            <select value={sector} onChange={(event) => setSector(event.target.value)} className="ml-2 rounded border border-gray-700 bg-gray-950 px-2 py-2">
              <option value="">Any</option>{sectors.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>}
          <select aria-label="Rule group operator" value={rules.op} onChange={(event) => setRules((current) => ({ ...current, op: event.target.value }))} className="rounded border border-emerald-700 bg-emerald-950 px-3 py-2 text-sm text-emerald-200">
            <option value="and">Match ALL rules (AND)</option><option value="or">Match ANY rule (OR)</option>
          </select>
        </div>

        <div className="space-y-2">
          {rules.rules.map((rule, index) => {
            const definition = byKey[rule.metric]
            return (
              <div key={`${index}-${rule.metric}`} className="grid gap-2 rounded-lg border border-gray-800 bg-gray-950 p-3 md:grid-cols-[1fr_140px_140px_36px]">
                <div>
                  <select aria-label={`Metric ${index + 1}`} value={rule.metric} onChange={(event) => updateRule(index, 'metric', event.target.value)} className="w-full rounded border border-gray-700 bg-gray-900 px-3 py-2 text-sm">
                    {catalog.map((metric) => <option key={metric.key} value={metric.key}>{metric.label}</option>)}
                  </select>
                  <p className="mt-1 text-xs text-gray-500">{definition?.description}</p>
                  {definition?.exclude_sectors?.length > 0 && <p className="mt-1 text-xs text-amber-400">Use cautiously for {definition.exclude_sectors.join(', ')}.</p>}
                </div>
                <select aria-label={`Operator ${index + 1}`} value={rule.operator} onChange={(event) => updateRule(index, 'operator', event.target.value)} className="h-10 rounded border border-gray-700 bg-gray-900 px-3 text-sm">
                  <option value="gt">greater than</option><option value="gte">at least</option><option value="lt">less than</option><option value="lte">at most</option><option value="eq">equals</option>
                </select>
                <input aria-label={`Value ${index + 1}`} type="number" value={rule.value} onChange={(event) => updateRule(index, 'value', event.target.value)} className="h-10 rounded border border-gray-700 bg-gray-900 px-3 text-sm" />
                <button aria-label="Remove rule" onClick={() => setRules((current) => ({ ...current, rules: current.rules.filter((_, ruleIndex) => ruleIndex !== index) }))} className="h-10 rounded text-gray-500 hover:bg-red-950 hover:text-red-300">×</button>
              </div>
            )
          })}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button onClick={() => setRules((current) => ({ ...current, rules: [...current.rules, { ...FALLBACK_RULE }] }))} className="rounded-lg border border-gray-700 px-4 py-2 text-sm">Add rule</button>
          <button onClick={save} className="rounded-lg border border-gray-700 px-4 py-2 text-sm">Save screen</button>
          <button onClick={run} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-500">Run screen</button>
        </div>
      </section>

      {status && <p role="status" className="text-sm text-gray-400">{status}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-950 p-3 text-sm text-red-300">{error}</p>}

      <section className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-800 text-xs uppercase text-gray-400"><tr><th className="p-3">Company</th><th className="p-3">Sector</th>{rules.rules.slice(0, 5).map((rule) => <th key={rule.metric} className="p-3">{byKey[rule.metric]?.label || rule.metric}</th>)}<th className="p-3">Match</th></tr></thead>
            <tbody className="divide-y divide-gray-800">
              {results.map((result) => <tr key={result.ticker} className="hover:bg-gray-800/50">
                <td className="p-3"><Link to={`/company/${result.ticker}`} className="font-semibold text-emerald-400">{result.ticker}</Link><div className="text-xs text-gray-500">{result.name}</div></td>
                <td className="p-3 text-gray-300">{result.sector || 'Unclassified'}</td>
                {rules.rules.slice(0, 5).map((rule) => <td key={rule.metric} className="p-3 text-gray-200">{formatMetric(result.metrics[rule.metric], byKey[rule.metric]?.unit)}</td>)}
                <td className="p-3"><details><summary className="cursor-pointer text-xs text-emerald-400">{(result.match_details || []).length}/{rules.rules.length} rules explained</summary><ul className="mt-2 min-w-64 space-y-1 text-xs text-gray-400">{(result.match_details || []).map((detail, index) => <li key={`${detail.metric}-${index}`}>✓ {byKey[detail.metric]?.label}: {formatMetric(detail.actual, byKey[detail.metric]?.unit)} {detail.operator} {detail.value}</li>)}</ul></details></td>
              </tr>)}
              {!results.length && <tr><td colSpan={8} className="p-10 text-center text-gray-500">Sync the universe, refresh companies you follow, then run a screen.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
