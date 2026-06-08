# Stock Trading Helper

A local stock trading helper app — Python FastAPI backend, React + Vite frontend, Gemini 2.5 Flash AI agent. Everything runs on free tiers.

Vanik is the Sanskrit term for a merchant or trader.

## Setup

### 1. Get free API keys

- **Alpha Vantage** (25 req/day free): https://www.alphavantage.co/support/#api-key
- **Gemini** (250 req/day free, no credit card): https://aistudio.google.com/apikey

### 2. Backend

```bash
cd backend
cp .env.example .env   # fill in your keys
pip install -r requirements.txt
uvicorn main:app --reload
```

FastAPI interactive docs at: http://localhost:8000/docs

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

App at: http://localhost:5173

---

## Features

| Tab | What it does |
|---|---|
| **AI Assistant** | Chat with Gemini 2.5 Flash — it calls tools to look up quotes, signals, portfolios, earnings, Gmail trade emails, and Google Calendar |
| **Screener** | Filter a list of tickers by P/E ratio and volume with a sortable results table |
| **Portfolio** | Track holdings saved to localStorage; refresh live prices and see P&L |
| **Signals** | RSI, MACD, SMA 50/200, golden/death cross, and a composite BUY/SELL/HOLD score |
| **Chart** | Candlestick-style price line + volume bar chart via Recharts |
| **Earnings** | Fetch next earnings dates; add reminders to Google Calendar via AI |

---

## Notes

- **Gemini free tier**: 10 RPM, 250 req/day. The app tracks usage and warns you at ≤20 remaining.
- **Alpha Vantage free tier**: 25 req/day. The SQLite cache (24 hr TTL for fundamentals) protects this limit.
- **Data caching**: Quotes → 5 min · History → 30 min · Signals → 15 min · Fundamentals → 24 hr
- **Gmail + Calendar features** require being logged into your Google account in the browser (MCP connection).
- This app does **not** give financial advice.

---

## Project structure

```
stock-helper/
├── backend/
│   ├── main.py           # FastAPI app, all endpoints
│   ├── data.py           # yfinance + Alpha Vantage fetching
│   ├── signals.py        # RSI, MACD, SMA calculations
│   ├── cache.py          # SQLite cache wrapper with TTL
│   ├── agent.py          # Gemini agent loop + function calling
│   ├── mcp_gmail.py      # Gmail MCP integration
│   ├── mcp_calendar.py   # Google Calendar MCP integration
│   ├── .env              # API keys (never commit)
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── App.jsx
    │   ├── api.js
    │   └── components/
    │       ├── Chat.jsx
    │       ├── Screener.jsx
    │       ├── Portfolio.jsx
    │       ├── Signals.jsx
    │       ├── Chart.jsx
    │       └── EarningsCalendar.jsx
    ├── index.html
    ├── vite.config.js
    └── package.json
```
