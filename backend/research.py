"""Persistent US-company research store and screening engine.

The store deliberately keeps provider data separate from derived metrics.  Every
metric records its period, source, and observation date so callers can explain
where a number came from instead of presenting an opaque score.
"""

from __future__ import annotations

import json
import math
import os
import sqlite3
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import yfinance as yf
from fastapi import HTTPException

import data as market_data

DB_PATH = Path(__file__).parent / "research.db"
SEC_USER_AGENT = os.getenv("SEC_USER_AGENT", "Vanik personal research app contact@example.com")
NOW = lambda: datetime.now(timezone.utc).isoformat()

METRIC_CATALOG: dict[str, dict[str, Any]] = {
    "market_cap": {"label": "Market capitalization", "category": "classification", "unit": "usd", "description": "Total market value of the company.", "periods": ["latest"]},
    "revenue_cagr_3y": {"label": "Revenue growth (3Y CAGR)", "category": "growth", "unit": "percent", "description": "Annualized revenue growth over three fiscal years.", "periods": ["3y"]},
    "revenue_cagr_5y": {"label": "Revenue growth (5Y CAGR)", "category": "growth", "unit": "percent", "description": "Annualized revenue growth over five fiscal years.", "periods": ["5y"]},
    "eps_cagr_3y": {"label": "EPS growth (3Y CAGR)", "category": "growth", "unit": "percent", "description": "Annualized diluted EPS growth over three fiscal years; unavailable when endpoints are non-positive.", "periods": ["3y"]},
    "eps_cagr_5y": {"label": "EPS growth (5Y CAGR)", "category": "growth", "unit": "percent", "description": "Annualized diluted EPS growth over five fiscal years; unavailable when endpoints are non-positive.", "periods": ["5y"]},
    "revenue_growth_yoy": {"label": "Revenue growth (YoY)", "category": "growth", "unit": "percent", "description": "Most recent annual revenue versus the preceding fiscal year.", "periods": ["fy"]},
    "net_income_growth_yoy": {"label": "Net income growth (YoY)", "category": "growth", "unit": "percent", "description": "Most recent annual net income versus the preceding fiscal year.", "periods": ["fy"]},
    "operating_margin": {"label": "Operating margin", "category": "profitability", "unit": "percent", "description": "Operating income divided by revenue.", "periods": ["fy", "ttm"]},
    "net_margin": {"label": "Net margin", "category": "profitability", "unit": "percent", "description": "Net income divided by revenue.", "periods": ["fy", "ttm"]},
    "roe": {"label": "Return on equity", "category": "profitability", "unit": "percent", "description": "Net income divided by average shareholders’ equity.", "periods": ["fy"]},
    "roic": {"label": "Return on invested capital", "category": "profitability", "unit": "percent", "description": "After-tax operating income divided by invested capital; more comparable than ROE across capital structures.", "periods": ["fy"]},
    "debt_to_equity": {"label": "Debt to equity", "category": "health", "unit": "ratio", "description": "Total debt divided by shareholders’ equity. Not comparable for banks and insurers.", "periods": ["latest"], "exclude_sectors": ["Financial Services"]},
    "current_ratio": {"label": "Current ratio", "category": "health", "unit": "ratio", "description": "Current assets divided by current liabilities.", "periods": ["latest"]},
    "interest_coverage": {"label": "Interest coverage", "category": "health", "unit": "ratio", "description": "Operating income divided by interest expense.", "periods": ["fy"]},
    "pe_ratio": {"label": "Price to earnings", "category": "valuation", "unit": "ratio", "description": "Share price divided by trailing earnings per share.", "periods": ["ttm"]},
    "price_to_sales": {"label": "Price to sales", "category": "valuation", "unit": "ratio", "description": "Market capitalization divided by trailing revenue.", "periods": ["ttm"]},
    "ev_to_ebitda": {"label": "Enterprise value to EBITDA", "category": "valuation", "unit": "ratio", "description": "Enterprise value divided by EBITDA. Usually unsuitable for banks and insurers.", "periods": ["ttm"], "exclude_sectors": ["Financial Services"]},
    "price_to_fcf": {"label": "Price to free cash flow", "category": "valuation", "unit": "ratio", "description": "Market capitalization divided by free cash flow.", "periods": ["ttm"]},
    "fcf_yield": {"label": "Free cash flow yield", "category": "valuation", "unit": "percent", "description": "Free cash flow divided by market capitalization.", "periods": ["ttm"]},
    "sma_20_distance": {"label": "Price vs 20-day SMA", "category": "technical", "unit": "percent", "description": "Percentage distance between price and its 20-session average.", "periods": ["latest"]},
    "sma_50_distance": {"label": "Price vs 50-day SMA", "category": "technical", "unit": "percent", "description": "Percentage distance between price and its 50-session average.", "periods": ["latest"]},
    "sma_200_distance": {"label": "Price vs 200-day SMA", "category": "technical", "unit": "percent", "description": "Percentage distance between price and its 200-session average.", "periods": ["latest"]},
    "rsi_14": {"label": "RSI (14)", "category": "technical", "unit": "number", "description": "Momentum oscillator from 0–100; context, not a recommendation.", "periods": ["latest"]},
}

