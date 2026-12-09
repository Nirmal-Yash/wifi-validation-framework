"""Per-user Topology Canvas layout persistence without mutating immutable TopologyRevisions."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import secrets
from typing import Any, Mapping


class UserLayoutError(ValueError):
    """Raised when a per-user topology layout cannot be persisted due to invalid user or revision."""


class UserLayoutNotFound(UserLayoutError):
    """Raised when the referenced topology revision does not exist."""


class UserTopologyLayoutService:
    """Store and reset per-user dragged node positions & viewport overrides for a TopologyRevision."""

    def __init__(self, database: Any) -> None:
        self.database = database

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    def get_layout(self, username: str, topology_revision_id: str) -> dict[str, Any] | None:
        with self.database.connection() as conn:
            row = conn.execute(
                "SELECT * FROM user_topology_layouts WHERE username = ? AND topology_revision_id = ?",
                (str(username), str(topology_revision_id)),
            ).fetchone()
        if row is None:
            return None
        return {
            "layout_id": row["layout_id"],
            "username": row["username"],
            "topology_revision_id": row["topology_revision_id"],
            "positions": json.loads(row["positions_json"] or "{}"),
            "viewport": json.loads(row["viewport_json"] or "{}"),
            "updated_at": row["updated_at"],
        }

    def save_layout(
        self,
        username: str,
        topology_revision_id: str,
        *,
        positions: Mapping[str, Mapping[str, Any]],
        viewport: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        clean_positions: dict[str, dict[str, float]] = {}
        for node_id, coords in (positions or {}).items():
            if not isinstance(coords, Mapping):
                continue
            clean_positions[str(node_id)[:64]] = {
                "x": float(coords.get("x", 0.0)),
                "y": float(coords.get("y", 0.0)),
            }
        clean_viewport = dict(viewport or {})
        now = self._now()
        layout_id = "lay_" + secrets.token_hex(10)
        with self.database.transaction(immediate=True) as conn:
            rev_exists = conn.execute(
                "SELECT 1 FROM topology_revisions WHERE revision_id = ?",
                (str(topology_revision_id),),
            ).fetchone()
            if rev_exists is None:
                raise UserLayoutNotFound(f"Topology revision not found: {topology_revision_id}")
            user_exists = conn.execute(
                "SELECT 1 FROM users WHERE username = ?",
                (str(username),),
            ).fetchone()
            if user_exists is None:
                raise UserLayoutError(f"User account '{username}' does not exist; sign in to save per-user layouts")
            conn.execute(
                """INSERT INTO user_topology_layouts(
                    layout_id, username, topology_revision_id, positions_json, viewport_json, updated_at
                ) VALUES(?,?,?,?,?,?)
                ON CONFLICT(username, topology_revision_id) DO UPDATE SET
                    positions_json = excluded.positions_json,
                    viewport_json = excluded.viewport_json,
                    updated_at = excluded.updated_at""",
                (
                    layout_id,
                    str(username),
                    str(topology_revision_id),
                    json.dumps(clean_positions, sort_keys=True, separators=(",", ":")),
                    json.dumps(clean_viewport, sort_keys=True, separators=(",", ":")),
                    now,
                ),
            )
        return self.get_layout(username, topology_revision_id) or {}

    def reset_layout(self, username: str, topology_revision_id: str) -> dict[str, Any]:
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                "DELETE FROM user_topology_layouts WHERE username = ? AND topology_revision_id = ?",
                (str(username), str(topology_revision_id)),
            )
        return {"reset": True, "username": username, "topology_revision_id": topology_revision_id}

