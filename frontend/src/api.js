const BASE = 'http://localhost:8000'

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
  const encoded = encodeURIComponent(JSON.stringify(holdings))
  return apiFetch(`${BASE}/portfolio/summary?holdings=${encoded}`)
}

export function fetchEarnings(tickers) {
  return apiFetch(`${BASE}/earnings?tickers=${encodeURIComponent(tickers)}`)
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

export function fetchBacktest(ticker) {
  return apiFetch(`${BASE}/backtest/${encodeURIComponent(ticker)}`)
}
