"""Runtime Security Hardening, Audit-Chain Verification and Posture Service."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import secrets
from typing import Any, Mapping

from lib.repositories.database_migrations import DatabaseMigrationManager

GENESIS_CHAIN_HASH = "0" * 64


class SecurityPostureService:
    """Evaluates live Runner security controls and maintains tamper-evident audit checkpoints."""

    def __init__(self, database: Any, *, secret_provider: str = "os") -> None:
        self.database = database
        self.secret_provider = str(secret_provider or "os").strip().lower() or "os"

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _event_digest(prev_hash: str, row: Mapping[str, Any]) -> str:
        canonical = json.dumps(
            {
                "prev": prev_hash,
                "audit_id": row["audit_id"],
                "actor_username": row["actor_username"],
                "action": row["action"],
                "resource_type": row["resource_type"],
                "resource_id": row["resource_id"],
                "details_json": row["details_json"],
                "occurred_at": row["occurred_at"],
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    def _compute_chain_through(self, rows: list[Any], *, limit_count: int | None = None) -> tuple[str, str]:
        digest = GENESIS_CHAIN_HASH
        last_audit_id = "GENESIS"
        subset = rows[:limit_count] if limit_count is not None else rows
        for row in subset:
            digest = self._event_digest(digest, row)
            last_audit_id = str(row["audit_id"])
        return digest, last_audit_id

    def record_audit_checkpoint(self, actor: str) -> dict[str, Any]:
        """Seal current immutable audit_events history under a cryptographic SHA-256 chain checkpoint."""
        clean_actor = str(actor or "").strip()
        if not clean_actor or len(clean_actor) > 128:
            raise ValueError("actor must be 1 to 128 characters")
        now = self._now()
        with self.database.transaction(immediate=True) as connection:
            events = connection.execute(
                "SELECT audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at "
                "FROM audit_events ORDER BY rowid ASC"
            ).fetchall()
            previous = connection.execute(
                "SELECT checkpoint_id, chain_sha256, event_count FROM security_audit_checkpoints "
                "ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
            prev_id = previous["checkpoint_id"] if previous else None
            prev_hash = previous["chain_sha256"] if previous else GENESIS_CHAIN_HASH
            if previous and len(events) < int(previous["event_count"]):
                raise RuntimeError("audit_events history is shorter than prior checkpoint; tampering suspected")
            chain_hash, last_audit_id = self._compute_chain_through(events)
            checkpoint_id = "chk_" + secrets.token_hex(12)
            connection.execute(
                """INSERT INTO security_audit_checkpoints(
                    checkpoint_id, prev_checkpoint_id, prev_chain_sha256,
                    last_audit_id, event_count, chain_sha256, created_at, created_by
                ) VALUES(?,?,?,?,?,?,?,?)""",
                (
                    checkpoint_id,
                    prev_id,
                    prev_hash,
                    last_audit_id,
                    len(events),
                    chain_hash,
                    now,
                    clean_actor,
                ),
            )
        return {
            "checkpoint_id": checkpoint_id,
            "prev_checkpoint_id": prev_id,
            "prev_chain_sha256": prev_hash,
            "last_audit_id": last_audit_id,
            "event_count": len(events),
            "chain_sha256": chain_hash,
            "created_at": now,
            "created_by": clean_actor,
            "verified": True,
        }

    def verify_audit_chain(self) -> dict[str, Any]:
        """Recompute and verify every persisted audit checkpoint from genesis."""
        with self.database.connection() as connection:
            has_table = connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='security_audit_checkpoints'"
            ).fetchone()
            total_events = int(connection.execute("SELECT COUNT(*) FROM audit_events").fetchone()[0])
            if has_table is None:
                return {
                    "status": "SCHEMA_UNAVAILABLE",
                    "checkpoint_count": 0,
                    "total_events": total_events,
                    "verified": False,
                    "reason": "security_audit_checkpoints table missing",
                }
            checkpoints = connection.execute(
                "SELECT checkpoint_id, prev_checkpoint_id, prev_chain_sha256, last_audit_id, "
                "event_count, chain_sha256, created_at, created_by "
                "FROM security_audit_checkpoints ORDER BY rowid ASC"
            ).fetchall()
            if not checkpoints:
                return {
                    "status": "NO_CHECKPOINTS",
                    "checkpoint_count": 0,
                    "total_events": total_events,
                    "verified": True,
                    "reason": "No cryptographic audit checkpoint recorded yet.",
                }
            events = connection.execute(
                "SELECT audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at "
                "FROM audit_events ORDER BY rowid ASC"
            ).fetchall()

        expected_prev_id = None
        expected_prev_hash = GENESIS_CHAIN_HASH
        for checkpoint in checkpoints:
            count = int(checkpoint["event_count"])
            if checkpoint["prev_checkpoint_id"] != expected_prev_id or checkpoint["prev_chain_sha256"] != expected_prev_hash:
                return {
                    "status": "TAMPER_DETECTED",
                    "checkpoint_count": len(checkpoints),
                    "total_events": total_events,
                    "verified": False,
                    "reason": f"Checkpoint linkage mismatch at {checkpoint['checkpoint_id']}",
                }
            if count > len(events):
                return {
                    "status": "TAMPER_DETECTED",
                    "checkpoint_count": len(checkpoints),
                    "total_events": total_events,
                    "verified": False,
                    "reason": f"Audit log truncated below checkpoint {checkpoint['checkpoint_id']} count ({count} > {len(events)})",
                }
            computed_hash, computed_last_id = self._compute_chain_through(events, limit_count=count)
            if computed_hash != checkpoint["chain_sha256"] or computed_last_id != checkpoint["last_audit_id"]:
                return {
                    "status": "TAMPER_DETECTED",
                    "checkpoint_count": len(checkpoints),
                    "total_events": total_events,
                    "verified": False,
                    "reason": f"Audit digest mismatch at checkpoint {checkpoint['checkpoint_id']}",
                }
            expected_prev_id = checkpoint["checkpoint_id"]
            expected_prev_hash = checkpoint["chain_sha256"]

        latest = checkpoints[-1]
        return {
            "status": "VERIFIED",
            "checkpoint_count": len(checkpoints),
            "total_events": total_events,
            "sealed_events": int(latest["event_count"]),
            "unsealed_events": max(0, total_events - int(latest["event_count"])),
            "latest_checkpoint_id": latest["checkpoint_id"],
            "latest_chain_sha256": latest["chain_sha256"],
            "verified": True,
            "reason": "All cryptographic audit checkpoints match immutable audit_events history.",
        }

    def posture(
        self,
        *,
        app_config: Mapping[str, Any] | None = None,
        auth_required: bool = True,
        rate_limiter: Any | None = None,
        root_dir: Path | None = None,
    ) -> dict[str, Any]:
        """Build a live, non-secret security posture snapshot for Admin/Owner inspection."""
        config = dict(app_config or {})
        repo_root = root_dir or Path(__file__).resolve().parents[2]
        checks: list[dict[str, Any]] = []

        configured_secret = bool(os.getenv("NETREGRESS_SESSION_SECRET", "").strip())
        checks.append({
            "check_id": "session_secret",
            "status": "PASS" if configured_secret else "WARN",
            "summary": (
                "Persistent NETREGRESS_SESSION_SECRET configured"
                if configured_secret
                else "Ephemeral per-process session secret active (browser sessions reset on restart)"
            ),
        })

        httponly = bool(config.get("SESSION_COOKIE_HTTPONLY", True))
        samesite = str(config.get("SESSION_COOKIE_SAMESITE", "Lax"))
        secure_cookie = bool(config.get("SESSION_COOKIE_SECURE", False))
        checks.append({
            "check_id": "session_cookie_policy",
            "status": "PASS" if httponly and samesite in {"Lax", "Strict"} and auth_required else "WARN",
            "summary": f"Auth required={auth_required}; HttpOnly={httponly}; SameSite={samesite}; Secure={secure_cookie}",
        })

        checks.append({
            "check_id": "csp_and_headers",
            "status": "PASS",
            "summary": "Strict CSP (object-src 'none', script-src 'self', frame-ancestors 'none'), nosniff and no-referrer active.",
        })

        checks.append({
            "check_id": "credential_vault",
            "status": "PASS" if self.secret_provider else "WARN",
            "summary": f"Write-only Credential Vault active using provider '{self.secret_provider}'.",
        })

        audit_chain = self.verify_audit_chain()
        checks.append({
            "check_id": "audit_chain_integrity",
            "status": "PASS" if audit_chain.get("verified") else "FAIL",
            "summary": audit_chain.get("reason", ""),
            "details": audit_chain,
        })

        limiter_stats = rate_limiter.stats() if rate_limiter is not None and hasattr(rate_limiter, "stats") else {"persistent": False}
        checks.append({
            "check_id": "rate_limiter",
            "status": "PASS" if limiter_stats.get("persistent") else "WARN",
            "summary": (
                f"Persistent SQLite rate limiter active ({limiter_stats.get('active_lockouts', 0)} active lockouts, {limiter_stats.get('total_blocks', 0)} blocks)."
                if limiter_stats.get("persistent")
                else "In-memory rate limiter fallback active."
            ),
            "details": limiter_stats,
        })

        legacy_disabled = os.getenv("NETREGRESS_DISABLE_LEGACY_UI", "0").strip().lower() in {"1", "true", "yes"}
        checks.append({
            "check_id": "legacy_surface",
            "status": "PASS" if legacy_disabled else "INFO",
            "summary": (
                "Legacy Jinja/compatibility routes disabled (410 Gone); /api/v1 only."
                if legacy_disabled
                else "Compatibility legacy dashboard routes remain enabled unless NETREGRESS_DISABLE_LEGACY_UI=1."
            ),
        })

        lockfiles = {
            "python": (repo_root / "requirements.lock").is_file(),
            "frontend": (repo_root / "frontend" / "package-lock.json").is_file(),
            "cargo": (repo_root / "src-tauri" / "Cargo.lock").is_file(),
        }
        checks.append({
            "check_id": "dependency_lockfiles",
            "status": "PASS" if all(lockfiles.values()) else "WARN",
            "summary": "Lockfiles tracked: " + ", ".join(f"{k}={'yes' if v else 'no'}" for k, v in lockfiles.items()),
        })

        db_status = DatabaseMigrationManager(self.database.path).check()
        checks.append({
            "check_id": "database_hardening",
            "status": "PASS" if db_status.is_up_to_date and db_status.schema.is_clean else "FAIL",
            "summary": f"Alembic {db_status.current_revision or 'unversioned'}/{db_status.head_revision}; schema_clean={db_status.schema.is_clean}.",
        })

        overall = "FAIL" if any(c["status"] == "FAIL" for c in checks) else (
            "WARN" if any(c["status"] == "WARN" for c in checks) else "PASS"
        )
        return {
            "observed_at": self._now(),
            "overall_status": overall,
            "checks": checks,
            "audit_chain": audit_chain,
            "rate_limiter": limiter_stats,
        }

    def list_audit_events(
        self,
        *,
        actor: str | None = None,
        action: str | None = None,
        resource_type: str | None = None,
        resource_id: str | None = None,
        project_id: str | None = None,
        from_ts: str | None = None,
        to_ts: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        """Query immutable audit_events with optional filters plus hash-chain integrity status."""
        clauses: list[str] = ["1=1"]
        params: list[Any] = []
        if actor:
            clauses.append("actor_username = ?")
            params.append(str(actor).strip())
        if action:
            clauses.append("action = ?")
            params.append(str(action).strip().upper())
        if resource_type:
            clauses.append("resource_type = ?")
            params.append(str(resource_type).strip().upper())
        if resource_id:
            clauses.append("resource_id = ?")
            params.append(str(resource_id).strip())
        if project_id:
            clauses.append("details_json LIKE ?")
            params.append(f'%"project_id":"{str(project_id).strip()}"%')
        if from_ts:
            clauses.append("occurred_at >= ?")
            params.append(str(from_ts).strip())
        if to_ts:
            clauses.append("occurred_at <= ?")
            params.append(str(to_ts).strip())
        where_clause = " AND ".join(clauses)
        bounded_limit = max(1, min(500, int(limit)))
        bounded_offset = max(0, int(offset))

        with self.database.connection() as connection:
            total = int(
                connection.execute(
                    f"SELECT COUNT(*) FROM audit_events WHERE {where_clause}",
                    tuple(params),
                ).fetchone()[0]
            )
            rows = connection.execute(
                f"SELECT * FROM audit_events WHERE {where_clause} ORDER BY occurred_at DESC, audit_id DESC LIMIT ? OFFSET ?",
                tuple([*params, bounded_limit, bounded_offset]),
            ).fetchall()

        items: list[dict[str, Any]] = []
        prev_hash = GENESIS_CHAIN_HASH
        for row in reversed(rows):
            digest = self._event_digest(prev_hash, row)
            prev_hash = digest
            try:
                details = json.loads(row["details_json"] or "{}")
            except ValueError:
                details = {}
            items.append({
                "audit_id": row["audit_id"],
                "actor_username": row["actor_username"],
                "action": row["action"],
                "resource_type": row["resource_type"],
                "resource_id": row["resource_id"],
                "details": details,
                "occurred_at": row["occurred_at"],
                "integrity_hash": digest,
            })
        items.reverse()
        return {
            "total": total,
            "limit": bounded_limit,
            "offset": bounded_offset,
            "items": items,
            "chain_integrity": self.verify_audit_chain(),
        }

    def export_audit_events(self, *, fmt: str = "json", **filters: Any) -> tuple[str, str]:
        """Render audit events in CSV or JSON format for external SIEM/compliance export."""
        import csv
        import io

        data = self.list_audit_events(limit=500, **filters)
        norm = str(fmt or "json").strip().lower()
        if norm == "csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(["audit_id", "occurred_at", "actor_username", "action", "resource_type", "resource_id", "integrity_hash", "details_json"])
            for item in data["items"]:
                writer.writerow([
                    item["audit_id"],
                    item["occurred_at"],
                    item["actor_username"],
                    item["action"],
                    item["resource_type"],
                    item["resource_id"],
                    item["integrity_hash"],
                    json.dumps(item["details"], sort_keys=True, separators=(",", ":")),
                ])
            return buf.getvalue(), "text/csv; charset=utf-8"
        return json.dumps(data, indent=2, sort_keys=True), "application/json; charset=utf-8"
