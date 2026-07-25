import { useState, useEffect, useCallback } from 'react'
import { fetchSignals } from '../api.js'

const LAST_TICKER_KEY = 'vanik_signals_ticker'

function loadLastTicker() {
  try {
    return localStorage.getItem(LAST_TICKER_KEY) || ''
  } catch {
    return ''
  }
}

function RSIMeter({ value }) {
  const pct = Math.min(Math.max(value, 0), 100)

  return (
    <div
      className="relative h-5 w-full rounded-full overflow-hidden flex"
      role="meter"
      aria-label="Relative Strength Index"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={pct}
      aria-valuetext={`${value.toFixed(1)} out of 100`}
    >
      {/* zones */}
      <div className="h-full bg-green-700" style={{ width: '35%' }} />
      <div className="h-full bg-gray-600" style={{ width: '35%' }} />
      <div className="h-full bg-red-700" style={{ width: '30%' }} />
      {/* marker */}
      <div
        className="absolute top-0 bottom-0 w-1 bg-white rounded shadow"
        style={{ left: `calc(${pct}% - 2px)` }}
      />
    </div>
  )
}

export default function Signals({ defaultTicker, onNavigate }) {
  const [ticker, setTicker] = useState(() => defaultTicker || loadLastTicker())
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const analyzeTicker = useCallback(async (requestedTicker) => {
    const normalizedTicker = requestedTicker.trim().toUpperCase()
    if (!normalizedTicker) return
    setLoading(true)
    setError('')
    setResult(null)
    try {
      localStorage.setItem(LAST_TICKER_KEY, normalizedTicker)
    } catch {
      // Analysis still works when storage is unavailable.
    }
    try {
      const data = await fetchSignals(normalizedTicker)
      setResult(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (defaultTicker) {
      const normalizedTicker = defaultTicker.trim().toUpperCase()
      setTicker(normalizedTicker)
      analyzeTicker(normalizedTicker)
    }
  }, [defaultTicker, analyzeTicker])

  function analyze() {
    analyzeTicker(ticker)
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-1">Technical snapshot</h2>
      <p className="mb-4 text-sm text-gray-400">See what each indicator contributes. This describes price history; it does not tell you to buy or sell.</p>

      <div className="flex gap-3 mb-6">
        <input
          type="text"
          aria-label="Stock ticker"
          value={ticker}
          onChange={(e) => setTicker(e.target.value.toUpperCase())}
          onKeyDown={(e) => e.key === 'Enter' && analyze()}
          placeholder="Ticker (e.g. NVDA)"
          className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500"
        />
        <button
          type="button"
          onClick={analyze}
          disabled={loading || !ticker.trim()}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
        >
          {loading ? 'Analyzing…' : 'Analyze'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4" role="alert">{error}</div>}

      {loading && <span className="sr-only" role="status">Analyzing technical signals</span>}

      {result && (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-6">
          <div className="rounded-xl border border-gray-700 bg-gray-800 p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Combined context</p>
            <p className="mt-1 text-2xl font-semibold capitalize text-white">{result.assessment || 'mixed'} technical picture</p>
            <p className="text-gray-400 text-sm">
              Rule score: <span className="text-white font-bold">{result.score}</span> on a −{result.score_max ?? 5} to +{result.score_max ?? 5} scale
            </p>
            <p className="text-xs text-gray-500 text-center">
              As of {result.as_of || 'unknown'} · Source: {result.source || 'unknown'}
            </p>
          </div>

          {result.breakdown?.length > 0 && <div className="space-y-2">
            <h3 className="text-sm font-semibold text-gray-300">Why the score looks this way</h3>
            {result.breakdown.map((item) => <div key={item.indicator} className="flex gap-3 rounded-lg bg-gray-800 p-3">
              <span className={`grid h-8 w-10 shrink-0 place-items-center rounded font-mono text-sm ${item.contribution > 0 ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-300'}`}>{item.contribution > 0 ? '+' : ''}{item.contribution}</span>
              <div><p className="text-sm font-medium text-gray-200">{item.indicator}</p><p className="text-xs leading-5 text-gray-500">{item.explanation}</p></div>
            </div>)}
          </div>}

          {/* RSI */}
          <div>
            <div className="flex justify-between mb-2">
              <span className="text-sm font-medium text-gray-300">RSI (14)</span>
              <span className={`text-sm font-bold ${
                result.rsi < 35 ? 'text-green-400' : result.rsi > 70 ? 'text-red-400' : 'text-gray-300'
              }`}>
                {result.rsi.toFixed(1)}
                {result.rsi < 35 && <span className="ml-1 text-xs font-normal text-green-500">Oversold</span>}
                {result.rsi > 70 && <span className="ml-1 text-xs font-normal text-red-500">Overbought</span>}
              </span>
            </div>
            <RSIMeter value={result.rsi} />
            <div className="flex justify-between text-xs text-gray-600 mt-1">
              <span>0</span>
              <span>35</span>
              <span className="ml-4">70</span>
              <span>100</span>
            </div>
          </div>

          {/* MACD */}
          <div className="bg-gray-800 rounded-xl p-4">
            <div className="flex justify-between items-center mb-1">
              <span className="text-sm font-medium text-gray-300">MACD (12, 26, 9)</span>
              <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                result.macd > result.macd_signal ? 'bg-green-900 text-green-400' : 'bg-red-900 text-red-400'
              }`}>
                {result.macd > result.macd_signal ? 'Bullish' : 'Bearish'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <p className="text-gray-500 text-xs">MACD Line</p>
                <p className="text-gray-100 font-mono">{result.macd.toFixed(4)}</p>
              </div>
              <div>
                <p className="text-gray-500 text-xs">Signal Line</p>
                <p className="text-gray-100 font-mono">{result.macd_signal.toFixed(4)}</p>
              </div>
            </div>
          </div>

          {/* SMAs */}
          <div className="bg-gray-800 rounded-xl p-4">
            <div className="flex justify-between items-center mb-1">
              <span className="text-sm font-medium text-gray-300">Moving Averages</span>
              <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                result.sma_position === 'above' ? 'bg-green-900 text-green-400' : 'bg-gray-700 text-gray-300'
              }`}>
                SMA 50 {result.sma_position || (result.sma50 > result.sma200 ? 'above' : 'below')} SMA 200
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <p className="text-gray-500 text-xs">SMA 50</p>
                <p className="text-gray-100 font-mono">${result.sma50.toFixed(2)}</p>
              </div>
              <div>
                <p className="text-gray-500 text-xs">SMA 200</p>
                <p className="text-gray-100 font-mono">${result.sma200.toFixed(2)}</p>
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-gray-700 text-sm">
              <p className="text-gray-500 text-xs">Latest crossover</p>
              <p className="text-gray-200">
                {result.latest_cross
                  ? `${result.latest_cross === 'golden' ? 'Golden cross' : result.latest_cross === 'death' ? 'Death cross' : result.latest_cross}${result.latest_cross_date ? ` · ${result.latest_cross_date}` : ''}`
                  : 'No crossover in the available data'}
              </p>
            </div>
          </div>

          {onNavigate && (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('chart', result.ticker || ticker)}
                aria-label={`View chart for ${result.ticker || ticker}`}
                className="bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-xl px-4 py-2.5 text-sm font-medium text-gray-200 transition-colors"
              >
                Company chart
              </button>
              <button
                type="button"
                onClick={() => onNavigate('backtest', result.ticker || ticker)}
                aria-label={`Backtest ${result.ticker || ticker}`}
                className="bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-xl px-4 py-2.5 text-sm font-medium text-gray-200 transition-colors"
              >
                Backtest
              </button>
            </div>
          )}

          <p className="text-xs text-gray-600 text-center">
            Not financial advice. Do your own research.
          </p>
        </div>
      )}
    </div>
  )
}
