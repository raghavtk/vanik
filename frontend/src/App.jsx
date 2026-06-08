import { useState } from 'react'
import Chat from './components/Chat.jsx'
import Screener from './components/Screener.jsx'
import Portfolio from './components/Portfolio.jsx'
import Signals from './components/Signals.jsx'
import Chart from './components/Chart.jsx'
import EarningsCalendar from './components/EarningsCalendar.jsx'
import Prediction from './components/Prediction.jsx'
import Backtest from './components/Backtest.jsx'

const TABS = [
  { id: 'chat', label: 'AI Assistant' },
  { id: 'screener', label: 'Screener' },
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'signals', label: 'Signals' },
  { id: 'chart', label: 'Chart' },
  { id: 'earnings', label: 'Earnings' },
  { id: 'prediction', label: 'Predict' },
  { id: 'backtest', label: 'Backtest' },
]

export default function App() {
  const [activeTab, setActiveTab] = useState('chat')
  const [signalsTicker, setSignalsTicker] = useState('')

  function handleTickerClick(ticker) {
    setSignalsTicker(ticker)
    setActiveTab('signals')
  }

  return (
    <div className="min-h-screen flex flex-col bg-gray-950">
      {/* Header */}
      <header className="bg-gray-900 border-b border-gray-800 px-4 py-3 flex items-center gap-3">
        <div className="text-blue-400 text-xl font-bold">📈</div>
        <span className="text-white font-semibold text-lg tracking-tight">Stock Trading Helper</span>
        <span className="text-xs text-gray-500 ml-1">Not financial advice.</span>
      </header>

      {/* Tab bar */}
      <nav className="bg-gray-900 border-b border-gray-800 flex overflow-x-auto">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-5 py-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 ${
              activeTab === tab.id
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-gray-400 hover:text-gray-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Tab content */}
      <main className="flex-1 overflow-auto">
        {activeTab === 'chat' && <Chat onTickerClick={handleTickerClick} />}
        {activeTab === 'screener' && <Screener />}
        {activeTab === 'portfolio' && <Portfolio />}
        {activeTab === 'signals' && <Signals defaultTicker={signalsTicker} />}
        {activeTab === 'chart' && <Chart />}
        {activeTab === 'earnings' && <EarningsCalendar />}
        {activeTab === 'prediction' && <Prediction />}
        {activeTab === 'backtest' && <Backtest />}
      </main>
    </div>
  )
}
