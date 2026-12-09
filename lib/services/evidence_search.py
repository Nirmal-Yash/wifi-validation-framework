"""Splunk-style correlated FTS5 evidence, audit, drift, and knowledge search."""
from __future__ import annotations

import re
from typing import Any

_QUERY_SAFE = re.compile(r"[^A-Za-z0-9_.\-:/\s]")


class EvidenceSearchError(ValueError):
    """Invalid evidence search request."""


class EvidenceSearchService:
    """Index and search Project-scoped Run, Drift, Audit, and Knowledge records via SQLite FTS5."""

    def __init__(self, database: Any) -> None:
        self.database = database

    def _has_fts(self, connection: Any) -> bool:
        return (
            connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='evidence_fts'"
            ).fetchone()
            is not None
        )

    def rebuild_project_index(self, project_id: str) -> int:
        if not project_id or not str(project_id).strip():
            raise EvidenceSearchError("project_id is required")
        clean_pid = str(project_id).strip()
        indexed = 0
        with self.database.transaction(immediate=True) as connection:
            if not self._has_fts(connection):
                return 0
            connection.execute("DELETE FROM evidence_fts WHERE project_id = ?", (clean_pid,))

            for run in connection.execute(
                "SELECT run_id, display_id, firmware_version, lab_id, lifecycle, outcome, failure_reason "
                "FROM runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 500",
                (clean_pid,),
            ).fetchall():
                body = f"lab={run['lab_id']} firmware={run['firmware_version']} lifecycle={run['lifecycle']} outcome={run['outcome'] or ''} reason={run['failure_reason'] or ''}"
                connection.execute(
                    "INSERT INTO evidence_fts(entity_type, entity_id, project_id, run_id, device_id, title, body) VALUES(?,?,?,?,?,?,?)",
                    ("RUN", run["run_id"], clean_pid, run["run_id"], "", run["display_id"] or run["run_id"], body),
                )
                indexed += 1

            for drift in connection.execute(
                "SELECT drift_id, device_id, severity, status, drift_fields_json FROM drift_records WHERE project_id = ? ORDER BY detected_at DESC LIMIT 500",
                (clean_pid,),
            ).fetchall():
                connection.execute(
                    "INSERT INTO evidence_fts(entity_type, entity_id, project_id, run_id, device_id, title, body) VALUES(?,?,?,?,?,?,?)",
                    ("DRIFT_RECORD", drift["drift_id"], clean_pid, "", drift["device_id"], f"{drift['severity']} drift ({drift['status']})", drift["drift_fields_json"] or ""),
                )
                indexed += 1

            for audit in connection.execute(
                "SELECT audit_id, actor_username, action, resource_type, resource_id, details_json "
                "FROM audit_events WHERE details_json LIKE ? ORDER BY occurred_at DESC LIMIT 500",
                (f"%{clean_pid}%",),
            ).fetchall():
                connection.execute(
                    "INSERT INTO evidence_fts(entity_type, entity_id, project_id, run_id, device_id, title, body) VALUES(?,?,?,?,?,?,?)",
                    ("AUDIT_EVENT", audit["audit_id"], clean_pid, "", "", f"{audit['action']} by {audit['actor_username']}", f"{audit['resource_type']} {audit['resource_id']} {audit['details_json']}"),
                )
                indexed += 1

            for doc in connection.execute(
                """SELECT d.doc_id, d.title, d.device_id, r.content_md
                   FROM project_documents d
                   JOIN project_document_revisions r ON r.doc_id = d.doc_id
                   WHERE d.project_id = ? AND r.status = 'PUBLISHED'
                   ORDER BY r.published_at DESC LIMIT 200""",
                (clean_pid,),
            ).fetchall():
                connection.execute(
                    "INSERT INTO evidence_fts(entity_type, entity_id, project_id, run_id, device_id, title, body) VALUES(?,?,?,?,?,?,?)",
                    ("KNOWLEDGE_DOC", doc["doc_id"], clean_pid, "", doc["device_id"] or "", doc["title"], doc["content_md"]),
                )
                indexed += 1
        return indexed

    def search(self, project_id: str, query_text: str, *, limit: int = 25, reindex: bool = True) -> list[dict[str, Any]]:
        if not project_id or not str(project_id).strip():
            raise EvidenceSearchError("project_id is required")
        raw = str(query_text or "").strip()
        if not raw:
            return []
        terms = [t for t in _QUERY_SAFE.sub(" ", raw).split() if t]
        if not terms:
            return []
        fts_query = " AND ".join(f'"{t}"' for t in terms[:8])
        bounded_limit = max(1, min(int(limit), 100))
        if reindex:
            self.rebuild_project_index(project_id)
        with self.database.connection() as connection:
            if not self._has_fts(connection):
                return []
            rows = connection.execute(
                """SELECT entity_type, entity_id, project_id, run_id, device_id, title,
                          snippet(evidence_fts, 6, '[', ']', '...', 18) AS snippet
                   FROM evidence_fts
                   WHERE project_id = ? AND evidence_fts MATCH ?
                   LIMIT ?""",
                (str(project_id).strip(), fts_query, bounded_limit),
            ).fetchall()
        return [dict(row) for row in rows]
