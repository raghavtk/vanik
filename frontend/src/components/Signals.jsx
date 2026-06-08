import { useState, useEffect } from 'react'
import { fetchSignals } from '../api.js'

function RSIMeter({ value }) {
  const pct = Math.min(Math.max(value, 0), 100)

  return (
    <div className="relative h-5 w-full rounded-full overflow-hidden flex">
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

function SignalBadge({ signal }) {
  const styles = {
    BUY: 'bg-green-500 text-white',
    SELL: 'bg-red-500 text-white',
    HOLD: 'bg-amber-500 text-white',
  }
  return (
    <span className={`text-4xl font-black px-6 py-3 rounded-2xl ${styles[signal] || 'bg-gray-600 text-white'}`}>
      {signal}
    </span>
  )
}

export default function Signals({ defaultTicker }) {
  const [ticker, setTicker] = useState(defaultTicker || '')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (defaultTicker) {
      setTicker(defaultTicker)
    }
  }, [defaultTicker])

  async function analyze() {
    if (!ticker.trim()) return
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const data = await fetchSignals(ticker.trim().toUpperCase())
      setResult(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <h2 className="text-xl font-bold text-white mb-4">Technical Signals</h2>

      <div className="flex gap-3 mb-6">
        <input
          type="text"
          value={ticker}
          onChange={(e) => setTicker(e.target.value.toUpperCase())}
          onKeyDown={(e) => e.key === 'Enter' && analyze()}
          placeholder="Ticker (e.g. NVDA)"
          className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500"
        />
        <button
          onClick={analyze}
          disabled={loading || !ticker.trim()}
          className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-5 py-2.5 rounded-xl text-sm font-medium transition-colors"
        >
          {loading ? 'Analyzing…' : 'Analyze'}
        </button>
      </div>

      {error && <div className="text-red-400 text-sm mb-4">{error}</div>}

      {result && (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-6">
          {/* Signal */}
          <div className="flex flex-col items-center gap-2">
            <SignalBadge signal={result.signal} />
            <p className="text-gray-400 text-sm">
              Signal score: <span className="text-white font-bold">{result.score}</span> / 6
            </p>
          </div>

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
                result.golden_cross ? 'bg-green-900 text-green-400' : 'bg-red-900 text-red-400'
              }`}>
                {result.golden_cross ? 'Golden Cross ✓' : 'Death Cross ✗'}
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
          </div>

          <p className="text-xs text-gray-600 text-center">
            Not financial advice. Do your own research.
          </p>
        </div>
      )}
    </div>
  )
}
