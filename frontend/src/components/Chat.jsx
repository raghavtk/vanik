import { useState, useEffect, useRef } from 'react'
import { chatWithAgent, fetchAgentUsage } from '../api.js'

const STARTER_CHIPS = [
  "What are the signals for NVDA?",
  "Screen AAPL, MSFT, GOOGL, META for value stocks (PE < 25)",
  "Check my recent brokerage emails",
  "Add TSLA earnings to my calendar",
]

const TICKER_RE = /\b([A-Z]{1,5})\b/g

function TypingIndicator() {
  return (
    <div className="flex gap-1 items-center px-4 py-3">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="w-2 h-2 rounded-full bg-gray-400 animate-bounce"
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </div>
  )
}

function MessageBubble({ msg, onTickerClick }) {
  const isUser = msg.role === 'user'

  function renderText(text) {
    const tickers = []
    let match
    while ((match = TICKER_RE.exec(text)) !== null) {
      tickers.push(match[1])
    }
    TICKER_RE.lastIndex = 0

    if (!tickers.length || isUser) return <span>{text}</span>

    const parts = text.split(TICKER_RE)
    return (
      <>
        {parts.map((part, i) => {
          if (/^[A-Z]{1,5}$/.test(part) && tickers.includes(part)) {
            return (
              <button
                key={i}
                onClick={() => onTickerClick(part)}
                className="inline-block bg-blue-900 text-blue-300 text-xs font-mono px-1.5 py-0.5 rounded mx-0.5 hover:bg-blue-700 transition-colors"
              >
                {part}
              </button>
            )
          }
          return <span key={i}>{part}</span>
        })}
      </>
    )
  }

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} mb-3`}>
      <div
        className={`max-w-[80%] px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
          isUser
            ? 'bg-blue-600 text-white rounded-br-sm'
            : 'bg-gray-800 text-gray-100 rounded-bl-sm'
        }`}
      >
        {renderText(msg.text)}
        <div className={`text-xs mt-1 ${isUser ? 'text-blue-200' : 'text-gray-500'}`}>
          {msg.timestamp}
        </div>
      </div>
    </div>
  )
}

export default function Chat({ onTickerClick }) {
  const [messages, setMessages] = useState([])
  const [history, setHistory] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [usage, setUsage] = useState(null)
  const bottomRef = useRef(null)

  useEffect(() => {
    fetchAgentUsage().then(setUsage).catch(() => {})
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  function timestamp() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }

  async function submit(text) {
    const msg = text || input
    if (!msg.trim() || loading) return

    setInput('')
    const userMsg = { role: 'user', text: msg, timestamp: timestamp() }
    setMessages((prev) => [...prev, userMsg])
    setLoading(true)

    try {
      const data = await chatWithAgent(msg, history)
      const assistantMsg = { role: 'assistant', text: data.reply, timestamp: timestamp() }
      setMessages((prev) => [...prev, assistantMsg])
      setHistory(data.history || [])
      fetchAgentUsage().then(setUsage).catch(() => {})
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: `Error: ${err.message}`, timestamp: timestamp() },
      ])
    } finally {
      setLoading(false)
    }
  }

  const usageColor =
    usage && usage.remaining <= 20 ? 'text-amber-400' : 'text-gray-500'

  return (
    <div className="flex flex-col h-[calc(100vh-112px)]">
      {/* Header bar */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-gray-800 bg-gray-900">
        <span className="text-white font-semibold">AI Assistant</span>
        {usage && (
          <span className={`text-xs ${usageColor}`}>
            AI calls today: {usage.today_count} / {usage.limit}
          </span>
        )}
      </div>

      {/* Message area */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/* Starter chips */}
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-6">
            <div className="text-center">
              <p className="text-2xl font-bold text-white mb-1">Stock Trading Helper</p>
              <p className="text-gray-400 text-sm">Ask me about stocks, signals, your portfolio, and more.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-xl">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip}
                  onClick={() => submit(chip)}
                  className="text-left px-4 py-3 bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-xl text-sm text-gray-200 transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => (
          <MessageBubble key={i} msg={msg} onTickerClick={onTickerClick} />
        ))}

        {loading && (
          <div className="flex justify-start mb-3">
            <div className="bg-gray-800 rounded-2xl rounded-bl-sm">
              <TypingIndicator />
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input bar */}
      <div className="border-t border-gray-800 px-4 py-3 bg-gray-900">
        <form
          onSubmit={(e) => { e.preventDefault(); submit() }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about a stock, your portfolio, signals…"
            disabled={loading}
            className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
          >
            Send
          </button>
        </form>
      </div>
    </div>
  )
}
