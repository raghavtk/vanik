import sqlite3
import time
import threading
from contextvars import ContextVar
from pathlib import Path

DB_PATH = Path(__file__).parent / "cache.db"

_lock = threading.Lock()
_flight_condition = threading.Condition()
_inflight: dict[str, tuple[int, float]] = {}
_FLIGHT_TIMEOUT_SECONDS = 30

# Set to True inside cache.get() when a valid cached value is returned.
# Read by the metrics middleware after the request handler returns.
cache_hit_flag: ContextVar[bool] = ContextVar("cache_hit_flag", default=False)


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS cache (
            key TEXT PRIMARY KEY,
            value TEXT,
            expires_at REAL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS gemini_usage (
            date TEXT PRIMARY KEY,
            count INTEGER
        )
        """
    )
    conn.commit()
    return conn


def get(key: str) -> str | None:
    with _lock:
        conn = _get_conn()
        try:
            now = time.time()
            row = conn.execute(
                "SELECT value, expires_at FROM cache WHERE key = ?", (key,)
            ).fetchone()
            if row is None:
                value = None
            else:
                value, expires_at = row
                if expires_at > now:
                    cache_hit_flag.set(True)
                    return value
                conn.execute("DELETE FROM cache WHERE key = ?", (key,))
                conn.commit()
        finally:
            conn.close()

    # Single-flight cache misses: one thread fetches while peers wait for set().
    thread_id = threading.get_ident()
    with _flight_condition:
        owner = _inflight.get(key)
        if owner and owner[0] != thread_id:
            remaining = _FLIGHT_TIMEOUT_SECONDS - (time.monotonic() - owner[1])
            if remaining > 0:
                _flight_condition.wait_for(lambda: key not in _inflight, timeout=remaining)
                return get(key)
            _inflight.pop(key, None)
        _inflight[key] = (thread_id, time.monotonic())
    return None


def set(key: str, value: str, ttl_seconds: int) -> None:
    with _lock:
        conn = _get_conn()
        try:
            expires_at = time.time() + ttl_seconds
            conn.execute(
                "INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES (?, ?, ?)",
                (key, value, expires_at),
            )
            conn.commit()
        finally:
            conn.close()
    with _flight_condition:
        _inflight.pop(key, None)
        _flight_condition.notify_all()


def invalidate(key: str) -> None:
    with _lock:
        conn = _get_conn()
        try:
            conn.execute("DELETE FROM cache WHERE key = ?", (key,))
            conn.commit()
        finally:
            conn.close()
    with _flight_condition:
        _inflight.pop(key, None)
        _flight_condition.notify_all()


def init_db() -> None:
    """Ensure all tables exist on startup."""
    conn = _get_conn()
    try:
        conn.execute("DELETE FROM cache WHERE expires_at <= ?", (time.time(),))
        conn.commit()
    finally:
        conn.close()
