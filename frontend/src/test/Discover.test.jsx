import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  fetchMetricCatalog: vi.fn(),
  fetchSavedScreens: vi.fn(),
  runResearchScreen: vi.fn(),
  saveResearchScreen: vi.fn(),
  syncUniverse: vi.fn(),
}))
vi.mock('../api.js', () => api)

import Discover from '../components/Discover.jsx'

describe('Discover rule builder', () => {
  beforeEach(() => {
    api.fetchMetricCatalog.mockResolvedValue({
      metrics: [
        { key: 'revenue_cagr_5y', label: 'Revenue growth (5Y CAGR)', category: 'growth', unit: 'percent', description: 'Annualized revenue growth.' },
        { key: 'roe', label: 'Return on equity', category: 'profitability', unit: 'percent', description: 'Return on shareholders equity.' },
      ],
    })
    api.fetchSavedScreens.mockResolvedValue({
      results: [{ id: 1, name: 'Quality Growth', rules: { op: 'and', rules: [{ metric: 'revenue_cagr_5y', operator: 'gt', value: 15 }] } }],
    })
    api.runResearchScreen.mockResolvedValue({ count: 1, results: [{ ticker: 'TEST', name: 'Test Co', sector: 'Technology', metrics: { revenue_cagr_5y: 20 } }] })
  })

  it('serializes and runs understandable metric rules', async () => {
    render(<BrowserRouter><Discover /></BrowserRouter>)
    expect(await screen.findByText('Annualized revenue growth.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Value 1'), { target: { value: '18' } })
    fireEvent.click(screen.getByRole('button', { name: 'Run screen' }))
    await waitFor(() => expect(api.runResearchScreen).toHaveBeenCalledWith(
      { op: 'and', rules: [{ metric: 'revenue_cagr_5y', operator: 'gt', value: 18 }] },
      { market_cap: null, sector: null },
    ))
    expect(await screen.findByRole('link', { name: 'TEST' })).toHaveAttribute('href', '/company/TEST')
  })
})
