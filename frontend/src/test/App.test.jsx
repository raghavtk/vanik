import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../components/Chat.jsx', () => ({
  default: ({ onTickerClick }) => (
    <button onClick={() => onTickerClick('NVDA')}>Open NVDA</button>
  ),
}))
vi.mock('../components/Discover.jsx', () => ({ default: () => <div>Discover workspace</div> }))
vi.mock('../components/PortfolioWorkspace.jsx', () => ({ default: () => <div>Portfolio workspace</div> }))
vi.mock('../components/CompanyResearch.jsx', () => ({ default: () => <div>Company workspace</div> }))
vi.mock('../components/DeterministicTools.jsx', () => ({ default: () => <div>Deterministic tools workspace</div> }))
vi.mock('../components/ResearchLab.jsx', () => ({ default: () => <div>Model Lab workspace</div> }))
vi.mock('../components/Benchmarks.jsx', () => ({ default: () => <div>Benchmarks panel</div> }))

import App from '../App.jsx'

describe('App workflows', () => {
  it('navigates from an AI ticker action to the company workspace', async () => {
    window.history.pushState({}, '', '/assistant')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open NVDA' }))
    expect(await screen.findByText('Company workspace')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/company/NVDA')
  })

  it('uses bookmarkable workflow routes', async () => {
    window.history.pushState({}, '', '/portfolio')
    render(<App />)
    expect(await screen.findByText('Portfolio workspace')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Discover' }))
    expect(await screen.findByText('Discover workspace')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/discover')
  })

  it('separates deterministic and predictive tools', async () => {
    window.history.pushState({}, '', '/tools')
    render(<App />)
    expect(await screen.findByText('Deterministic tools workspace')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tools' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Predictive Tools' })).toBeInTheDocument()
  })
})
