import { useState } from 'react'
import Chart from './Chart.jsx'
import EarningsCalendar from './EarningsCalendar.jsx'

export default function DeterministicTools() {
  const [tool, setTool] = useState('price')
  const [ticker, setTicker] = useState('')

  function navigate(next, nextTicker = '') {
    if (nextTicker) setTicker(nextTicker)
    if (next === 'chart') setTool('price')
    if (next === 'earnings') setTool('earnings')
  }

  return (
    <div>
      <header className="border-b border-gray-800 bg-gray-900/60 px-4 py-5">
        <div className="mx-auto max-w-7xl md:px-4">
          <p className="text-sm font-medium text-emerald-400">Tools</p>
          <h1 className="mt-1 text-2xl font-semibold text-white">Deterministic research tools</h1>
          <p className="mt-1 text-sm text-gray-400">Direct calculations and reported events, without predictive modeling.</p>
          <nav className="mt-4 flex gap-2" aria-label="Deterministic tools">
            <button onClick={() => setTool('price')} className={`rounded-lg px-4 py-2 text-sm ${tool === 'price' ? 'bg-emerald-600 text-white' : 'bg-gray-800 text-gray-300'}`}>Price chart</button>
            <button onClick={() => setTool('earnings')} className={`rounded-lg px-4 py-2 text-sm ${tool === 'earnings' ? 'bg-emerald-600 text-white' : 'bg-gray-800 text-gray-300'}`}>Earnings calendar</button>
          </nav>
        </div>
      </header>
      {tool === 'price' && <Chart defaultTicker={ticker} onNavigate={navigate} />}
      {tool === 'earnings' && <EarningsCalendar onNavigate={navigate} />}
    </div>
  )
}
