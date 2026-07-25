import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  chatWithAgent: vi.fn(),
  fetchAgentUsage: vi.fn(),
}))
vi.mock('../api.js', () => api)

import Chat from '../components/Chat.jsx'

describe('AI assistant grounding UX', () => {
  beforeEach(() => {
    api.chatWithAgent.mockReset()
    api.fetchAgentUsage.mockResolvedValue({ today_count: 1, limit: 240, remaining: 239 })
  })

  it('shows tool provenance, token usage, and follow-up suggestions', async () => {
    api.chatWithAgent.mockResolvedValue({
      reply: '$AAPL is $200 based on the latest quote.',
      history: [],
      tool_trace: [{
        name: 'get_quote',
        status: 'ok',
        source: 'yfinance',
        as_of: '2026-07-24T16:00:00-04:00',
        duration_ms: 12,
      }],
      suggestions: ['Show technical signals for $AAPL'],
      usage: { total_tokens: 42 },
    })
    render(<Chat onTickerClick={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Message AI assistant'), {
      target: { value: 'What is AAPL trading at?' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(await screen.findByText('Grounded with 1 tool')).toBeInTheDocument()
    expect(screen.getByText('yfinance')).toBeInTheDocument()
    expect(screen.getByText('42 tokens')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show technical signals for $AAPL' }))
    await waitFor(() => expect(api.chatWithAgent).toHaveBeenCalledTimes(2))
  })
})
