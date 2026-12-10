"""Feature-flag management for gradual, canary-safe rollout of strict gates."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import re
from typing import Any, Mapping

_FLAG_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{1,63}$")
CONTROLLED_MANDATORY_FLAGS = frozenset({"regression_gate_enforce", "firmware_compat_strict"})

DEFAULT_FLAGS: dict[str, dict[str, Any]] = {
    "regression_gate_enforce": {
        "enabled": False,
        "env_var": "NETREGRESS_FEATURE_REGRESSION_GATE",
        "description": "Block configuration/firmware deployment unless a recent COMPLETED+VALIDATED Run covers the target.",
    },
    "firmware_compat_strict": {
        "enabled": False,
        "env_var": "NETREGRESS_FEATURE_FIRMWARE_COMPAT_STRICT",
        "description": "Block publishing or flashing when compatible_firmware_versions is unset or mismatched.",
    },
    "drift_auto_alert": {
        "enabled": True,
        "env_var": "NETREGRESS_FEATURE_DRIFT_AUTO_ALERT",
        "description": "Automatically record AuditEvents when SECURITY-level observation drift is detected.",
    },
    "physical_workspace_toggle": {
        "enabled": False,
        "env_var": "NETREGRESS_FEATURE_PHYSICAL_WORKSPACE",
        "description": "Enable Packet Tracer style Logical/Physical zone grouping on Topology Studio canvas.",
    },
}


class FeatureFlagError(ValueError):
    """Invalid feature-flag key or configuration."""


class FeatureFlagPolicyError(FeatureFlagError):
    """Raised when a CONTROLLED governance policy locks a mandatory release-gate flag."""


class FeatureFlagService:
    """Resolve global and Project-scoped feature flags with env override support."""

    def __init__(self, database: Any | None = None) -> None:
        self.database = database

    @staticmethod
    def _parse_bool_env(name: str) -> bool | None:
        raw = os.getenv(name)
        if raw is None:
            return None
        normalized = raw.strip().lower()
        if normalized in {"1", "true", "yes", "on", "enforce"}:
            return True
        if normalized in {"0", "false", "no", "off", "warn"}:
            return False
        return None

    def _table_exists(self, connection: Any, table_name: str = "feature_flags") -> bool:
        row = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
            (table_name,),
        ).fetchone()
        return row is not None

    def _is_controlled_project(self, connection: Any, project_id: str | None) -> bool:
        if not project_id or not self._table_exists(connection, "projects"):
            return False
        try:
            row = connection.execute(
                "SELECT governance_mode FROM projects WHERE project_id = ?",
                (project_id,),
            ).fetchone()
            return row is not None and str(row["governance_mode"] or "").upper() == "CONTROLLED"
        except Exception:
            return False

    def _has_active_flag_waiver(self, connection: Any, project_id: str, flag_key: str) -> bool:
        if not self._table_exists(connection, "release_waivers"):
            return False
        now_iso = datetime.now(timezone.utc).isoformat()
        row = connection.execute(
            """SELECT waiver_id FROM release_waivers
               WHERE active = 1 AND issue_code = 'GOVERNANCE_FLAG_WAIVER'
                 AND target_id IN (?, ?)
                 AND (expires_at IS NULL OR expires_at > ?)
               LIMIT 1""",
            (project_id, f"{project_id}:{flag_key}", now_iso),
        ).fetchone()
        return row is not None

    def is_enabled(self, flag_key: str, *, project_id: str | None = None) -> bool:
        key = str(flag_key or "").strip()
        if key not in DEFAULT_FLAGS:
            raise FeatureFlagError(f"unknown feature flag: {flag_key}")
        spec = DEFAULT_FLAGS[key]
        if self.database is not None and project_id and key in CONTROLLED_MANDATORY_FLAGS:
            with self.database.connection() as connection:
                if self._is_controlled_project(connection, project_id):
                    if not self._has_active_flag_waiver(connection, project_id, key):
                        return True

        env_override = self._parse_bool_env(spec["env_var"])
        if env_override is not None:
            return env_override

        if self.database is not None:
            with self.database.connection() as connection:
                if self._table_exists(connection):
                    if project_id:
                        row = connection.execute(
                            "SELECT enabled FROM feature_flags "
                            "WHERE flag_key = ? AND scope_type = 'PROJECT' AND scope_id = ?",
                            (key, project_id),
                        ).fetchone()
                        if row is not None:
                            return bool(row["enabled"])
                    row = connection.execute(
                        "SELECT enabled FROM feature_flags "
                        "WHERE flag_key = ? AND scope_type = 'GLOBAL' AND scope_id = '*'",
                        (key,),
                    ).fetchone()
                    if row is not None:
                        return bool(row["enabled"])
        return bool(spec["enabled"])

    def list_flags(self, *, project_id: str | None = None) -> list[dict[str, Any]]:
        controlled = False
        if self.database is not None and project_id:
            with self.database.connection() as connection:
                controlled = self._is_controlled_project(connection, project_id)
        items: list[dict[str, Any]] = []
        for key in sorted(DEFAULT_FLAGS):
            spec = DEFAULT_FLAGS[key]
            env_override = self._parse_bool_env(spec["env_var"])
            locked = controlled and key in CONTROLLED_MANDATORY_FLAGS
            items.append({
                "flag_key": key,
                "enabled": self.is_enabled(key, project_id=project_id),
                "source": "controlled_policy" if locked else ("env" if env_override is not None else "policy"),
                "locked_by_policy": locked,
                "project_id": project_id,
                "description": spec["description"],
            })
        return items

    def set_flag(
        self,
        flag_key: str,
        *,
        enabled: bool,
        actor: str,
        project_id: str | None = None,
        config: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        key = str(flag_key or "").strip()
        if key not in DEFAULT_FLAGS or not _FLAG_KEY_RE.fullmatch(key):
            raise FeatureFlagError(f"unknown feature flag: {flag_key}")
        if self.database is None:
            raise FeatureFlagError("feature flag persistence requires a configured database")
        clean_actor = str(actor or "").strip()
        if not clean_actor or len(clean_actor) > 128:
            raise FeatureFlagError("actor must be 1 to 128 characters")
        scope_type = "PROJECT" if project_id else "GLOBAL"
        scope_id = str(project_id).strip() if project_id else "*"
        now = datetime.now(timezone.utc).isoformat()
        encoded_cfg = json.dumps(dict(config or {}), sort_keys=True, separators=(",", ":"))
        with self.database.transaction(immediate=True) as connection:
            if not self._table_exists(connection):
                raise FeatureFlagError("feature_flags table is not available in current schema")
            if project_id and key in CONTROLLED_MANDATORY_FLAGS and not enabled:
                if self._is_controlled_project(connection, str(project_id).strip()):
                    raise FeatureFlagPolicyError(
                        f"Flag {key!r} is locked enabled by CONTROLLED project governance; "
                        "issue a time-limited GOVERNANCE_FLAG_WAIVER instead."
                    )
            connection.execute(
                """INSERT INTO feature_flags(
                    flag_key, scope_type, scope_id, enabled, config_json, updated_by, updated_at
                ) VALUES(?,?,?,?,?,?,?)
                ON CONFLICT(flag_key, scope_type, scope_id) DO UPDATE SET
                    enabled = excluded.enabled,
                    config_json = excluded.config_json,
                    updated_by = excluded.updated_by,
                    updated_at = excluded.updated_at""",
                (key, scope_type, scope_id, 1 if enabled else 0, encoded_cfg, clean_actor, now),
            )
        return {
            "flag_key": key,
            "scope_type": scope_type,
            "scope_id": scope_id,
            "enabled": bool(enabled),
            "updated_by": clean_actor,
            "updated_at": now,
        }
