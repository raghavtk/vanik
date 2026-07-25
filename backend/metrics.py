"""
Request metrics recorder.

Stores per-request timing, cache hit/miss, status code, and AI-specific data
(tool call count, Gemini latency) in a SQLite table inside cache.db.

All writes are fire-and-forget on a background thread so they never add
latency to the actual request path.
"""

import json
import sqlite3
import threading
import time
from pathlib import Path

import numpy as np

DB_PATH = Path(__file__).parent / "cache.db"
_write_lock = threading.Lock()
RETENTION_DAYS = 30

# Endpoints to exclude from tracking (health / meta routes)
_EXCLUDED = {"/docs", "/openapi.json", "/redoc", "/favicon.ico", "/metrics"}


# ── Schema ────────────────────────────────────────────────────────────────────

def init_metrics_table() -> None:
    with sqlite3.connect(str(DB_PATH)) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS request_metrics (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp   REAL    NOT NULL,
                endpoint    TEXT    NOT NULL,
                duration_ms REAL    NOT NULL,
                status_code INTEGER NOT NULL,
                cache_hit   INTEGER NOT NULL DEFAULT 0,
                ticker      TEXT,
                extra       TEXT
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_rm_endpoint ON request_metrics(endpoint)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_rm_timestamp ON request_metrics(timestamp)"
        )
        conn.execute(
            "DELETE FROM request_metrics WHERE timestamp < ?",
            (time.time() - RETENTION_DAYS * 86400,),
        )
        conn.commit()


# ── Write ─────────────────────────────────────────────────────────────────────

