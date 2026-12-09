from __future__ import annotations
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import socket
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

_IDEMPOTENCY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$")

class RequestSecurityError(ValueError):
    pass

@dataclass(frozen=True, slots=True)
class IdempotencyRecord:
    scope: str
    key: str
    request_sha256: str
    response: dict[str, Any]
    status_code: int
    expires_at: datetime

class IdempotencyStore:
    """Durable replay/idempotency cache for state-changing requests."""
    def __init__(self, database: Any, *, ttl_seconds: int = 3600):
        self.database = database
        self.ttl_seconds = max(60, ttl_seconds)
        self._ensure_table()

    def _ensure_table(self) -> None:
        with self.database.connection() as connection:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS api_idempotency (
                    scope TEXT NOT NULL,
                    idempotency_key TEXT NOT NULL,
                    request_sha256 TEXT NOT NULL DEFAULT '',
                    response_json TEXT NOT NULL,
                    status_code INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    PRIMARY KEY(scope, idempotency_key)
                )"""
            )
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(api_idempotency)").fetchall()}
            if "request_sha256" not in columns:
                connection.execute("ALTER TABLE api_idempotency ADD COLUMN request_sha256 TEXT NOT NULL DEFAULT ''")
            connection.commit()

    @staticmethod
    def validate_key(value: str) -> str:
        key = str(value or "").strip()
        if not _IDEMPOTENCY_RE.fullmatch(key):
            raise RequestSecurityError(
                "Idempotency-Key must be 8-128 characters and use only A-Z, a-z, 0-9, '.', '_' , ':' or '-'."
            )
        return key

    def get(self, scope: str, key: str, request_sha256: str | None = None) -> IdempotencyRecord | None:
        now = datetime.now(timezone.utc)
        with self.database.connection() as connection:
            connection.execute("DELETE FROM api_idempotency WHERE expires_at <= ?", (now.isoformat(),))
            row = connection.execute(
                "SELECT * FROM api_idempotency WHERE scope = ? AND idempotency_key = ?",
                (scope, key),
            ).fetchone()
        if not row:
            return None
        stored_hash = row["request_sha256"] or ""
        if request_sha256 is not None and stored_hash and not hmac.compare_digest(stored_hash, request_sha256):
            raise RequestSecurityError("Idempotency-Key was already used for a different request")
        return IdempotencyRecord(
            scope, key, stored_hash, json.loads(row["response_json"]),
            int(row["status_code"]), datetime.fromisoformat(row["expires_at"])
        )

    def put(self, scope: str, key: str, request_sha256: str, response: dict[str, Any], status_code: int) -> IdempotencyRecord:
        now = datetime.now(timezone.utc)
        expires = now + timedelta(seconds=self.ttl_seconds)
        with self.database.connection() as connection:
            connection.execute(
                """INSERT OR IGNORE INTO api_idempotency(
                    scope,idempotency_key,request_sha256,response_json,status_code,created_at,expires_at
                ) VALUES (?,?,?,?,?,?,?)""",
                (
                    scope, key, request_sha256,
                    json.dumps(response, sort_keys=True, separators=(",", ":")),
                    status_code, now.isoformat(), expires.isoformat(),
                ),
            )
            connection.commit()
        stored = self.get(scope, key, request_sha256)
        assert stored is not None
        return stored

class CsrfService:
    @staticmethod
    def token(session: Any) -> str:
        current = session.get("netregress_csrf")
        if not current:
            current = secrets.token_urlsafe(32)
            session["netregress_csrf"] = current
        return current

    @staticmethod
    def validate(session: Any, supplied: str | None) -> bool:
        expected = session.get("netregress_csrf")
        return bool(expected and supplied and hmac.compare_digest(expected, supplied))

def apply_security_headers(response: Any, *, no_store: bool = False, hsts: bool = False) -> Any:
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
        "object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    )
    if no_store:
        response.headers.setdefault("Cache-Control", "no-store")
    if hsts:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


_SECRET_SCRUB_PATTERNS = (
    re.compile(r"(?i)(authorization\s*[:=]\s*(?:bearer|basic)\s+)[^\s,;\"']+"),
    re.compile(r"(?i)((?:password|passwd|secret|token|api[-_ ]?key|psk)\s*[=:]\s*)[^\s,;\"']+"),
    re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"),
)


def scrub_secrets(value: object, *, extra_secrets: tuple[str, ...] = ()) -> str:
    """Redact credential tokens, passwords and PEM private keys from text outputs."""
    text = str(value or "")
    for raw in extra_secrets:
        if raw and len(raw) >= 4:
            text = text.replace(raw, "[redacted]")
    for index, pattern in enumerate(_SECRET_SCRUB_PATTERNS):
        if index == 2:
            text = pattern.sub("[redacted-private-key]", text)
        else:
            text = pattern.sub(r"\1[redacted]", text)
    return text


class LoginRateLimiter:
    """Sliding-window authentication rate limiter with optional SQLite persistence."""

    def __init__(self, *, window_seconds: int = 60, max_attempts: int = 8, database: Any | None = None):
        if window_seconds < 1 or max_attempts < 1:
            raise ValueError("rate-limit window and attempt count must be positive")
        self.window_seconds = window_seconds
        self.max_attempts = max_attempts
        self.database = database
        self._attempts: dict[str, list[float]] = {}
        self._blocks: int = 0

    def _has_persistent_table(self, connection: Any) -> bool:
        row = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='auth_rate_limits'"
        ).fetchone()
        return row is not None

    def allow(self, key: str, now: float | None = None) -> bool:
        import time

        if self.database is not None and now is None:
            current_epoch = time.time()
            cutoff = current_epoch - self.window_seconds
            now_iso = datetime.fromtimestamp(current_epoch, timezone.utc).isoformat()
            try:
                with self.database.transaction(immediate=True) as connection:
                    if not self._has_persistent_table(connection):
                        raise LookupError("auth_rate_limits table not present")
                    row = connection.execute(
                        "SELECT attempts_json, block_count FROM auth_rate_limits WHERE rate_key = ?",
                        (key,),
                    ).fetchone()
                    attempts = [
                        float(item)
                        for item in (json.loads(row["attempts_json"]) if row else [])
                        if cutoff < float(item) <= current_epoch + 1.0
                    ]
                    block_count = int(row["block_count"]) if row else 0
                    if len(attempts) >= self.max_attempts:
                        block_count += 1
                        blocked_until = datetime.fromtimestamp(
                            attempts[0] + self.window_seconds, timezone.utc
                        ).isoformat()
                        connection.execute(
                            """INSERT INTO auth_rate_limits(rate_key, attempts_json, blocked_until, block_count, updated_at)
                            VALUES(?,?,?,?,?)
                            ON CONFLICT(rate_key) DO UPDATE SET
                                attempts_json=excluded.attempts_json,
                                blocked_until=excluded.blocked_until,
                                block_count=excluded.block_count,
                                updated_at=excluded.updated_at""",
                            (key, json.dumps(attempts), blocked_until, block_count, now_iso),
                        )
                        self._blocks += 1
                        return False
                    attempts.append(current_epoch)
                    connection.execute(
                        """INSERT INTO auth_rate_limits(rate_key, attempts_json, blocked_until, block_count, updated_at)
                        VALUES(?,?,?,?,?)
                        ON CONFLICT(rate_key) DO UPDATE SET
                            attempts_json=excluded.attempts_json,
                            blocked_until=NULL,
                            block_count=excluded.block_count,
                            updated_at=excluded.updated_at""",
                        (key, json.dumps(attempts), None, block_count, now_iso),
                    )
                    return True
            except LookupError:
                pass

        current = now if now is not None else time.monotonic()
        recent = [item for item in self._attempts.get(key, []) if 0 <= current - item < self.window_seconds]
        if len(recent) >= self.max_attempts:
            self._attempts[key] = recent
            self._blocks += 1
            return False
        recent.append(current)
        self._attempts[key] = recent
        if len(self._attempts) > 2048:
            self._attempts = {
                k: v for k, v in self._attempts.items()
                if v and 0 <= current - v[-1] < self.window_seconds
            }
        return True

    def stats(self) -> dict[str, Any]:
        if self.database is not None:
            try:
                now_iso = datetime.now(timezone.utc).isoformat()
                with self.database.connection() as connection:
                    if self._has_persistent_table(connection):
                        tracked = int(connection.execute("SELECT COUNT(*) FROM auth_rate_limits").fetchone()[0])
                        active_lockouts = int(
                            connection.execute(
                                "SELECT COUNT(*) FROM auth_rate_limits WHERE blocked_until IS NOT NULL AND blocked_until > ?",
                                (now_iso,),
                            ).fetchone()[0]
                        )
                        total_blocks = int(
                            connection.execute("SELECT COALESCE(SUM(block_count), 0) FROM auth_rate_limits").fetchone()[0]
                        )
                        return {
                            "persistent": True,
                            "tracked_keys": tracked,
                            "active_lockouts": active_lockouts,
                            "total_blocks": total_blocks,
                        }
            except Exception:
                pass
        return {"persistent": False, "tracked_keys": len(self._attempts), "active_lockouts": 0, "total_blocks": self._blocks}


class WriteRateLimiter(LoginRateLimiter):
    """Persistent sliding-window rate limiter for API write mutations."""

    def __init__(self, max_attempts: int = 120, window_seconds: int = 60, *, database: Any | None = None):
        super().__init__(max_attempts=max_attempts, window_seconds=window_seconds, database=database)

    def check_mutation(self, scope: str, actor: str, remote_addr: str) -> bool:
        key = f"write:{scope}:{actor or 'anon'}:{remote_addr or 'local'}"
        return self.allow(key)

def validate_https_endpoint(url: str) -> str:
    """Accept only HTTPS endpoints whose complete DNS answer set is globally routable."""
    try:
        parsed = urlparse(str(url))
        host = parsed.hostname
        # Accessing .port validates malformed and out-of-range port notation.
        port = parsed.port or 443
    except ValueError as exc:
        raise RequestSecurityError("outbound endpoint URL is malformed") from exc
    if parsed.scheme.lower() != "https" or not host or parsed.username or parsed.password:
        raise RequestSecurityError("outbound endpoint must be an HTTPS URL without embedded credentials")
    if parsed.fragment:
        raise RequestSecurityError("outbound endpoint must not contain a URL fragment")
    try:
        answers = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError) as exc:
        raise RequestSecurityError("outbound endpoint hostname cannot be resolved") from exc
    addresses = {item[4][0] for item in answers if item and item[4]}
    if not addresses:
        raise RequestSecurityError("outbound endpoint hostname has no usable address")
    try:
        non_global = [address for address in addresses if not ipaddress.ip_address(address).is_global]
    except ValueError as exc:
        raise RequestSecurityError("outbound endpoint resolved to an invalid IP address") from exc
    if non_global:
        raise RequestSecurityError("outbound endpoint resolves to a non-public IP address")
    return parsed.geturl()

def resolve_confined_path(path: str | Path, root: str | Path) -> Path:
    candidate = Path(path).expanduser().resolve()
    base = Path(root).expanduser().resolve()
    try:
        candidate.relative_to(base)
    except ValueError as exc:
        raise RequestSecurityError("path is outside the configured security boundary") from exc
    return candidate
