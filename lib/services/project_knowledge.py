"""Versioned Project & Topology Knowledge Vault with staleness detection and onboarding."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import re
import secrets
from typing import Any, Mapping

from lib.services.api_security import scrub_secrets

_DOC_TYPES = frozenset({
    "ARCHITECTURE_OVERVIEW",
    "ADR",
    "RUNBOOK",
    "NEW_JOINER_PLAYBOOK",
    "INCIDENT_POSTMORTEM",
})
_ADR_STATUSES = frozenset({"PROPOSED", "ACCEPTED", "DEPRECATED", "SUPERSEDED"})
_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,79}$")


class ProjectKnowledgeError(ValueError):
    """Invalid document or revision payload."""


class ProjectKnowledgeNotFound(LookupError):
    """Document or revision was not found in scope."""


class ProjectKnowledgeConflict(ProjectKnowledgeError):
    """Invalid lifecycle transition on a Knowledge Vault document."""


class ProjectKnowledgeService:
    """Manage Project/Topology Markdown docs, ADRs, Runbooks, and New-Joiner checklists."""

    def __init__(self, database: Any) -> None:
        self.database = database

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _text(value: object, field: str, *, required: bool = True, maximum: int = 200) -> str | None:
        if value is None and not required:
            return None
        if not isinstance(value, str):
            raise ProjectKnowledgeError(f"{field} must be a string")
        cleaned = value.strip()
        if (required and not cleaned) or len(cleaned) > maximum:
            raise ProjectKnowledgeError(f"{field} must contain 1 to {maximum} characters")
        return cleaned or None

    def _latest_published_topology_hash(self, connection: Any, topology_profile_id: str | None) -> str | None:
        if not topology_profile_id:
            return None
        row = connection.execute(
            "SELECT content_sha256 FROM topology_revisions "
            "WHERE profile_id = ? AND status = 'PUBLISHED' ORDER BY revision_number DESC LIMIT 1",
            (topology_profile_id,),
        ).fetchone()
        return row["content_sha256"] if row else None

    def _index_fts(self, connection: Any, doc: Mapping[str, Any], rev: Mapping[str, Any]) -> None:
        table = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='evidence_fts'"
        ).fetchone()
        if table is None:
            return
        connection.execute(
            "DELETE FROM evidence_fts WHERE entity_type = 'KNOWLEDGE_DOC' AND entity_id = ?",
            (doc["doc_id"],),
        )
        connection.execute(
            "INSERT INTO evidence_fts(entity_type, entity_id, project_id, run_id, device_id, title, body) "
            "VALUES(?,?,?,?,?,?,?)",
            (
                "KNOWLEDGE_DOC",
                doc["doc_id"],
                doc["project_id"],
                "",
                doc.get("device_id") or "",
                doc["title"],
                rev["content_md"],
            ),
        )

    def create_document(self, payload: Mapping[str, Any], *, actor: str) -> dict[str, Any]:
        project_id = self._text(payload.get("project_id"), "project_id", maximum=128)
        title = self._text(payload.get("title"), "title", maximum=200)
        slug = str(payload.get("slug") or "").strip().lower()
        if not _SLUG_RE.fullmatch(slug):
            raise ProjectKnowledgeError("slug must match ^[a-z0-9][a-z0-9-]{1,79}$")
        doc_type = str(payload.get("doc_type") or "").strip().upper()
        if doc_type not in _DOC_TYPES:
            raise ProjectKnowledgeError("doc_type must be one of: " + ", ".join(sorted(_DOC_TYPES)))
        topo_id = self._text(payload.get("topology_profile_id"), "topology_profile_id", required=False, maximum=128)
        device_id = self._text(payload.get("device_id"), "device_id", required=False, maximum=128)
        clean_actor = self._text(actor, "actor", maximum=128)
        doc_id = "doc_" + secrets.token_hex(12)
        now = self._now()

        with self.database.transaction(immediate=True) as connection:
            proj = connection.execute(
                "SELECT project_id FROM projects WHERE project_id = ? AND status = 'ACTIVE'",
                (project_id,),
            ).fetchone()
            if proj is None:
                raise ProjectKnowledgeNotFound("Active Project not found")
            try:
                connection.execute(
                    """INSERT INTO project_documents(
                        doc_id, project_id, topology_profile_id, device_id, doc_type,
                        slug, title, status, created_at, created_by, updated_at
                    ) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                    (doc_id, project_id, topo_id, device_id, doc_type, slug, title, "ACTIVE", now, clean_actor, now),
                )
            except Exception as exc:
                if "UNIQUE constraint failed" in str(exc):
                    raise ProjectKnowledgeConflict("A knowledge document with this slug already exists in the Project") from exc
                raise
        return self.get_document(doc_id)

    def add_revision(
        self,
        doc_id: str,
        *,
        content_md: str,
        actor: str,
        adr_status: str | None = None,
        linked_topology_sha256: str | None = None,
        linked_intent_sha256: str | None = None,
    ) -> dict[str, Any]:
        if not isinstance(content_md, str) or not content_md.strip():
            raise ProjectKnowledgeError("content_md must not be empty")
        if len(content_md.encode("utf-8")) > 256 * 1024:
            raise ProjectKnowledgeError("content_md exceeds 256 KiB limit")
        clean_md = scrub_secrets(content_md)
        digest = hashlib.sha256(clean_md.encode("utf-8")).hexdigest()
        norm_adr = None
        if adr_status is not None:
            norm_adr = str(adr_status).strip().upper()
            if norm_adr not in _ADR_STATUSES:
                raise ProjectKnowledgeError("invalid adr_status")
        clean_actor = self._text(actor, "actor", maximum=128)
        now = self._now()
        rev_id = "drev_" + secrets.token_hex(12)

        with self.database.transaction(immediate=True) as connection:
            doc = connection.execute("SELECT * FROM project_documents WHERE doc_id = ?", (doc_id,)).fetchone()
            if doc is None:
                raise ProjectKnowledgeNotFound(f"Knowledge document not found: {doc_id}")
            latest = connection.execute(
                "SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM project_document_revisions WHERE doc_id = ?",
                (doc_id,),
            ).fetchone()
            next_num = int(latest["max_rev"]) + 1
            connection.execute(
                """INSERT INTO project_document_revisions(
                    revision_id, doc_id, revision_number, content_md, content_sha256,
                    adr_status, linked_topology_sha256, linked_intent_sha256, status,
                    created_at, created_by
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    rev_id, doc_id, next_num, clean_md, digest,
                    norm_adr, linked_topology_sha256, linked_intent_sha256, "DRAFT",
                    now, clean_actor,
                ),
            )
            connection.execute(
                "UPDATE project_documents SET updated_at = ? WHERE doc_id = ?",
                (now, doc_id),
            )
        return self.get_revision(rev_id)

    def publish_revision(self, doc_id: str, revision_id: str, *, actor: str) -> dict[str, Any]:
        clean_actor = self._text(actor, "actor", maximum=128)
        now = self._now()
        with self.database.transaction(immediate=True) as connection:
            doc = connection.execute("SELECT * FROM project_documents WHERE doc_id = ?", (doc_id,)).fetchone()
            rev = connection.execute(
                "SELECT * FROM project_document_revisions WHERE doc_id = ? AND revision_id = ?",
                (doc_id, revision_id),
            ).fetchone()
            if doc is None or rev is None:
                raise ProjectKnowledgeNotFound("Knowledge document or revision not found")
            if rev["status"] == "PUBLISHED":
                raise ProjectKnowledgeConflict("Revision is already published")
            connection.execute(
                """UPDATE project_document_revisions
                   SET status = 'PUBLISHED', published_at = ?, published_by = ?
                   WHERE revision_id = ? AND status = 'DRAFT'""",
                (now, clean_actor, revision_id),
            )
            self._index_fts(connection, dict(doc), dict(rev))
        return self.get_revision(revision_id)

    def get_revision(self, revision_id: str) -> dict[str, Any]:
        with self.database.connection() as connection:
            row = connection.execute(
                "SELECT * FROM project_document_revisions WHERE revision_id = ?",
                (revision_id,),
            ).fetchone()
        if row is None:
            raise ProjectKnowledgeNotFound(f"Knowledge revision not found: {revision_id}")
        return dict(row)

    def get_document(self, doc_id: str) -> dict[str, Any]:
        with self.database.connection() as connection:
            doc = connection.execute("SELECT * FROM project_documents WHERE doc_id = ?", (doc_id,)).fetchone()
            if doc is None:
                raise ProjectKnowledgeNotFound(f"Knowledge document not found: {doc_id}")
            revs = connection.execute(
                "SELECT * FROM project_document_revisions WHERE doc_id = ? ORDER BY revision_number DESC",
                (doc_id,),
            ).fetchall()
            latest_topo_sha = self._latest_published_topology_hash(connection, doc["topology_profile_id"])
        data = dict(doc)
        rev_list = [dict(r) for r in revs]
        latest = rev_list[0] if rev_list else None
        stale = bool(
            latest
            and latest.get("linked_topology_sha256")
            and latest_topo_sha
            and latest["linked_topology_sha256"] != latest_topo_sha
        )
        data["revisions"] = rev_list
        data["latest_revision"] = latest
        data["stale"] = stale
        data["latest_topology_sha256"] = latest_topo_sha
        return data

    def list_documents(
        self,
        project_id: str,
        *,
        topology_profile_id: str | None = None,
        doc_type: str | None = None,
    ) -> list[dict[str, Any]]:
        clauses = ["project_id = ?"]
        params: list[Any] = [project_id]
        if topology_profile_id:
            clauses.append("topology_profile_id = ?")
            params.append(topology_profile_id)
        if doc_type:
            dt = str(doc_type).strip().upper()
            if dt not in _DOC_TYPES:
                raise ProjectKnowledgeError("invalid doc_type")
            clauses.append("doc_type = ?")
            params.append(dt)
        where_clause = " AND ".join(clauses)
        with self.database.connection() as connection:
            rows = connection.execute(
                f"SELECT doc_id FROM project_documents WHERE {where_clause} ORDER BY updated_at DESC LIMIT 200",
                tuple(params),
            ).fetchall()
        return [self.get_document(row["doc_id"]) for row in rows]

    def onboarding_checklist(self, project_id: str) -> dict[str, Any]:
        """Return live Project onboarding progress for new joiners (Project -> Topology -> Devices -> Run -> Docs)."""
        with self.database.connection() as connection:
            proj = connection.execute(
                "SELECT project_id, name FROM projects WHERE project_id = ?",
                (project_id,),
            ).fetchone()
            if proj is None:
                raise ProjectKnowledgeNotFound(f"Project not found: {project_id}")
            labs = connection.execute(
                "SELECT COUNT(*) FROM labs WHERE project_id = ? AND status = 'ACTIVE'",
                (project_id,),
            ).fetchone()[0]
            topos = connection.execute(
                "SELECT COUNT(*) FROM topology_revisions r JOIN topology_profiles p ON p.profile_id = r.profile_id "
                "WHERE p.project_id = ? AND r.status = 'PUBLISHED'",
                (project_id,),
            ).fetchone()[0]
            devs = connection.execute(
                "SELECT COUNT(*) FROM devices WHERE project_id = ? AND status = 'ACTIVE'",
                (project_id,),
            ).fetchone()[0]
            runs = connection.execute(
                "SELECT COUNT(*) FROM runs WHERE project_id = ? AND lifecycle = 'COMPLETED' AND outcome = 'VALIDATED'",
                (project_id,),
            ).fetchone()[0]
            docs = connection.execute(
                "SELECT COUNT(*) FROM project_document_revisions r JOIN project_documents d ON d.doc_id = r.doc_id "
                "WHERE d.project_id = ? AND r.status = 'PUBLISHED'",
                (project_id,),
            ).fetchone()[0]

        steps = [
            {"step": 1, "key": "lab_scope", "title": "Inspect Active Project & Lab", "completed": labs > 0, "route": "/workspace"},
            {"step": 2, "key": "topology", "title": "Review Published Topology Digital Twin", "completed": topos > 0, "route": "/topologies"},
            {"step": 3, "key": "devices", "title": "Verify Synced Device Inventory & Credentials", "completed": devs > 0, "route": "/devices"},
            {"step": 4, "key": "run", "title": "Inspect Latest Validated Run & Evidence", "completed": runs > 0, "route": "/runs"},
            {"step": 5, "key": "knowledge", "title": "Read Published Architecture & Runbook Vault", "completed": docs > 0, "route": "/docs"},
        ]
        completed_count = sum(1 for s in steps if s["completed"])
        return {
            "project_id": project_id,
            "project_name": proj["name"],
            "completed_steps": completed_count,
            "total_steps": len(steps),
            "steps": steps,
        }