def _do_record(endpoint: str, duration_ms: float, status_code: int,
               cache_hit: bool, ticker: str | None, extra: dict | None) -> None:
    try:
        with _write_lock:
            with sqlite3.connect(str(DB_PATH)) as conn:
                conn.execute(
                    """
                    INSERT INTO request_metrics
                        (timestamp, endpoint, duration_ms, status_code, cache_hit, ticker, extra)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        time.time(),
                        endpoint,
                        round(duration_ms, 2),
                        status_code,
                        1 if cache_hit else 0,
                        ticker,
                        json.dumps(extra) if extra else None,
                    ),
                )
                conn.commit()
    except Exception:
        pass  # metrics must never crash the app


def record(
    endpoint: str,
    duration_ms: float,
    status_code: int,
    cache_hit: bool = False,
    ticker: str | None = None,
    extra: dict | None = None,
) -> None:
    """Non-blocking: spawns a daemon thread so the request path is unaffected."""
    if any(endpoint.startswith(ex) for ex in _EXCLUDED):
        return
    t = threading.Thread(
        target=_do_record,
        args=(endpoint, duration_ms, status_code, cache_hit, ticker, extra),
        daemon=True,
    )
    t.start()


# ── Read — summary ────────────────────────────────────────────────────────────

def get_summary() -> dict:
    """
    Returns per-endpoint aggregated stats plus an overall summary.
    Percentiles are computed with numpy on the in-memory list.
    """
    try:
        with sqlite3.connect(str(DB_PATH)) as conn:
            rows = conn.execute(
                """
                SELECT endpoint, duration_ms, status_code, cache_hit, extra
                FROM request_metrics
                ORDER BY timestamp ASC
                """
            ).fetchall()
    except Exception:
        rows = []

    # Group by endpoint
    groups: dict[str, list] = {}
    for endpoint, dur, status, ch, extra_json in rows:
        groups.setdefault(endpoint, []).append((dur, status, ch, extra_json))

    endpoints_out = {}
    all_durations = []

    for ep, items in sorted(groups.items()):
        durations = [d for d, *_ in items]
        statuses = [s for _, s, *_ in items]
        cache_hits = [c for _, _, c, _ in items]
        extras = [json.loads(e) if e else {} for _, _, _, e in items]

        all_durations.extend(durations)
        arr = np.array(durations)
        error_count = sum(1 for s in statuses if s >= 400)

        tool_calls = [e.get("tool_calls", 0) for e in extras if "tool_calls" in e]
        gemini_ms = [e.get("gemini_ms", 0) for e in extras if "gemini_ms" in e]

        entry: dict = {
            "count": len(durations),
            "p50": round(float(np.percentile(arr, 50)), 1),
            "p95": round(float(np.percentile(arr, 95)), 1),
            "p99": round(float(np.percentile(arr, 99)), 1),
            "avg": round(float(arr.mean()), 1),
            "min": round(float(arr.min()), 1),
            "max": round(float(arr.max()), 1),
            "error_rate": round(error_count / len(durations) * 100, 1),
            "cache_hit_rate": round(sum(cache_hits) / len(cache_hits) * 100, 1),
        }

        if tool_calls:
            entry["avg_tool_calls"] = round(sum(tool_calls) / len(tool_calls), 2)
        if gemini_ms:
            entry["avg_gemini_ms"] = round(sum(gemini_ms) / len(gemini_ms), 1)

        endpoints_out[ep] = entry

    total = len(all_durations)
    overall: dict = {"total_requests": total}
    if total:
        arr_all = np.array(all_durations)
        overall["avg_latency_ms"] = round(float(arr_all.mean()), 1)
        overall["p95_latency_ms"] = round(float(np.percentile(arr_all, 95)), 1)

    # overall cache hit rate and error rate across all rows
    if rows:
        overall["cache_hit_rate"] = round(sum(r[3] for r in rows) / len(rows) * 100, 1)
        overall["error_rate"] = round(
            sum(1 for r in rows if r[2] >= 400) / len(rows) * 100, 1
        )
    else:
        overall["cache_hit_rate"] = 0.0
        overall["error_rate"] = 0.0

    return {"endpoints": endpoints_out, "overall": overall, "retention_days": RETENTION_DAYS}


# ── Read — history (time-series) ──────────────────────────────────────────────

def get_history(hours: int = 24) -> list[dict]:
    """
    Returns 15-minute bucketed average latency per endpoint over the last
    `hours` hours, suitable for a time-series line chart.
    """
    cutoff = time.time() - hours * 3600
    bucket_size = 15 * 60  # 15 minutes in seconds

    try:
        with sqlite3.connect(str(DB_PATH)) as conn:
            rows = conn.execute(
                """
                SELECT endpoint, timestamp, duration_ms
                FROM request_metrics
                WHERE timestamp >= ?
                ORDER BY timestamp ASC
                """,
                (cutoff,),
            ).fetchall()
    except Exception:
        return []

    # bucket_key = floor(timestamp / bucket_size) * bucket_size
    from collections import defaultdict
    from datetime import datetime, timezone

    buckets: dict[tuple, list] = defaultdict(list)
    for ep, ts, dur in rows:
        bucket_ts = int(ts // bucket_size) * bucket_size
        buckets[(ep, bucket_ts)].append(dur)

    result = []
    for (ep, bucket_ts), durs in sorted(buckets.items(), key=lambda x: x[0][1]):
        dt = datetime.fromtimestamp(bucket_ts, tz=timezone.utc)
        result.append({
            "endpoint": ep,
            "bucket": dt.strftime("%H:%M"),
            "bucket_ts": bucket_ts,
            "avg_ms": round(sum(durs) / len(durs), 1),
            "count": len(durs),
        })

    return result


# ── Write — AI-specific helper ────────────────────────────────────────────────

def record_ai_call(duration_ms: float, tool_calls: int, gemini_ms: float,
                   status_code: int = 200) -> None:
    record(
        endpoint="/agent/chat",
        duration_ms=duration_ms,
        status_code=status_code,
        cache_hit=False,
        extra={"tool_calls": tool_calls, "gemini_ms": round(gemini_ms, 1)},
    )


# ── Clear ─────────────────────────────────────────────────────────────────────

def clear() -> dict:
    try:
        with _write_lock:
            with sqlite3.connect(str(DB_PATH)) as conn:
                conn.execute("DELETE FROM request_metrics")
                conn.commit()
        return {"status": "cleared"}
    except Exception as e:
        return {"status": "error", "detail": str(e)}


def prune(retention_days: int = RETENTION_DAYS) -> dict:
    """Delete old local metrics so cache.db cannot grow without bound."""
    cutoff = time.time() - max(1, retention_days) * 86400
    with _write_lock:
        with sqlite3.connect(str(DB_PATH)) as conn:
            cursor = conn.execute("DELETE FROM request_metrics WHERE timestamp < ?", (cutoff,))
            conn.commit()
    return {"status": "pruned", "deleted": cursor.rowcount, "retention_days": retention_days}
