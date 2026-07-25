const BASE = import.meta.env.VITE_API_BASE || 'http://localhost:8000'

async function apiFetch(url, options = {}) {
  const res = await fetch(url, options)
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw new Error(err.detail || `HTTP ${res.status}`)
  }
  return res.json()
}

export function fetchQuote(ticker) {
  return apiFetch(`${BASE}/quote/${encodeURIComponent(ticker)}`)
}

export function fetchHistory(ticker, period = '3mo') {
  return apiFetch(`${BASE}/history/${encodeURIComponent(ticker)}?period=${period}`)
}

export function fetchSignals(ticker) {
  return apiFetch(`${BASE}/signals/${encodeURIComponent(ticker)}`)
}

export function screenStocks(tickers, minPE, maxPE, minVolume) {
  const params = new URLSearchParams({ tickers })
  if (minPE !== undefined && minPE !== '') params.set('min_pe', minPE)
  if (maxPE !== undefined && maxPE !== '') params.set('max_pe', maxPE)
  if (minVolume !== undefined && minVolume !== '') params.set('min_volume', minVolume)
  return apiFetch(`${BASE}/screen?${params}`)
}

export function fetchPortfolioSummary(holdings) {
  return apiFetch(`${BASE}/portfolio/summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ holdings }),
  })
}

export function fetchPortfolioWorkspace() {
  return apiFetch(`${BASE}/portfolio/workspace`)
}

export function fetchSavedHoldings() {
  return apiFetch(`${BASE}/portfolio/holdings`)
}

export function saveHoldings(holdings) {
  return apiFetch(`${BASE}/portfolio/holdings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ holdings }),
  })
}

export function searchCompanies(query = '', limit = 50) {
  return apiFetch(`${BASE}/research/companies?q=${encodeURIComponent(query)}&limit=${limit}`)
}

export function syncUniverse() {
  return apiFetch(`${BASE}/research/sync-universe`, { method: 'POST' })
}

export function fetchMetricCatalog() {
  return apiFetch(`${BASE}/research/metrics`)
}

export function runResearchScreen(rules, options = {}) {
  return apiFetch(`${BASE}/research/screen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules, limit: 100, ...options }),
  })
}

export function fetchSavedScreens() {
  return apiFetch(`${BASE}/research/screens`)
}

export function saveResearchScreen(name, rules) {
  return apiFetch(`${BASE}/research/screens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, rules }),
  })
}

export function fetchCompany(ticker) {
  return apiFetch(`${BASE}/research/company/${encodeURIComponent(ticker)}`)
}

export function refreshCompany(ticker, includeSec = true) {
  return apiFetch(`${BASE}/research/company/${encodeURIComponent(ticker)}/refresh?include_sec=${includeSec}`, { method: 'POST' })
}

export function addToWatchlist(ticker) {
  return apiFetch(`${BASE}/research/watchlist/${encodeURIComponent(ticker)}`, { method: 'POST' })
}

export function addResearchNote(ticker, note) {
  return apiFetch(`${BASE}/research/company/${encodeURIComponent(ticker)}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note }),
  })
}

export function fetchEarnings(tickers) {
  return apiFetch(`${BASE}/earnings?tickers=${encodeURIComponent(tickers)}`)
}

export function addEarningsToCalendar(ticker, earningsDate, note = '') {
  return apiFetch(`${BASE}/calendar/earnings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticker, earnings_date: earningsDate, note }),
  })
}

export function chatWithAgent(message, history) {
  return apiFetch(`${BASE}/agent/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history }),
  })
}

export function fetchAgentUsage() {
  return apiFetch(`${BASE}/agent/usage`)
}

export function fetchPrediction(ticker, horizon = 30) {
  return apiFetch(`${BASE}/predict/${encodeURIComponent(ticker)}?horizon=${horizon}`)
}

export function fetchBacktest(ticker, period = '1y', transactionCostBps = 0, slippageBps = 0) {
  const params = new URLSearchParams({
    period,
    transaction_cost_bps: transactionCostBps,
    slippage_bps: slippageBps,
  })
  return apiFetch(`${BASE}/backtest/${encodeURIComponent(ticker)}?${params}`)
}

export function fetchMetricsSummary() {
  return apiFetch(`${BASE}/metrics/summary`)
}

export function fetchMetricsHistory(hours = 24) {
  return apiFetch(`${BASE}/metrics/history?hours=${hours}`)
}

export function runProbe(ticker = 'AAPL') {
  return apiFetch(`${BASE}/metrics/probe?ticker=${encodeURIComponent(ticker)}`)
}

export function clearMetrics() {
  return apiFetch(`${BASE}/metrics`, { method: 'DELETE' })
}

export function fetchHealth() {
  return apiFetch(`${BASE}/health`)
}
