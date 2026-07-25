import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  fetchPortfolioWorkspace: vi.fn(),
  fetchSavedHoldings: vi.fn(),
  saveHoldings: vi.fn(),
}))
vi.mock('../api.js', () => api)
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }) => <div>{children}</div>,
  PieChart: ({ children }) => <div>{children}</div>,
  Pie: ({ children }) => <div>{children}</div>,
  Cell: () => null,
  Legend: () => null,
  Tooltip: () => null,
}))

import PortfolioWorkspace from '../components/PortfolioWorkspace.jsx'

describe('Portfolio workspace', () => {
  beforeEach(() => {
    api.fetchSavedHoldings.mockResolvedValue({
      holdings: [{ ticker: 'AAPL', shares: 2, avg_cost: 100, category: 'Core' }],
    })
    api.fetchPortfolioWorkspace.mockResolvedValue({
      holdings: [{
        ticker: 'AAPL', shares: 2, avg_cost: 100, market_value: 400,
        allocation_pct: 100, gain_loss: 200, gain_loss_pct: 100,
        sector: 'Technology', market_cap_bucket: 'Mega', category: 'Core',
      }],
      total_value: 400, total_gain_loss: 200, total_gain_loss_pct: 100,
      warnings: ['AAPL is 100.0% of portfolio value'],
    })
    api.saveHoldings.mockResolvedValue({ holdings: [] })
  })

  it('shows allocation, classification, concentration, and company links', async () => {
    render(<BrowserRouter><PortfolioWorkspace /></BrowserRouter>)
    expect((await screen.findAllByText('$400')).length).toBeGreaterThan(0)
    expect(screen.getByText('AAPL is 100.0% of portfolio value')).toBeInTheDocument()
    expect(screen.getByText('Technology')).toBeInTheDocument()
    expect(screen.getByText('Mega')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'AAPL' })).toHaveAttribute('href', '/company/AAPL')
  })

  it('persists removals in the local backend store', async () => {
    render(<BrowserRouter><PortfolioWorkspace /></BrowserRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.saveHoldings).toHaveBeenCalledWith([]))
  })
})
