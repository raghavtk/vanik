import { useEffect, useMemo, useRef, useState } from 'react'
import { CandlestickSeries, createChart, HistogramSeries, LineSeries } from 'lightweight-charts'
import { fetchHistory } from '../api.js'

const INDICATORS = [
  { key: 'sma20', label: 'SMA 20', kind: 'sma', length: 20, color: '#60a5fa' },
  { key: 'sma50', label: 'SMA 50', kind: 'sma', length: 50, color: '#a78bfa' },
  { key: 'ema20', label: 'EMA 20', kind: 'ema', length: 20, color: '#fbbf24' },
  { key: 'bollinger', label: 'Bollinger Bands', kind: 'bollinger', length: 20, color: '#34d399' },
  { key: 'rsi', label: 'RSI 14', kind: 'rsi', length: 14, color: '#f472b6' },
  { key: 'macd', label: 'MACD', kind: 'macd', color: '#22d3ee' },
]

function sma(values, length) {
  return values.map((_, index) => {
    if (index + 1 < length) return null
    const window = values.slice(index + 1 - length, index + 1)
    return window.reduce((sum, value) => sum + value, 0) / length
  })
}

function ema(values, length) {
  const multiplier = 2 / (length + 1)
  let previous = values[0]
  return values.map((value, index) => {
    previous = index === 0 ? value : value * multiplier + previous * (1 - multiplier)
    return previous
  })
}

function rsi(values, length = 14) {
  const output = Array(values.length).fill(null)
  for (let index = length; index < values.length; index += 1) {
    const changes = values.slice(index - length, index + 1).slice(1).map((value, offset) => value - values[index - length + offset])
    const gains = changes.reduce((sum, change) => sum + Math.max(change, 0), 0) / length
    const losses = changes.reduce((sum, change) => sum + Math.max(-change, 0), 0) / length
    output[index] = losses === 0 ? 100 : 100 - (100 / (1 + gains / losses))
  }
  return output
}

function asSeries(rows, values) {
  return rows.flatMap((row, index) => Number.isFinite(values[index]) ? [{ time: row.date, value: values[index] }] : [])
}

export default function FinancialChart({ ticker, initialPeriod = '1y' }) {
  const containerRef = useRef(null)
  const [period, setPeriod] = useState(initialPeriod)
  const [rows, setRows] = useState([])
  const [enabled, setEnabled] = useState(new Set(['sma20']))
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!ticker) return
    setLoading(true)
    setError('')
    fetchHistory(ticker, period).then(setRows).catch((err) => setError(err.message)).finally(() => setLoading(false))
  }, [ticker, period])

  const close = useMemo(() => rows.map((row) => row.close), [rows])

  useEffect(() => {
    if (!containerRef.current || !rows.length) return undefined
    const chart = createChart(containerRef.current, {
      autoSize: true,
      height: enabled.has('rsi') || enabled.has('macd') ? 560 : 430,
      layout: { background: { color: '#111827' }, textColor: '#9ca3af', panes: { enableResize: true } },
      grid: { vertLines: { color: '#1f2937' }, horzLines: { color: '#1f2937' } },
      crosshair: { vertLine: { labelBackgroundColor: '#2563eb' }, horzLine: { labelBackgroundColor: '#2563eb' } },
      timeScale: { borderColor: '#374151', timeVisible: true },
      rightPriceScale: { borderColor: '#374151' },
    })
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: '#22c55e', downColor: '#ef4444', wickUpColor: '#22c55e', wickDownColor: '#ef4444', borderVisible: false,
    })
    candles.setData(rows.map((row) => ({ time: row.date, open: row.open, high: row.high, low: row.low, close: row.close })))
    const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'volume' })
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    volume.setData(rows.map((row) => ({ time: row.date, value: row.volume, color: row.close >= row.open ? '#22c55e55' : '#ef444455' })))

    INDICATORS.filter((indicator) => enabled.has(indicator.key)).forEach((indicator) => {
      if (indicator.kind === 'sma' || indicator.kind === 'ema') {
        const values = indicator.kind === 'sma' ? sma(close, indicator.length) : ema(close, indicator.length)
        const series = chart.addSeries(LineSeries, { color: indicator.color, lineWidth: 2, title: indicator.label })
        series.setData(asSeries(rows, values))
      }
      if (indicator.kind === 'bollinger') {
        const middle = sma(close, indicator.length)
        const deviation = close.map((_, index) => {
          if (index + 1 < indicator.length) return null
          const window = close.slice(index + 1 - indicator.length, index + 1)
          const mean = middle[index]
          return Math.sqrt(window.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / indicator.length)
        })
        ;[-2, 0, 2].forEach((factor, lineIndex) => {
          const series = chart.addSeries(LineSeries, { color: lineIndex === 1 ? '#34d399' : '#34d39988', lineWidth: 1, title: lineIndex === 1 ? 'BB 20' : '' })
          series.setData(asSeries(rows, middle.map((value, index) => value == null ? null : value + factor * deviation[index])))
        })
      }
    })

    let paneIndex = 1
    if (enabled.has('rsi')) {
      chart.addPane()
      const rsiSeries = chart.addSeries(LineSeries, { color: '#f472b6', title: 'RSI 14', priceFormat: { precision: 1, minMove: 0.1 } }, paneIndex)
      rsiSeries.setData(asSeries(rows, rsi(close)))
      paneIndex += 1
    }
    if (enabled.has('macd')) {
      chart.addPane()
      const macdValues = ema(close, 12).map((value, index) => value - ema(close, 26)[index])
      const signalValues = ema(macdValues, 9)
      const macdSeries = chart.addSeries(LineSeries, { color: '#22d3ee', title: 'MACD' }, paneIndex)
      const signalSeries = chart.addSeries(LineSeries, { color: '#f59e0b', title: 'Signal' }, paneIndex)
      macdSeries.setData(asSeries(rows, macdValues))
      signalSeries.setData(asSeries(rows, signalValues))
    }
    chart.timeScale().fitContent()
    return () => chart.remove()
  }, [rows, close, enabled])

  function toggle(key) {
    setEnabled((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <section className="rounded-xl border border-gray-800 bg-gray-900 p-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-white">{ticker} price chart</h3>
          <p className="text-xs text-gray-400">Candlesticks show open, high, low, and close. Indicators describe history; they do not predict returns.</p>
        </div>
        <div className="flex gap-1">
          {['1mo', '3mo', '6mo', '1y', '2y'].map((value) => (
            <button key={value} onClick={() => setPeriod(value)} className={`rounded px-2 py-1 text-xs ${period === value ? 'bg-emerald-600 text-white' : 'bg-gray-800 text-gray-300'}`}>{value.toUpperCase()}</button>
          ))}
        </div>
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        {INDICATORS.map((indicator) => (
          <button key={indicator.key} title={indicator.label} onClick={() => toggle(indicator.key)} className={`rounded-full border px-3 py-1 text-xs ${enabled.has(indicator.key) ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300' : 'border-gray-700 text-gray-400'}`}>
            {indicator.label}
          </button>
        ))}
      </div>
      {loading && <p className="py-20 text-center text-sm text-gray-400">Loading market history…</p>}
      {error && <p role="alert" className="rounded bg-red-950 p-3 text-sm text-red-300">{error}</p>}
      {!loading && !error && <div ref={containerRef} className="w-full" aria-label={`${ticker} candlestick chart`} />}
      {rows[0]?.source && <p className="mt-2 text-xs text-gray-500">Source: {rows[0].source} (unofficial) · latest bar {rows.at(-1)?.date}</p>}
    </section>
  )
}
