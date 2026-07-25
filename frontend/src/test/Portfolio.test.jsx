import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { fetchPortfolioSummary } = vi.hoisted(() => ({ fetchPortfolioSummary: vi.fn() }))
vi.mock('../api.js', () => ({ fetchPortfolioSummary }))

import Portfolio from '../components/Portfolio.jsx'

describe('Portfolio states', () => {
  beforeEach(() => {
    fetchPortfolioSummary.mockReset()
    localStorage.setItem(
      'stock_helper_portfolio',
      JSON.stringify([{ ticker: 'AAPL', shares: 2, avg_cost: 100 }]),
    )
  })

  it('restores holdings and automatically refreshes them', async () => {
    fetchPortfolioSummary.mockResolvedValue({
      holdings: [{
        ticker: 'AAPL', shares: 2, avg_cost: 100, current_price: 150,
        market_value: 300, gain_loss: 100, gain_loss_pct: 50,
        day_change_pct: 1, allocation_pct: 100,
      }],
      total_value: 300,
      total_gain_loss: 100,
      total_gain_loss_pct: 50,
      warnings: [],
      errors: [],
      as_of: new Date().toISOString(),
    })
    render(<Portfolio />)
    await waitFor(() => expect(fetchPortfolioSummary).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('$150.00')).toBeInTheDocument()
  })

  it('shows refresh failures without discarding saved holdings', async () => {
    fetchPortfolioSummary.mockRejectedValue(new Error('Market data unavailable'))
    render(<Portfolio />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Market data unavailable')
    expect(screen.getByText('AAPL')).toBeInTheDocument()
  })
})
