import { useState, useEffect, useRef, useCallback } from 'react'
import {
  LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer,
} from 'recharts'
import {
  fetchMetricsSummary, fetchMetricsHistory,
  runProbe, clearMetrics, fetchAgentUsage, fetchHealth,
} from '../api.js'

// ── Colour helpers ────────────────────────────────────────────────────────────

const ENDPOINT_COLORS = {
  '/quote':      '#60a5fa',
  '/history':    '#34d399',
  '/signals':    '#a78bfa',
  '/screen':     '#f59e0b',
  '/predict':    '#f472b6',
  '/backtest':   '#fb923c',
  '/agent/chat': '#facc15',
  '/earnings':   '#22d3ee',
  '/portfolio':  '#86efac',
}

function endpointColor(ep) {
  for (const [key, c] of Object.entries(ENDPOINT_COLORS)) {
    if (ep.startsWith(key)) return c
  }
  return '#94a3b8'
}

function p95Color(ms) {
  if (ms == null) return 'text-gray-400'
  if (ms < 500) return 'text-green-400'
  if (ms < 2000) return 'text-amber-400'
  return 'text-red-400'
}

function fmtMs(ms) {
  if (ms == null) return '—'
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.round(ms)}ms`
}

// ── Sub-components ────────────────────────────────────────────────────────────

function KpiCard({ label, value, sub, color }) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
      <p className="text-xs text-gray-500 uppercase tracking-wide mb-1">{label}</p>
      <p className={`text-2xl font-bold ${color || 'text-white'}`}>{value ?? '—'}</p>
      {sub && <p className="text-xs text-gray-600 mt-0.5">{sub}</p>}
    </div>
  )
}

function ProbeBar({ probe, maxMs }) {
  const widthPct = maxMs > 0 ? Math.min((probe.duration_ms / maxMs) * 100, 100) : 0
  const color = probe.status === 'error' ? '#f87171' : endpointColor('/' + probe.name.toLowerCase().split(' ')[0])
  return (
    <div className="flex items-center gap-3 py-2 border-b border-gray-800 last:border-0">
      <div className="w-36 text-xs text-gray-300 shrink-0">{probe.name}</div>
      <div className="flex-1 h-5 bg-gray-800 rounded overflow-hidden">
        <div
          className="h-full rounded transition-all duration-500"
          style={{ width: `${widthPct}%`, background: color, opacity: 0.85 }}
        />
      </div>
      <div className="w-20 text-right font-mono text-xs text-gray-200">{fmtMs(probe.duration_ms)}</div>
      <div className="w-16 flex justify-end gap-1">
        {probe.cache_hit && (
          <span className="text-xs bg-green-900 text-green-400 px-1.5 py-0.5 rounded font-medium">cache</span>
        )}
        {probe.status === 'error' && (
          <span className="text-xs bg-red-900 text-red-400 px-1.5 py-0.5 rounded font-medium">error</span>
        )}
      </div>
    </div>
  )
}

function EndpointRow({ ep, stats }) {
  return (
    <tr className="border-b border-gray-800 hover:bg-gray-900 transition-colors">
      <td className="px-4 py-3">
        <span
          className="inline-block w-2 h-2 rounded-full mr-2"
          style={{ background: endpointColor(ep) }}
        />
        <span className="font-mono text-xs text-gray-200">{ep}</span>
      </td>
      <td className="px-4 py-3 text-right text-gray-300 text-sm">{stats.count.toLocaleString()}</td>
      <td className="px-4 py-3 text-right font-mono text-sm text-gray-200">{fmtMs(stats.p50)}</td>
      <td className={`px-4 py-3 text-right font-mono text-sm font-medium ${p95Color(stats.p95)}`}>{fmtMs(stats.p95)}</td>
      <td className={`px-4 py-3 text-right font-mono text-sm ${p95Color(stats.p99)}`}>{fmtMs(stats.p99)}</td>
      <td className="px-4 py-3 text-right text-sm text-gray-300">{stats.cache_hit_rate}%</td>
      <td className={`px-4 py-3 text-right text-sm ${stats.error_rate > 0 ? 'text-red-400' : 'text-gray-500'}`}>
        {stats.error_rate}%
      </td>
      <td className="px-4 py-3 text-right text-xs text-gray-500">
        {stats.avg_tool_calls != null ? stats.avg_tool_calls : '—'}
      </td>
    </tr>
  )
}

// ── Chart data helpers ─────────────────────────────────────────────────────────

function buildChartData(history, visibleEndpoints) {
  // Pivot: bucket_ts → { bucket, [endpoint]: avg_ms }
  const map = new Map()
  for (const row of history) {
    if (!visibleEndpoints.has(row.endpoint)) continue
    if (!map.has(row.bucket_ts)) map.set(row.bucket_ts, { bucket: row.bucket, bucket_ts: row.bucket_ts })
    map.get(row.bucket_ts)[row.endpoint] = row.avg_ms
  }
  return [...map.values()].sort((a, b) => a.bucket_ts - b.bucket_ts)
}

function buildAIBarData(summary) {
  const aiStats = summary?.endpoints?.['/agent/chat']
  if (!aiStats) return []
  // Fake last-N representation from p50/p95/p99
  return [
    { label: 'P50', ms: aiStats.p50 },
    { label: 'P95', ms: aiStats.p95 },
    { label: 'P99', ms: aiStats.p99 },
    { label: 'Avg', ms: aiStats.avg },
    { label: 'Min', ms: aiStats.min },
    { label: 'Max', ms: aiStats.max },
  ]
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function Benchmarks() {
  const [summary, setSummary] = useState(null)
  const [history, setHistory] = useState([])
  const [hours, setHours] = useState(24)
  const [usage, setUsage] = useState(null)
  const [health, setHealth] = useState(null)
  const [loading, setLoading] = useState(false)
  const [probeLoading, setProbeLoading] = useState(false)
  const [probeResult, setProbeResult] = useState(null)
  const [probeTicker, setProbeTicker] = useState('AAPL')
  const [error, setError] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [visibleEndpoints, setVisibleEndpoints] = useState(new Set())
  const [clearing, setClearing] = useState(false)
  const intervalRef = useRef(null)

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [s, h, u, serviceHealth] = await Promise.all([
        fetchMetricsSummary(),
        fetchMetricsHistory(hours),
        fetchAgentUsage(),
        fetchHealth().catch(() => null),
      ])
      setSummary(s)
      setHistory(h)
      setUsage(u)
      setHealth(serviceHealth)
      // Init visible endpoints on first load
      setVisibleEndpoints((prev) => {
        if (prev.size === 0 && s?.endpoints) {
          return new Set(Object.keys(s.endpoints))
        }
        return prev
      })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [hours])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  useEffect(() => {
    if (autoRefresh) {
      intervalRef.current = setInterval(loadAll, 30_000)
    } else {
      clearInterval(intervalRef.current)
    }
    return () => clearInterval(intervalRef.current)
  }, [autoRefresh, loadAll])

  async function handleProbe() {
    if (!probeTicker.trim()) return
    setProbeLoading(true)
    setProbeResult(null)
    try {
      const res = await runProbe(probeTicker.trim().toUpperCase())
      setProbeResult(res)
      // Reload summary to pick up newly recorded probe metrics
      setTimeout(loadAll, 500)
    } catch (err) {
      setError(err.message)
    } finally {
      setProbeLoading(false)
    }
  }

  async function handleClear() {
    if (!window.confirm('Clear all recorded benchmark metrics? This cannot be undone.')) return
    setClearing(true)
    try {
      await clearMetrics()
      setSummary(null)
      setHistory([])
      setProbeResult(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setClearing(false)
    }
  }

  function toggleEndpoint(ep) {
    setVisibleEndpoints((prev) => {
      const next = new Set(prev)
      if (next.has(ep)) next.delete(ep)
      else next.add(ep)
      return next
    })
  }

  const overall = summary?.overall || {}
  const endpoints = summary?.endpoints || {}
  const endpointList = Object.keys(endpoints).sort()
  const chartData = buildChartData(history, visibleEndpoints)
  const aiBarData = buildAIBarData(summary)
  const aiStats = endpoints['/agent/chat']
  const probeMaxMs = probeResult ? Math.max(...probeResult.probes.map((p) => p.duration_ms)) : 1

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <h2 className="text-xl font-bold text-white">Performance Benchmarks</h2>
            <span className="text-xs bg-gray-800 text-gray-400 px-2 py-0.5 rounded border border-gray-700">
              {overall.total_requests ?? 0} requests recorded
            </span>
          </div>
          <p className="text-xs text-gray-500">Automatic per-request instrumentation — latency, cache hits, AI performance</p>
          {health && (
            <p className="text-xs text-gray-500 mt-1" role="status">
              API health: <span className={health.status === 'ok' ? 'text-green-400' : 'text-amber-400'}>{health.status}</span>
              {' · '}checked {new Date(health.time).toLocaleString()}
            </p>
          )}
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-blue-500"
            />
            Auto-refresh (30s)
          </label>
          <select
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            className="bg-gray-800 border border-gray-700 text-gray-300 text-xs rounded-lg px-2 py-1.5"
          >
            <option value={1}>Last 1h</option>
            <option value={6}>Last 6h</option>
            <option value={24}>Last 24h</option>
            <option value={72}>Last 3d</option>
            <option value={168}>Last 7d</option>
          </select>
          <button
            onClick={loadAll}
            disabled={loading}
            className="bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-300 text-xs px-3 py-1.5 rounded-lg border border-gray-700 transition-colors"
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            onClick={handleClear}
            disabled={clearing}
            className="bg-red-900/40 hover:bg-red-900/70 disabled:opacity-40 text-red-400 text-xs px-3 py-1.5 rounded-lg border border-red-800 transition-colors"
          >
            {clearing ? 'Clearing…' : 'Clear metrics'}
          </button>
        </div>
      </div>

      {error && (
        <div className="text-red-400 text-sm bg-red-900/20 border border-red-800 rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiCard
          label="Total Requests"
          value={overall.total_requests?.toLocaleString() ?? '0'}
          sub="since last clear"
        />
        <KpiCard
          label="Avg Latency"
          value={fmtMs(overall.avg_latency_ms)}
          sub="all endpoints"
          color={overall.avg_latency_ms < 500 ? 'text-green-400' : overall.avg_latency_ms < 2000 ? 'text-amber-400' : 'text-red-400'}
        />
        <KpiCard
          label="P95 Latency"
          value={fmtMs(overall.p95_latency_ms)}
          sub="95th percentile"
          color={p95Color(overall.p95_latency_ms)}
        />
        <KpiCard
          label="Cache Hit Rate"
          value={overall.cache_hit_rate != null ? `${overall.cache_hit_rate}%` : '—'}
          sub="faster cached responses; not a freshness measure"
          color={overall.cache_hit_rate > 50 ? 'text-green-400' : 'text-amber-400'}
        />
        <KpiCard
          label="Error Rate"
          value={overall.error_rate != null ? `${overall.error_rate}%` : '—'}
          sub="HTTP 4xx / 5xx"
          color={overall.error_rate > 0 ? 'text-red-400' : 'text-green-400'}
        />
      </div>

      {health?.providers && (
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4" aria-labelledby="provider-status-heading">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <p id="provider-status-heading" className="text-sm font-semibold text-white">Provider configuration</p>
              <p className="text-xs text-gray-500">Configuration indicates availability, not live provider latency or data freshness.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(health.providers).map(([provider, status]) => (
                <span
                  key={provider}
                  className={`text-xs px-2 py-1 rounded border ${
                    status === 'configured'
                      ? 'bg-green-900/30 text-green-400 border-green-800'
                      : 'bg-amber-900/30 text-amber-400 border-amber-800'
                  }`}
                >
                  {provider}: {status.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Live Probe */}
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <p className="text-sm font-semibold text-white">Live Probe</p>
            <p className="text-xs text-gray-500">
              Clears app cache and fires all 5 modules to measure cold-start latency. A cache miss tests speed, not source-data freshness.
            </p>
          </div>
          <div className="flex gap-2 items-center">
            <input
              type="text"
              value={probeTicker}
              onChange={(e) => setProbeTicker(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === 'Enter' && handleProbe()}
              placeholder="Ticker"
              className="bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-gray-100 w-24 focus:outline-none focus:border-emerald-500"
            />
            <button
              onClick={handleProbe}
              disabled={probeLoading}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-sm px-4 py-1.5 rounded-lg font-medium transition-colors flex items-center gap-2"
            >
              {probeLoading && (
                <span className="w-3 h-3 border border-white border-t-transparent rounded-full animate-spin" />
              )}
              {probeLoading ? 'Running…' : 'Run Probe'}
            </button>
          </div>
        </div>

        {probeResult ? (
          <div>
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs text-gray-500">
                {probeResult.ticker} · {new Date(probeResult.timestamp + 'Z').toLocaleTimeString()}
              </p>
              <p className="text-xs font-mono text-gray-300">
                Total: <span className="text-white font-bold">{fmtMs(probeResult.total_ms)}</span>
              </p>
            </div>
            {probeResult.probes.map((p) => (
              <ProbeBar key={p.name} probe={p} maxMs={probeMaxMs} />
            ))}
          </div>
        ) : (
          <div className="text-gray-600 text-sm text-center py-6">
            No probe run yet — enter a ticker and click Run Probe.
          </div>
        )}
      </div>

      {/* Per-endpoint stats table */}
      {endpointList.length > 0 && (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-gray-800">
            <p className="text-sm font-semibold text-white">Per-Endpoint Statistics</p>
            <p className="text-xs text-gray-500 mt-0.5">
              P95 color: <span className="text-green-400">green</span> &lt; 500ms ·{' '}
              <span className="text-amber-400">amber</span> 500ms–2s ·{' '}
              <span className="text-red-400">red</span> &gt; 2s
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">
                Request count, latency percentiles, cache hit rate, errors, and average tool calls by API endpoint
              </caption>
              <thead>
                <tr className="border-b border-gray-800 bg-gray-900">
                  {['Endpoint', 'Reqs', 'P50', 'P95', 'P99', 'Cache Hit', 'Errors', 'Avg Tools'].map((h) => (
                    <th
                      key={h}
                      className={`px-4 py-3 text-xs font-medium text-gray-500 uppercase ${h === 'Endpoint' ? 'text-left' : 'text-right'}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {endpointList.map((ep) => (
                  <EndpointRow key={ep} ep={ep} stats={endpoints[ep]} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Latency over time */}
      {history.length > 0 && (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <p className="text-sm font-semibold text-white">Latency Over Time</p>
              <p className="text-xs text-gray-500">15-minute bucket averages · last {hours}h</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {endpointList.map((ep) => (
                <button
                  key={ep}
                  onClick={() => toggleEndpoint(ep)}
                  className={`text-xs px-2 py-1 rounded-lg border transition-colors ${
                    visibleEndpoints.has(ep)
                      ? 'border-transparent text-white'
                      : 'border-gray-700 text-gray-600'
                  }`}
                  style={visibleEndpoints.has(ep) ? { background: endpointColor(ep) + '33', borderColor: endpointColor(ep) + '66', color: endpointColor(ep) } : {}}
                >
                  {ep}
                </button>
              ))}
            </div>
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
              <XAxis
                dataKey="bucket"
                tick={{ fontSize: 10, fill: '#6b7280' }}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fontSize: 10, fill: '#6b7280' }}
                tickLine={false}
                tickFormatter={(v) => fmtMs(v)}
                width={50}
              />
              <Tooltip
                contentStyle={{ background: '#1f2937', border: '1px solid #374151', borderRadius: 8 }}
                labelStyle={{ color: '#e5e7eb', fontSize: 11 }}
                formatter={(v, name) => [fmtMs(v), name]}
              />
              {[...visibleEndpoints].map((ep) => (
                <Line
                  key={ep}
                  type="monotone"
                  dataKey={ep}
                  stroke={endpointColor(ep)}
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* AI-specific panel */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* AI stats */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
          <p className="text-sm font-semibold text-white mb-1">AI Assistant Performance</p>
          <p className="text-xs text-gray-500 mb-4">Gemini 2.5 Flash · function calling overhead included</p>
          <div className="grid grid-cols-2 gap-3 mb-4">
            {[
              { label: 'Calls Today', value: usage ? `${usage.today_count} / ${usage.limit}` : '—', color: usage?.remaining <= 20 ? 'text-amber-400' : 'text-white' },
              { label: 'Remaining', value: usage ? usage.remaining : '—', color: usage?.remaining <= 20 ? 'text-amber-400' : 'text-green-400' },
              { label: 'Avg AI Latency', value: aiStats ? fmtMs(aiStats.avg_gemini_ms ?? aiStats.avg) : '—', color: 'text-yellow-400' },
              { label: 'Avg Tool Calls', value: aiStats?.avg_tool_calls ?? '—', color: 'text-yellow-400' },
            ].map(({ label, value, color }) => (
              <div key={label} className="bg-gray-800 rounded-xl p-3">
                <p className="text-xs text-gray-500 mb-0.5">{label}</p>
                <p className={`text-lg font-bold ${color}`}>{value}</p>
              </div>
            ))}
          </div>
          {usage && (
            <div>
              <div className="flex justify-between text-xs text-gray-500 mb-1">
                <span>Daily quota</span>
                <span>{usage.today_count} / {usage.limit}</span>
              </div>
              <div className="h-2 bg-gray-700 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${usage.remaining <= 20 ? 'bg-amber-500' : 'bg-yellow-500'}`}
                  style={{ width: `${(usage.today_count / usage.limit) * 100}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* AI latency distribution */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
          <p className="text-sm font-semibold text-white mb-1">AI Latency Distribution</p>
          <p className="text-xs text-gray-500 mb-4">P50 / P95 / P99 / Avg / Min / Max</p>
          {aiBarData.length > 0 ? (
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={aiBarData} margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#9ca3af' }} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 10, fill: '#9ca3af' }}
                  tickLine={false}
                  tickFormatter={(v) => fmtMs(v)}
                  width={45}
                />
                <Tooltip
                  contentStyle={{ background: '#1f2937', border: '1px solid #374151', borderRadius: 8 }}
                  formatter={(v) => [fmtMs(v), 'Latency']}
                />
                <Bar dataKey="ms" fill="#facc15" opacity={0.8} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex items-center justify-center h-36 text-gray-600 text-sm">
              No AI calls recorded yet — use the AI Assistant tab to generate data.
            </div>
          )}
        </div>
      </div>

      {/* Empty state */}
      {!loading && endpointList.length === 0 && (
        <div className="text-center py-16 text-gray-600">
          <p className="text-lg mb-2">No metrics yet</p>
          <p className="text-sm">Use any tab (Screener, Signals, Chart, etc.) to generate requests, then refresh.</p>
          <p className="text-sm mt-1">Or click <span className="text-emerald-400">Run Probe</span> above to benchmark all modules now.</p>
        </div>
      )}
    </div>
  )
}
