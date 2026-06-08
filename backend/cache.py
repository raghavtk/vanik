import sqlite3
import time
import threading
from pathlib import Path

DB_PATH = Path(__file__).parent / "cache.db"

_lock = threading.Lock()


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
                return None
            value, expires_at = row
            if expires_at > now:
                return value
            conn.execute("DELETE FROM cache WHERE key = ?", (key,))
            conn.commit()
            return None
        finally:
            conn.close()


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


def invalidate(key: str) -> None:
    with _lock:
        conn = _get_conn()
        try:
            conn.execute("DELETE FROM cache WHERE key = ?", (key,))
            conn.commit()
        finally:
            conn.close()


def init_db() -> None:
    """Ensure all tables exist on startup."""
    conn = _get_conn()
    conn.close()
