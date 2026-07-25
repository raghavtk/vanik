import json

import pytest

import research


@pytest.fixture()
def research_db(tmp_path, monkeypatch):
    monkeypatch.setattr(research, "DB_PATH", tmp_path / "research.db")
    research.init_db()
    return research.DB_PATH


def test_metric_catalog_and_quality_growth_preset(research_db):
    catalog = {metric["key"]: metric for metric in research.metric_catalog()}
    assert catalog["roic"]["category"] == "profitability"
    assert "Financial Services" in catalog["debt_to_equity"]["exclude_sectors"]
    quality = next(screen for screen in research.list_screens() if screen["name"] == "Quality Growth")
    assert len(quality["rules"]["rules"]) == 9


def test_derives_growth_profitability_and_health_metrics():
    def rows(*values):
        return [{"fy": 2020 + index, "val": value} for index, value in enumerate(values)]

    metrics = research._derive_sec_metrics({
        "revenue": rows(100, 120, 140, 160, 180, 200),
        "eps": rows(1, 1.2, 1.4, 1.6, 1.8, 2),
        "net_income": rows(10, 12, 14, 16, 18, 20),
        "operating_income": rows(20, 24, 28, 32, 36, 40),
        "equity": rows(50, 60, 70, 80, 90, 100),
        "debt": rows(20, 20, 20, 20, 20, 20),
        "current_assets": rows(60, 60, 60, 60, 60, 60),
        "current_liabilities": rows(30, 30, 30, 30, 30, 30),
        "interest_expense": rows(4, 4, 4, 4, 4, 4),
    })
    assert metrics["revenue_cagr_5y"] == pytest.approx(14.87, abs=0.01)
    assert metrics["operating_margin"] == 20
    assert metrics["debt_to_equity"] == 0.2
    assert metrics["current_ratio"] == 2


def test_screen_explains_matches_and_missing_values_fail(research_db):
    conn = research._conn()
    conn.execute("INSERT INTO companies(ticker,name,sector) VALUES('GOOD','Good Co','Technology')")
    conn.execute("INSERT INTO companies(ticker,name,sector) VALUES('MISS','Missing Co','Technology')")
    conn.execute(
        "INSERT INTO company_metrics(ticker,metric,period,value) VALUES('GOOD','roe','fy',22)"
    )
    conn.commit()
    conn.close()

    rules = {"op": "and", "rules": [{"metric": "roe", "operator": "gt", "value": 15}]}
    result = research.screen_companies(rules)
    assert [company["ticker"] for company in result["results"]] == ["GOOD"]
    assert result["results"][0]["match_details"][0]["actual"] == 22


def test_holdings_are_persisted_locally(research_db):
    saved = research.replace_holdings([
        {"ticker": "AAPL", "shares": 2, "avg_cost": 100, "category": "Core", "notes": "Long term"}
    ])
    assert saved[0]["ticker"] == "AAPL"
    assert research.get_holdings()[0]["category"] == "Core"


def test_saved_screen_round_trip(research_db):
    rules = {"op": "or", "rules": [{"metric": "fcf_yield", "operator": "gt", "value": 5}]}
    saved = research.save_screen("Cash generators", rules)
    assert json.loads(saved["rules_json"]) == rules
