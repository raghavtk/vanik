import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Backtest from './Backtest.jsx'
import Prediction from './Prediction.jsx'
import Signals from './Signals.jsx'

export default function ResearchLab() {
  const route = useNavigate()
  const [tool, setTool] = useState('signals')
  const [ticker, setTicker] = useState('')
  const navigate = (next, nextTicker = '') => {
    if (nextTicker) setTicker(nextTicker)
    if (next === 'chart' && nextTicker) {
      route(`/company/${nextTicker}`)
      return
    }
    if (next === 'signals' || next === 'prediction' || next === 'backtest') setTool(next)
  }
  return (
    <div>
      <div className="border-b border-amber-900/50 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
        Predictive Tools: these experimental models analyze possible future outcomes or simulated strategies. They are not recommendations, and weak models deliberately suppress directional conclusions.
      </div>
      <nav className="mx-auto flex max-w-7xl gap-2 px-4 pt-5 md:px-8">
        {[['signals', 'Technical snapshot'], ['backtest', 'Backtest'], ['prediction', 'Prediction experiment']].map(([id, label]) => <button key={id} onClick={() => setTool(id)} className={`rounded-lg px-4 py-2 text-sm ${tool === id ? 'bg-emerald-600 text-white' : 'bg-gray-900 text-gray-300'}`}>{label}</button>)}
      </nav>
      {tool === 'signals' && <Signals defaultTicker={ticker} onNavigate={navigate} />}
      {tool === 'prediction' && <Prediction defaultTicker={ticker} onNavigate={navigate} />}
      {tool === 'backtest' && <Backtest defaultTicker={ticker} onNavigate={navigate} />}
    </div>
  )
}