QUALITY_GROWTH_RULES = {
    "op": "and",
    "rules": [
        {"metric": "revenue_cagr_5y", "operator": "gt", "value": 15},
        {"metric": "operating_margin", "operator": "gt", "value": 15},
        {"metric": "net_income_growth_yoy", "operator": "gt", "value": 0},
        {"metric": "eps_cagr_5y", "operator": "gt", "value": 10},
        {"metric": "debt_to_equity", "operator": "lt", "value": 1},
        {"metric": "pe_ratio", "operator": "lt", "value": 50},
        {"metric": "roe", "operator": "gt", "value": 15},
        {"metric": "roic", "operator": "gt", "value": 15},
        {"metric": "price_to_sales", "operator": "lt", "value": 6},
    ],
}

MIGRATIONS = [
    """
    CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS companies(
      ticker TEXT PRIMARY KEY, cik TEXT, name TEXT NOT NULL, exchange TEXT,
      sector TEXT, industry TEXT, description TEXT, security_type TEXT DEFAULT 'stock',
      domicile TEXT DEFAULT 'US', updated_at TEXT, source TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_companies_name ON companies(name);
    CREATE INDEX IF NOT EXISTS idx_companies_sector ON companies(sector);
    CREATE TABLE IF NOT EXISTS financial_facts(
      id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT NOT NULL, concept TEXT NOT NULL,
      fiscal_year INTEGER, fiscal_period TEXT, value REAL, unit TEXT, filed_at TEXT,
      accession TEXT, form TEXT, source TEXT NOT NULL,
      UNIQUE(ticker, concept, fiscal_year, fiscal_period, accession)
    );
    CREATE INDEX IF NOT EXISTS idx_facts_ticker_concept ON financial_facts(ticker, concept);
    CREATE TABLE IF NOT EXISTS company_metrics(
      ticker TEXT NOT NULL, metric TEXT NOT NULL, period TEXT NOT NULL DEFAULT 'latest',
      value REAL, observed_at TEXT, source TEXT, PRIMARY KEY(ticker, metric, period)
    );
    CREATE INDEX IF NOT EXISTS idx_metrics_metric_value ON company_metrics(metric, value);
    CREATE TABLE IF NOT EXISTS holdings(
      id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT NOT NULL UNIQUE, shares REAL NOT NULL,
      avg_cost REAL NOT NULL, category TEXT, notes TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_screens(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, rules_json TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS watchlist(ticker TEXT PRIMARY KEY, added_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS research_notes(
      id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT NOT NULL, note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    """,
    """
    CREATE TABLE IF NOT EXISTS filings(
      ticker TEXT NOT NULL, accession TEXT NOT NULL, form TEXT NOT NULL,
      filed_at TEXT, primary_document TEXT, source TEXT NOT NULL,
      PRIMARY KEY(ticker, accession)
    );
    CREATE INDEX IF NOT EXISTS idx_filings_ticker_date ON filings(ticker, filed_at DESC);
    """,
]

