import { lazy, Suspense } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

const Chat = lazy(() => import('./components/Chat.jsx'))
const Discover = lazy(() => import('./components/Discover.jsx'))
const PortfolioWorkspace = lazy(() => import('./components/PortfolioWorkspace.jsx'))
const CompanyResearch = lazy(() => import('./components/CompanyResearch.jsx'))
const DeterministicTools = lazy(() => import('./components/DeterministicTools.jsx'))
const ResearchLab = lazy(() => import('./components/ResearchLab.jsx'))
const Benchmarks = lazy(() => import('./components/Benchmarks.jsx'))

const NAVIGATION = [
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/discover', label: 'Discover' },
  { to: '/company/AAPL', label: 'Screener' },
  { to: '/assistant', label: 'Assistant' },
  { to: '/tools', label: 'Tools' },
  { to: '/lab', label: 'Predictive Tools' },
]

function AssistantPage() {
  const location = useLocation()
  const navigate = useNavigate()
  return <Chat onTickerClick={(ticker) => navigate(`/company/${ticker}`)} initialPrompt={location.state?.prompt || ''} onPromptConsumed={() => navigate(location.pathname, { replace: true, state: {} })} />
}

function Shell() {
  return (
    <div className="flex min-h-screen flex-col bg-gray-950">
      <header className="border-b border-gray-800 bg-gray-900">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 md:px-8">
          <Link to="/portfolio" className="flex items-center gap-2" aria-label="Vanik home">
            <svg viewBox="0 0 32 32" aria-hidden="true" className="h-8 w-8 rounded-lg">
              <rect width="32" height="32" rx="8" fill="#059669" />
              <path d="M7 9.5 14.2 23 25 7" fill="none" stroke="white" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="m20.5 7 4.5 0 0 4.5" fill="none" stroke="#a7f3d0" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span className="text-lg font-semibold text-white">Vanik</span>
          </Link>
          <span className="hidden text-xs text-gray-500 sm:inline">Research clearly. Decide independently.</span>
          <Link to="/settings" className="ml-auto text-xs text-gray-500 hover:text-gray-300">Data & diagnostics</Link>
        </div>
        <nav aria-label="Primary" className="mx-auto flex max-w-7xl overflow-x-auto px-2 md:px-6">
          {NAVIGATION.map((item) => <NavLink key={item.to} to={item.to} className={({ isActive }) => `whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium ${isActive ? 'border-emerald-500 text-emerald-400' : 'border-transparent text-gray-400 hover:text-gray-200'}`}>{item.label}</NavLink>)}
        </nav>
      </header>
      <main className="flex-1 overflow-auto">
        <Suspense fallback={<div role="status" className="p-12 text-center text-sm text-gray-400">Opening your research workspace…</div>}>
          <Routes>
            <Route path="/portfolio" element={<PortfolioWorkspace />} />
            <Route path="/discover" element={<Discover />} />
            <Route path="/company/:ticker" element={<CompanyResearch />} />
            <Route path="/assistant" element={<AssistantPage />} />
            <Route path="/tools" element={<DeterministicTools />} />
            <Route path="/lab" element={<ResearchLab />} />
            <Route path="/settings" element={<Benchmarks />} />
            <Route path="*" element={<Navigate to="/portfolio" replace />} />
          </Routes>
        </Suspense>
      </main>
      <footer className="border-t border-gray-900 px-4 py-2 text-center text-[11px] text-gray-600">Research software, not financial advice. Check source dates and filings before acting.</footer>
    </div>
  )
}

export default function App() {
  return <BrowserRouter><Shell /></BrowserRouter>
}
