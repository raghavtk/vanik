import asyncio
from types import SimpleNamespace

from google.genai import types

import agent


def test_history_tool_results_are_compact_and_grounded():
    rows = [
        {
            "date": "2026-01-02", "open": 100, "high": 102, "low": 99,
            "close": 101, "volume": 1_000, "source": "yfinance",
            "as_of": "2026-01-02T16:00:00-05:00",
        },
        {
            "date": "2026-01-05", "open": 101, "high": 105, "low": 100,
            "close": 104, "volume": 2_000, "source": "yfinance",
            "as_of": "2026-01-05T16:00:00-05:00",
        },
    ]
    summary = agent._history_summary("aapl", "1mo", rows)
    assert summary["ticker"] == "AAPL"
    assert summary["return_pct"] == 2.97
    assert summary["period_high"] == 105
    assert summary["source"] == "yfinance"
    assert "rows" not in summary


def test_private_tool_arguments_are_redacted():
    safe = agent._safe_trace_args({
        "ticker": "AAPL",
        "holdings_json": '[{"ticker":"AAPL","shares":10}]',
        "note": "private",
    })
    assert safe["ticker"] == "AAPL"
    assert safe["holdings_json"] == "[provided privately]"
    assert safe["note"] == "[provided privately]"


def test_agent_returns_tool_trace_and_uses_tool_role(monkeypatch):
    calls = []

    class FakeModels:
        def generate_content(self, *, model, contents, config):
            calls.append(list(contents))
            if len(calls) == 1:
                content = types.Content(
                    role="model",
                    parts=[types.Part(function_call=types.FunctionCall(
                        id="quote-1", name="get_quote", args={"ticker": "AAPL"}
                    ))],
                )
            else:
                content = types.Content(
                    role="model",
                    parts=[types.Part(text="$AAPL is $200 as of the latest available quote.")],
                )
            return SimpleNamespace(
                candidates=[SimpleNamespace(content=content, finish_reason="STOP")],
                usage_metadata=SimpleNamespace(
                    prompt_token_count=20,
                    candidates_token_count=10,
                    total_token_count=30,
                ),
            )

    async def fake_dispatch(name, args):
        assert name == "get_quote"
        return {
            "ticker": args["ticker"],
            "price": 200,
            "source": "yfinance",
            "as_of": "2026-07-24T16:00:00-04:00",
        }

    monkeypatch.setattr(agent, "client", SimpleNamespace(models=FakeModels()))
    monkeypatch.setattr(agent, "_dispatch_tool", fake_dispatch)
    monkeypatch.setattr(agent, "_get_today_count", lambda: 0)
    monkeypatch.setattr(agent, "_increment_today_count", lambda: None)
    monkeypatch.setattr(agent.metrics_module, "record_ai_call", lambda **kwargs: None)
    agent._rate_deque.clear()

    result = asyncio.run(agent.run_agent("What is AAPL trading at?", []))

    assert calls[1][-1].role == "tool"
    assert result["tool_trace"][0]["name"] == "get_quote"
    assert result["tool_trace"][0]["source"] == "yfinance"
    assert result["usage"]["total_tokens"] == 60
    assert result["suggestions"]
    assert len(result["history"]) <= agent.MAX_HISTORY_ITEMS