SEC_TAGS = {
    "revenue": ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"],
    "net_income": ["NetIncomeLoss", "ProfitLoss"],
    "operating_income": ["OperatingIncomeLoss"],
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    "assets": ["Assets"],
    "current_assets": ["AssetsCurrent"],
    "current_liabilities": ["LiabilitiesCurrent"],
    "debt": ["LongTermDebtAndFinanceLeaseObligationsCurrent", "LongTermDebtCurrent", "LongTermDebtNoncurrent"],
    "interest_expense": ["InterestExpenseNonOperating", "InterestExpense"],
    "eps": ["EarningsPerShareDiluted"],
    "operating_cash_flow": ["NetCashProvidedByUsedInOperatingActivities"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment"],
}


def _conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db() -> None:
    conn = _conn()
    try:
        conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
        applied = {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}
        for version, migration in enumerate(MIGRATIONS, 1):
            if version not in applied:
                conn.executescript(migration)
                conn.execute("INSERT INTO schema_migrations VALUES (?, ?)", (version, NOW()))
        conn.execute(
            "INSERT OR IGNORE INTO saved_screens(name, rules_json, created_at, updated_at) VALUES (?, ?, ?, ?)",
            ("Quality Growth", json.dumps(QUALITY_GROWTH_RULES), NOW(), NOW()),
        )
        conn.commit()
    finally:
        conn.close()


def metric_catalog() -> list[dict[str, Any]]:
    return [{"key": key, **value} for key, value in METRIC_CATALOG.items()]


def _fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": SEC_USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.loads(response.read())


def sync_universe() -> dict:
    """Load the SEC ticker/CIK/exchange directory into the local store."""
    payload = _fetch_json("https://www.sec.gov/files/company_tickers_exchange.json")
    fields = payload["fields"]
    rows = [dict(zip(fields, row)) for row in payload["data"]]
    now = NOW()
    conn = _conn()
    try:
        for row in rows:
            ticker = str(row.get("ticker") or "").upper()
            if not ticker:
                continue
            exchanges = row.get("exchange") or ""
            if isinstance(exchanges, list):
                exchanges = ", ".join(exchanges)
            conn.execute(
                """INSERT INTO companies(ticker,cik,name,exchange,updated_at,source)
                   VALUES(?,?,?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET
                   cik=excluded.cik,name=excluded.name,exchange=excluded.exchange,
                   updated_at=excluded.updated_at,source=excluded.source""",
                (ticker, str(row.get("cik") or "").zfill(10), row.get("name") or ticker, exchanges, now, "SEC"),
            )
        conn.commit()
        return {"companies": len(rows), "updated_at": now, "source": "SEC company_tickers_exchange"}
    finally:
        conn.close()


def list_companies(query: str = "", limit: int = 50) -> list[dict]:
    conn = _conn()
    try:
        like = f"%{query.strip()}%"
        rows = conn.execute(
            """SELECT ticker,cik,name,exchange,sector,industry,security_type,updated_at,source
               FROM companies WHERE ticker LIKE ? OR name LIKE ?
               ORDER BY CASE WHEN ticker = ? THEN 0 ELSE 1 END, market_cap_sort DESC, ticker
               LIMIT ?""".replace(
                "market_cap_sort",
                "COALESCE((SELECT value FROM company_metrics m WHERE m.ticker=companies.ticker AND metric='market_cap'),0)",
            ),
            (like.upper(), like, query.upper(), limit),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def _annual_facts(companyfacts: dict, ticker: str) -> dict[str, list[dict]]:
    facts = companyfacts.get("facts", {}).get("us-gaap", {})
    selected: dict[str, list[dict]] = {}
    for concept, tags in SEC_TAGS.items():
        values = []
        for tag in tags:
            node = facts.get(tag)
            if not node:
                continue
            for unit_rows in node.get("units", {}).values():
                for row in unit_rows:
                    if row.get("form") in {"10-K", "20-F", "40-F"} and row.get("fp") == "FY" and row.get("fy") and row.get("val") is not None:
                        values.append({**row, "tag": tag})
            if values:
                break
        # Keep the latest filing for each fiscal year.
        by_year = {}
        for row in sorted(values, key=lambda x: (x.get("fy", 0), x.get("filed", ""))):
            by_year[int(row["fy"])] = row
        selected[concept] = [by_year[y] for y in sorted(by_year)]
    return selected


def _quarterly_facts(companyfacts: dict) -> dict[str, list[dict]]:
    facts = companyfacts.get("facts", {}).get("us-gaap", {})
    selected: dict[str, list[dict]] = {}
    for concept, tags in SEC_TAGS.items():
        values = []
        for tag in tags:
            node = facts.get(tag)
            if not node:
                continue
            for unit_rows in node.get("units", {}).values():
                values.extend(
                    {**row, "tag": tag} for row in unit_rows
                    if row.get("form") == "10-Q" and row.get("fp") in {"Q1", "Q2", "Q3"}
                    and row.get("fy") and row.get("val") is not None
                )
            if values:
                break
        by_period = {}
        for row in sorted(values, key=lambda item: (item.get("fy", 0), item.get("fp", ""), item.get("filed", ""))):
            by_period[(int(row["fy"]), row["fp"])] = row
        selected[concept] = list(by_period.values())[-12:]
    return selected


def _safe_pct(numerator: float | None, denominator: float | None) -> float | None:
    if numerator is None or denominator in (None, 0):
        return None
    return round(numerator / denominator * 100, 2)


def _cagr(points: list[dict], years: int) -> float | None:
    if len(points) <= years:
        return None
    end, start = float(points[-1]["val"]), float(points[-1 - years]["val"])
    if start <= 0 or end <= 0:
        return None
    return round(((end / start) ** (1 / years) - 1) * 100, 2)


def _latest(series: dict[str, list[dict]], key: str, offset: int = 0) -> float | None:
    rows = series.get(key, [])
    if len(rows) <= offset:
        return None
    return float(rows[-1 - offset]["val"])


def _derive_sec_metrics(series: dict[str, list[dict]]) -> dict[str, float | None]:
    revenue, net_income = _latest(series, "revenue"), _latest(series, "net_income")
    operating_income, equity = _latest(series, "operating_income"), _latest(series, "equity")
    current_assets, current_liabilities = _latest(series, "current_assets"), _latest(series, "current_liabilities")
    debt, interest = _latest(series, "debt"), _latest(series, "interest_expense")
    previous_revenue, previous_income = _latest(series, "revenue", 1), _latest(series, "net_income", 1)
    tax_rate = 0.21
    invested_capital = (equity or 0) + (debt or 0)
    return {
        "revenue_cagr_3y": _cagr(series.get("revenue", []), 3),
        "revenue_cagr_5y": _cagr(series.get("revenue", []), 5),
        "eps_cagr_3y": _cagr(series.get("eps", []), 3),
        "eps_cagr_5y": _cagr(series.get("eps", []), 5),
        "revenue_growth_yoy": _safe_pct((revenue - previous_revenue) if revenue is not None and previous_revenue is not None else None, previous_revenue),
        "net_income_growth_yoy": _safe_pct((net_income - previous_income) if net_income is not None and previous_income is not None else None, abs(previous_income) if previous_income else None),
        "operating_margin": _safe_pct(operating_income, revenue),
        "net_margin": _safe_pct(net_income, revenue),
        "roe": _safe_pct(net_income, equity),
        "roic": _safe_pct((operating_income * (1 - tax_rate)) if operating_income is not None else None, invested_capital),
        "debt_to_equity": round(debt / equity, 2) if debt is not None and equity not in (None, 0) else None,
        "current_ratio": round(current_assets / current_liabilities, 2) if current_assets is not None and current_liabilities not in (None, 0) else None,
        "interest_coverage": round(operating_income / abs(interest), 2) if operating_income is not None and interest not in (None, 0) else None,
    }


def refresh_company(ticker: str, include_sec: bool = True) -> dict:
    ticker = market_data.normalize_ticker(ticker)
    info = yf.Ticker(ticker).info
    quote = market_data.get_quote(ticker)
    now = NOW()
    conn = _conn()
    try:
        cik_row = conn.execute("SELECT cik FROM companies WHERE ticker=?", (ticker,)).fetchone()
        cik = cik_row["cik"] if cik_row else None
        conn.execute(
            """INSERT INTO companies(ticker,cik,name,exchange,sector,industry,description,updated_at,source)
               VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET
               name=excluded.name,exchange=excluded.exchange,sector=excluded.sector,
               industry=excluded.industry,description=excluded.description,
               updated_at=excluded.updated_at,source=excluded.source""",
            (ticker, cik, info.get("longName") or info.get("shortName") or ticker, info.get("exchange"),
             info.get("sector"), info.get("industry"), info.get("longBusinessSummary"), now, "yfinance"),
        )
        metrics = {
            "market_cap": quote.get("market_cap"),
            "pe_ratio": info.get("trailingPE"),
            "price_to_sales": info.get("priceToSalesTrailing12Months"),
            "ev_to_ebitda": info.get("enterpriseToEbitda"),
            "price_to_fcf": (quote.get("market_cap") / info["freeCashflow"]) if info.get("freeCashflow") else None,
            "fcf_yield": _safe_pct(info.get("freeCashflow"), quote.get("market_cap")),
            "operating_margin": (info.get("operatingMargins") * 100) if info.get("operatingMargins") is not None else None,
            "net_margin": (info.get("profitMargins") * 100) if info.get("profitMargins") is not None else None,
            "roe": (info.get("returnOnEquity") * 100) if info.get("returnOnEquity") is not None else None,
            "debt_to_equity": (info.get("debtToEquity") / 100) if info.get("debtToEquity") is not None else None,
            "current_ratio": info.get("currentRatio"),
        }
        for metric, value in metrics.items():
            if value is not None and math.isfinite(float(value)):
                conn.execute(
                    """INSERT INTO company_metrics(ticker,metric,period,value,observed_at,source)
                       VALUES(?,?,?,?,?,?) ON CONFLICT(ticker,metric,period) DO UPDATE SET
                       value=excluded.value,observed_at=excluded.observed_at,source=excluded.source""",
                    (ticker, metric, "latest", round(float(value), 4), now, "yfinance"),
                )
        conn.commit()
    finally:
        conn.close()

    if include_sec and cik:
        ingest_sec_companyfacts(ticker, cik)
    return get_company(ticker)


def ingest_sec_companyfacts(ticker: str, cik: str | None = None) -> dict:
    ticker = market_data.normalize_ticker(ticker)
    if not cik:
        conn = _conn()
        try:
            row = conn.execute("SELECT cik FROM companies WHERE ticker=?", (ticker,)).fetchone()
            cik = row["cik"] if row else None
        finally:
            conn.close()
    if not cik:
        raise HTTPException(status_code=404, detail="Sync the US universe before importing SEC facts")
    payload = _fetch_json(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{str(cik).zfill(10)}.json")
    submissions = _fetch_json(f"https://data.sec.gov/submissions/CIK{str(cik).zfill(10)}.json")
    series = _annual_facts(payload, ticker)
    quarterly = _quarterly_facts(payload)
    conn = _conn()
    try:
        recent = submissions.get("filings", {}).get("recent", {})
        filing_fields = ["accessionNumber", "form", "filingDate", "primaryDocument"]
        filing_count = len(recent.get("accessionNumber", []))
        for index in range(filing_count):
            filing = {field: (recent.get(field, [None] * filing_count)[index]) for field in filing_fields}
            if filing["form"] not in {"10-K", "10-Q", "8-K", "20-F", "40-F", "6-K"}:
                continue
            conn.execute(
                """INSERT OR REPLACE INTO filings(ticker,accession,form,filed_at,primary_document,source)
                   VALUES(?,?,?,?,?,?)""",
                (ticker, filing["accessionNumber"], filing["form"], filing["filingDate"],
                 filing["primaryDocument"], "SEC Submissions"),
            )
        for concept, rows in series.items():
            for row in rows:
                conn.execute(
                    """INSERT OR REPLACE INTO financial_facts
                       (ticker,concept,fiscal_year,fiscal_period,value,unit,filed_at,accession,form,source)
                       VALUES(?,?,?,?,?,?,?,?,?,?)""",
                    (ticker, concept, row.get("fy"), row.get("fp"), row.get("val"), None,
                     row.get("filed"), row.get("accn"), row.get("form"), f"SEC:{row.get('tag')}"),
                )
        for concept, rows in quarterly.items():
            for row in rows:
                conn.execute(
                    """INSERT OR REPLACE INTO financial_facts
                       (ticker,concept,fiscal_year,fiscal_period,value,unit,filed_at,accession,form,source)
                       VALUES(?,?,?,?,?,?,?,?,?,?)""",
                    (ticker, concept, row.get("fy"), row.get("fp"), row.get("val"), None,
                     row.get("filed"), row.get("accn"), row.get("form"), f"SEC:{row.get('tag')}"),
                )
        for metric, value in _derive_sec_metrics(series).items():
            if value is not None and math.isfinite(float(value)):
                conn.execute(
                    """INSERT INTO company_metrics(ticker,metric,period,value,observed_at,source)
                       VALUES(?,?,?,?,?,?) ON CONFLICT(ticker,metric,period) DO UPDATE SET
                       value=excluded.value,observed_at=excluded.observed_at,source=excluded.source""",
                    (ticker, metric, "fy", float(value), NOW(), "SEC Company Facts"),
                )
        conn.commit()
    finally:
        conn.close()
    return {
        "ticker": ticker,
        "facts": sum(len(rows) for rows in series.values()) + sum(len(rows) for rows in quarterly.values()),
        "metrics": _derive_sec_metrics(series),
    }


def get_company(ticker: str) -> dict:
    ticker = market_data.normalize_ticker(ticker)
    conn = _conn()
    try:
        company = conn.execute("SELECT * FROM companies WHERE ticker=?", (ticker,)).fetchone()
        if not company:
            raise HTTPException(status_code=404, detail=f"{ticker} is not in the local research database")
        metrics = conn.execute(
            "SELECT metric,period,value,observed_at,source FROM company_metrics WHERE ticker=? ORDER BY metric", (ticker,)
        ).fetchall()
        facts = conn.execute(
            """SELECT concept,fiscal_year,value,filed_at,accession,form,source FROM financial_facts
               WHERE ticker=? AND fiscal_period='FY' ORDER BY fiscal_year DESC LIMIT 120""", (ticker,)
        ).fetchall()
        quarterly_facts = conn.execute(
            """SELECT concept,fiscal_year,fiscal_period,value,filed_at,accession,form,source
               FROM financial_facts WHERE ticker=? AND fiscal_period IN ('Q1','Q2','Q3')
               ORDER BY fiscal_year DESC, fiscal_period DESC LIMIT 60""", (ticker,)
        ).fetchall()
        filing_rows = conn.execute(
            """SELECT accession,form,filed_at,primary_document,source FROM filings
               WHERE ticker=? ORDER BY filed_at DESC LIMIT 30""", (ticker,)
        ).fetchall()
        filings = [{
            **dict(row),
            "url": (
                f"https://www.sec.gov/Archives/edgar/data/{str(company['cik']).lstrip('0')}/"
                f"{row['accession'].replace('-', '')}/{row['primary_document']}"
            ),
        } for row in filing_rows]
        return {
            "company": dict(company),
            "metrics": {r["metric"]: dict(r) for r in metrics},
            "facts": [dict(r) for r in facts],
            "quarterly_facts": [dict(r) for r in quarterly_facts],
            "filings": filings,
            "metric_definitions": METRIC_CATALOG,
        }
    finally:
        conn.close()


def _compare(actual: float | None, operator: str, target: Any) -> bool:
    if actual is None:
        return operator == "missing"
    if operator == "gt":
        return actual > float(target)
    if operator == "gte":
        return actual >= float(target)
    if operator == "lt":
        return actual < float(target)
    if operator == "lte":
        return actual <= float(target)
    if operator == "eq":
        return actual == float(target)
    if operator == "between":
        return float(target[0]) <= actual <= float(target[1])
    if operator == "present":
        return True
    raise HTTPException(status_code=422, detail=f"Unsupported operator: {operator}")


def _evaluate_group(values: dict[str, float], group: dict) -> tuple[bool, list[dict]]:
    outcomes = []
    for rule in group.get("rules", []):
        if "rules" in rule:
            matched, nested = _evaluate_group(values, rule)
            outcomes.extend(nested)
        else:
            metric = rule.get("metric")
            if metric not in METRIC_CATALOG:
                raise HTTPException(status_code=422, detail=f"Unknown metric: {metric}")
            actual = values.get(metric)
            matched = _compare(actual, rule.get("operator", "gt"), rule.get("value"))
            outcomes.append({**rule, "actual": actual, "matched": matched})
        outcomes.append({"_group_result": matched})
    results = [o["_group_result"] for o in outcomes if "_group_result" in o]
    details = [o for o in outcomes if "_group_result" not in o]
    return ((all(results) if group.get("op", "and").lower() == "and" else any(results)) if results else True), details


def screen_companies(rules: dict, limit: int = 100, sector: str | None = None, market_cap: str | None = None) -> dict:
    conn = _conn()
    try:
        company_rows = conn.execute(
            "SELECT * FROM companies WHERE (? IS NULL OR sector=?) ORDER BY ticker", (sector, sector)
        ).fetchall()
        results = []
        bounds = {
            "mega": (200_000_000_000, float("inf")), "large": (10_000_000_000, 200_000_000_000),
            "mid": (2_000_000_000, 10_000_000_000), "small": (300_000_000, 2_000_000_000),
            "micro": (0, 300_000_000),
        }
        for company in company_rows:
            values = {r["metric"]: r["value"] for r in conn.execute(
                "SELECT metric,value FROM company_metrics WHERE ticker=?", (company["ticker"],)
            )}
            if market_cap in bounds and not (bounds[market_cap][0] <= values.get("market_cap", -1) < bounds[market_cap][1]):
                continue
            matched, details = _evaluate_group(values, rules)
            if matched:
                results.append({
                    "ticker": company["ticker"], "name": company["name"], "sector": company["sector"],
                    "industry": company["industry"], "exchange": company["exchange"], "metrics": values,
                    "match_details": details,
                })
            if len(results) >= limit:
                break
        return {"results": results, "count": len(results), "rules": rules}
    finally:
        conn.close()


def list_screens() -> list[dict]:
    conn = _conn()
    try:
        return [{**dict(row), "rules": json.loads(row["rules_json"])} for row in conn.execute("SELECT * FROM saved_screens ORDER BY name")]
    finally:
        conn.close()


def save_screen(name: str, rules: dict) -> dict:
    # Validate before persisting.
    _evaluate_group({}, rules)
    conn = _conn()
    try:
        conn.execute(
            """INSERT INTO saved_screens(name,rules_json,created_at,updated_at) VALUES(?,?,?,?)
               ON CONFLICT(name) DO UPDATE SET rules_json=excluded.rules_json,updated_at=excluded.updated_at""",
            (name, json.dumps(rules), NOW(), NOW()),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM saved_screens WHERE name=?", (name,)).fetchone()
        return {**dict(row), "rules": json.loads(row["rules_json"])}
    finally:
        conn.close()


def get_holdings() -> list[dict]:
    conn = _conn()
    try:
        return [dict(r) for r in conn.execute("SELECT * FROM holdings ORDER BY ticker")]
    finally:
        conn.close()


def replace_holdings(holdings: list[dict]) -> list[dict]:
    conn = _conn()
    try:
        conn.execute("DELETE FROM holdings")
        for holding in holdings:
            ticker = market_data.normalize_ticker(holding["ticker"])
            if float(holding["shares"]) <= 0 or float(holding["avg_cost"]) <= 0:
                raise HTTPException(status_code=422, detail="Shares and average cost must be positive")
            conn.execute(
                "INSERT INTO holdings(ticker,shares,avg_cost,category,notes,updated_at) VALUES(?,?,?,?,?,?)",
                (ticker, float(holding["shares"]), float(holding["avg_cost"]), holding.get("category"), holding.get("notes"), NOW()),
            )
        conn.commit()
        return get_holdings()
    finally:
        conn.close()


def set_watchlist(ticker: str, add: bool) -> dict:
    ticker = market_data.normalize_ticker(ticker)
    conn = _conn()
    try:
        if add:
            conn.execute("INSERT OR IGNORE INTO watchlist VALUES (?,?)", (ticker, NOW()))
        else:
            conn.execute("DELETE FROM watchlist WHERE ticker=?", (ticker,))
        conn.commit()
        return {"ticker": ticker, "watching": add}
    finally:
        conn.close()


def add_note(ticker: str, note: str) -> dict:
    ticker = market_data.normalize_ticker(ticker)
    conn = _conn()
    try:
        cursor = conn.execute("INSERT INTO research_notes(ticker,note,created_at) VALUES(?,?,?)", (ticker, note, NOW()))
        conn.commit()
        return {"id": cursor.lastrowid, "ticker": ticker, "note": note, "created_at": NOW()}
    finally:
        conn.close()
