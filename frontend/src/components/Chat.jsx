import { useState, useEffect, useRef } from 'react'
import { chatWithAgent, fetchAgentUsage } from '../api.js'

const STARTER_CHIPS = [
  "What are the signals for NVDA?",
  "Screen AAPL, MSFT, GOOGL, META for value stocks (PE < 25)",
  "Check my recent brokerage emails",
  "Add TSLA earnings to my calendar",
]

const MESSAGES_KEY = 'vanik_chat_messages'
const HISTORY_KEY = 'vanik_chat_history'
const HISTORY_LIMIT = 40
const TICKER_RE = /\$([A-Z][A-Z0-9.-]{0,9})\b/g

function loadStoredArray(key, validator) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || '[]')
    return Array.isArray(value) && value.every(validator) ? value : []
  } catch {
    return []
  }
}

function loadMessages() {
  return loadStoredArray(
    MESSAGES_KEY,
    (message) =>
      message &&
      (message.role === 'user' || message.role === 'assistant') &&
      typeof message.text === 'string' &&
      typeof message.timestamp === 'string',
  )
}

function loadHistory() {
  return loadStoredArray(
    HISTORY_KEY,
    (entry) => entry && typeof entry === 'object' && !Array.isArray(entry),
  ).slice(-HISTORY_LIMIT)
}

function TypingIndicator() {
  return (
    <div
      className="flex gap-1 items-center px-4 py-3"
      role="status"
      aria-live="polite"
      aria-label="AI assistant is responding"
    >
      <span className="sr-only">AI assistant is responding</span>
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

function MessageBubble({ msg, onTickerClick, onSuggestion }) {
  const isUser = msg.role === 'user'

  function renderText(text) {
    if (isUser) return <span>{text}</span>

    const parts = []
    let lastIndex = 0
    let match
    while ((match = TICKER_RE.exec(text)) !== null) {
      parts.push(text.slice(lastIndex, match.index))
      const ticker = match[1]
      parts.push(
        onTickerClick ? (
          <button
            key={`${match.index}-${ticker}`}
            type="button"
            onClick={() => onTickerClick(ticker)}
            aria-label={`View signals for ${ticker}`}
            className="inline-block bg-emerald-900 text-emerald-300 text-xs font-mono px-1.5 py-0.5 rounded mx-0.5 hover:bg-emerald-700 transition-colors"
          >
            ${ticker}
          </button>
        ) : (
          `$${ticker}`
        ),
      )
      lastIndex = TICKER_RE.lastIndex
    }
    TICKER_RE.lastIndex = 0
    if (!parts.length) return <span>{text}</span>
    parts.push(text.slice(lastIndex))
    return <>{parts}</>
  }

  return (
    <div className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} mb-3`}>
      <div
        className={`max-w-[80%] px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
          isUser
            ? 'bg-emerald-600 text-white rounded-br-sm'
            : 'bg-gray-800 text-gray-100 rounded-bl-sm'
        }`}
      >
        {renderText(msg.text)}
        <div className={`text-xs mt-1 ${isUser ? 'text-emerald-200' : 'text-gray-500'}`}>
          {msg.timestamp}
        </div>
        {!isUser && msg.toolTrace?.length > 0 && (
          <details className="mt-2 border-t border-gray-700 pt-2">
            <summary className="cursor-pointer text-xs text-emerald-300">
              Grounded with {msg.toolTrace.length} tool{msg.toolTrace.length === 1 ? '' : 's'}
            </summary>
            <ul className="mt-2 space-y-1 text-xs text-gray-400">
              {msg.toolTrace.map((tool, index) => (
                <li key={`${tool.name}-${index}`} className="flex flex-wrap gap-x-2">
                  <span className={tool.status === 'error' ? 'text-red-400' : 'text-gray-200'}>
                    {tool.name.replaceAll('_', ' ')}
                  </span>
                  <span>{tool.source}</span>
                  {(tool.as_of || tool.fetched_at) && <span>as of {tool.as_of || tool.fetched_at}</span>}
                  <span>{tool.duration_ms}ms</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {!isUser && msg.usage?.total_tokens > 0 && (
          <p className="mt-1 text-[10px] text-gray-600">{msg.usage.total_tokens.toLocaleString()} tokens</p>
        )}
      </div>
      {!isUser && msg.suggestions?.length > 0 && (
        <div className="max-w-[80%] mt-2 flex flex-wrap gap-2">
          {msg.suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onSuggestion(suggestion)}
              className="text-left text-xs px-2.5 py-1.5 rounded-lg border border-gray-700 bg-gray-900 text-gray-300 hover:border-emerald-700 hover:text-emerald-300"
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Chat({ onTickerClick, initialPrompt = '', onPromptConsumed }) {
  const [messages, setMessages] = useState(loadMessages)
  const [history, setHistory] = useState(loadHistory)
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [usage, setUsage] = useState(null)
  const bottomRef = useRef(null)

  useEffect(() => {
    fetchAgentUsage().then(setUsage).catch(() => {})
  }, [])

  useEffect(() => {
    if (!initialPrompt) return
    setInput(initialPrompt)
    onPromptConsumed?.()
  }, [initialPrompt, onPromptConsumed])

  useEffect(() => {
    try {
      sessionStorage.setItem(MESSAGES_KEY, JSON.stringify(messages))
    } catch {
      // Keep chat usable when storage is unavailable or full.
    }
  }, [messages])

  useEffect(() => {
    try {
      sessionStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-HISTORY_LIMIT)))
    } catch {
      // Keep chat usable when storage is unavailable or full.
    }
  }, [history])

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' })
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
      const data = await chatWithAgent(msg, history.slice(-HISTORY_LIMIT))
      const assistantMsg = {
        role: 'assistant',
        text: data.reply,
        timestamp: timestamp(),
        toolTrace: Array.isArray(data.tool_trace) ? data.tool_trace : [],
        suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
        usage: data.usage || null,
      }
      setMessages((prev) => [...prev, assistantMsg])
      setHistory(Array.isArray(data.history) ? data.history.slice(-HISTORY_LIMIT) : [])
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

  function clearConversation() {
    setMessages([])
    setHistory([])
    setInput('')
    try {
      sessionStorage.removeItem(MESSAGES_KEY)
      sessionStorage.removeItem(HISTORY_KEY)
    } catch {
      // State is still cleared when storage is unavailable.
    }
  }

  const usageColor =
    usage && usage.remaining <= 20 ? 'text-amber-400' : 'text-gray-500'

  return (
    <div className="flex flex-col h-[calc(100vh-112px)]">
      {/* Header bar */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-gray-800 bg-gray-900">
        <span className="text-white font-semibold">AI Assistant</span>
        <div className="flex items-center gap-3">
          {usage && (
            <span className={`text-xs ${usageColor}`}>
              AI calls today: {usage.today_count} / {usage.limit}
            </span>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={clearConversation}
              disabled={loading}
              aria-label="Clear conversation"
              className="text-xs text-gray-400 hover:text-white disabled:opacity-40 transition-colors"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Message area */}
      <div
        className="flex-1 overflow-y-auto px-4 py-4"
        role="log"
        aria-live="polite"
        aria-busy={loading}
        aria-label="Conversation"
      >
        {/* Starter chips */}
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-6">
            <div className="text-center">
              <p className="text-2xl font-bold text-white mb-1">Vanik</p>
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
          <MessageBubble key={i} msg={msg} onTickerClick={onTickerClick} onSuggestion={submit} />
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
            aria-label="Message AI assistant"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about a stock, your portfolio, signals…"
            disabled={loading}
            className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
          >
            Send
          </button>
        </form>
      </div>
    </div>
  )
}
