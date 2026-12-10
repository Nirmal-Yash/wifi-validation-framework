"""Jira/GitHub-style ChangeRequest traceability aggregate."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import secrets
from typing import Any, Mapping


class ChangeRequestError(ValueError):
    """Invalid ChangeRequest payload or lifecycle transition."""


class ChangeRequestNotFound(LookupError):
    """ChangeRequest or owning Project/Lab was not found."""


class ChangeRequestConflict(ChangeRequestError):
    """Invalid approval or lifecycle state transition."""


_CHANGE_TYPES = frozenset({"TOPOLOGY", "CONFIGURATION", "NETWORK_INTENT", "FIRMWARE", "INFRASTRUCTURE"})
_STATUSES = frozenset({"DRAFT", "VALIDATING", "READY_FOR_APPROVAL", "APPROVED", "DEPLOYED", "REJECTED", "CANCELLED"})


class ChangeRequestService:
    """Manage ChangeRequests linking Topology/Intent/Config/Firmware changes to Runs & Deployments."""

    def __init__(self, database: Any, *, identity: Any | None = None) -> None:
        self.database = database
        self.identity = identity

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _text(value: object, field: str, *, required: bool = True, maximum: int = 200) -> str | None:
        if value is None and not required:
            return None
        if not isinstance(value, str):
            raise ChangeRequestError(f"{field} must be a string")
        cleaned = value.strip()
        if (required and not cleaned) or len(cleaned) > maximum:
            raise ChangeRequestError(f"{field} must contain 1 to {maximum} characters")
        return cleaned or None

    def _audit(self, connection: Any, actor: str, action: str, change_id: str, details: Mapping[str, Any]) -> None:
        import json
        connection.execute(
            """INSERT INTO audit_events(
                audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at
            ) VALUES(?,?,?,?,?,?,?)""",
            (
                "AUD-" + secrets.token_hex(12),
                actor,
                action,
                "CHANGE_REQUEST",
                change_id,
                json.dumps(dict(details), sort_keys=True, separators=(",", ":")),
                self._now(),
            ),
        )

    def create(self, payload: Mapping[str, Any], *, actor: str) -> dict[str, Any]:
        project_id = self._text(payload.get("project_id"), "project_id", maximum=128)
        lab_id = self._text(payload.get("lab_id"), "lab_id", maximum=128)
        title = self._text(payload.get("title"), "title", maximum=200)
        description = str(payload.get("description") or "").strip()[:4000]
        change_type = str(payload.get("change_type") or "").strip().upper()
        if change_type not in _CHANGE_TYPES:
            raise ChangeRequestError("change_type must be one of: " + ", ".join(sorted(_CHANGE_TYPES)))
        clean_actor = self._text(actor, "actor", maximum=128)
        change_id = "chg_" + secrets.token_hex(12)
        now = self._now()

        with self.database.transaction(immediate=True) as connection:
            lab = connection.execute(
                "SELECT lab_id FROM labs WHERE project_id = ? AND lab_id = ? AND status = 'ACTIVE'",
                (project_id, lab_id),
            ).fetchone()
            if lab is None:
                raise ChangeRequestNotFound("Active Project/Lab pair not found")
            connection.execute(
                """INSERT INTO change_requests(
                    change_id, project_id, lab_id, title, description, change_type, status,
                    topology_profile_id, topology_revision_id, topology_content_sha256,
                    intent_profile_id, intent_revision_id,
                    configuration_profile_id, configuration_revision_id,
                    target_firmware_version, created_by, created_at, updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    change_id, project_id, lab_id, title, description, change_type, "DRAFT",
                    self._text(payload.get("topology_profile_id"), "topology_profile_id", required=False, maximum=128),
                    self._text(payload.get("topology_revision_id"), "topology_revision_id", required=False, maximum=128),
                    self._text(payload.get("topology_content_sha256"), "topology_content_sha256", required=False, maximum=64),
                    self._text(payload.get("intent_profile_id"), "intent_profile_id", required=False, maximum=128),
                    self._text(payload.get("intent_revision_id"), "intent_revision_id", required=False, maximum=128),
                    self._text(payload.get("configuration_profile_id"), "configuration_profile_id", required=False, maximum=128),
                    self._text(payload.get("configuration_revision_id"), "configuration_revision_id", required=False, maximum=128),
                    self._text(payload.get("target_firmware_version"), "target_firmware_version", required=False, maximum=80),
                    clean_actor, now, now,
                ),
            )
            self._audit(connection, clean_actor, "CHANGE_REQUEST_CREATED", change_id, {
                "project_id": project_id, "lab_id": lab_id, "change_type": change_type, "title": title,
            })
        return self.get(change_id)

    def list(self, project_id: str, *, lab_id: str | None = None, status: str | None = None) -> list[dict[str, Any]]:
        clauses = ["project_id = ?"]
        params: list[Any] = [project_id]
        if lab_id:
            clauses.append("lab_id = ?")
            params.append(lab_id)
        if status:
            norm_status = str(status).strip().upper()
            if norm_status not in _STATUSES:
                raise ChangeRequestError("invalid ChangeRequest status filter")
            clauses.append("status = ?")
            params.append(norm_status)
        where_clause = " AND ".join(clauses)
        with self.database.connection() as connection:
            rows = connection.execute(
                f"SELECT * FROM change_requests WHERE {where_clause} ORDER BY created_at DESC LIMIT 200",
                tuple(params),
            ).fetchall()
        return [dict(row) for row in rows]

    def get(self, change_id: str) -> dict[str, Any]:
        with self.database.connection() as connection:
            row = connection.execute(
                "SELECT * FROM change_requests WHERE change_id = ?", (change_id,),
            ).fetchone()
            if row is None:
                raise ChangeRequestNotFound(f"ChangeRequest not found: {change_id}")
            runs = connection.execute(
                "SELECT run_id, display_id, firmware_version, lifecycle, outcome, environment_health, created_at "
                "FROM runs WHERE change_request_id = ? ORDER BY created_at DESC LIMIT 50",
                (change_id,),
            ).fetchall()
            deployments = connection.execute(
                "SELECT deployment_id, device_id, profile_id, revision_id, status, created_at, completed_at "
                "FROM device_configuration_deployments WHERE change_request_id = ? ORDER BY created_at DESC LIMIT 50",
                (change_id,),
            ).fetchall()
            pipelines = connection.execute(
                "SELECT execution_id, pipeline_id, revision_id, status, linked_run_id, created_at "
                "FROM pipeline_executions WHERE change_request_id = ? ORDER BY created_at DESC LIMIT 50",
                (change_id,),
            ).fetchall()
            data = dict(row)
            try:
                data["metadata"] = json.loads(data.pop("metadata_json", "{}") or "{}")
            except ValueError:
                data["metadata"] = {}
            data["linked_runs"] = [dict(r) for r in runs]
            data["linked_deployments"] = [dict(d) for d in deployments]
            data["linked_pipelines"] = [dict(p) for p in pipelines]
            data["risk_score"] = self._compute_risk_dict(connection, data, runs)
        return data

    def _compute_risk_dict(self, connection: Any, change: Mapping[str, Any], runs: list[Any]) -> dict[str, Any]:
        score = 0
        factors: list[str] = []
        if not runs:
            score += 20
            factors.append("No regression run linked yet (+20)")
        else:
            rejected = sum(1 for r in runs if str(r["outcome"] or "") in {"REJECTED", "UNVALIDATED"})
            if rejected:
                delta = min(40, rejected * 25)
                score += delta
                factors.append(f"{rejected} non-validated/rejected linked run(s) (+{delta})")

        open_drifts = connection.execute(
            "SELECT severity, COUNT(*) AS cnt FROM drift_records WHERE project_id = ? AND lab_id = ? AND status = 'OPEN' GROUP BY severity",
            (change["project_id"], change["lab_id"]),
        ).fetchall()
        for dr in open_drifts:
            sev = str(dr["severity"])
            cnt = int(dr["cnt"])
            if sev == "SECURITY":
                score += min(40, cnt * 25)
                factors.append(f"{cnt} open SECURITY drift record(s)")
            elif sev == "FUNCTIONAL":
                score += min(25, cnt * 10)
                factors.append(f"{cnt} open FUNCTIONAL drift record(s)")

        if change.get("target_firmware_version"):
            from lib.services.firmware_compatibility import FirmwareCompatibilityPolicy

            fw_policy = FirmwareCompatibilityPolicy(self.database)
            devs = connection.execute(
                "SELECT * FROM devices WHERE project_id = ? AND lab_id = ? AND status = 'ACTIVE'",
                (change["project_id"], change["lab_id"]),
            ).fetchall()
            blocked = 0
            for dev in devs:
                ev = fw_policy.evaluate_device(dict(dev), str(change["target_firmware_version"]))
                if ev["status"] == "BLOCK":
                    blocked += 1
            if blocked:
                score += 35
                factors.append(f"{blocked} device(s) incompatible with firmware {change['target_firmware_version']} (+35)")

        bounded = min(100, max(0, score))
        level = "CRITICAL" if bounded >= 75 else "HIGH" if bounded >= 45 else "MEDIUM" if bounded >= 20 else "LOW"
        return {"score": bounded, "level": level, "factors": factors}

    def get_timeline(self, change_id: str) -> list[dict[str, Any]]:
        item = self.get(change_id)
        events: list[dict[str, Any]] = [{
            "step": "CREATED",
            "title": "ChangeRequest created",
            "actor": item["created_by"],
            "timestamp": item["created_at"],
            "status": "INFO",
            "link": f"/changes/{change_id}",
        }]
        for run in item["linked_runs"]:
            events.append({
                "step": "REGRESSION_RUN",
                "title": f"Regression Run {run['display_id']}",
                "status": run["outcome"] or run["lifecycle"],
                "timestamp": run["created_at"],
                "entity_type": "RUN",
                "entity_id": run["run_id"],
                "link": f"/runs/{run['run_id']}",
            })
        for dep in item["linked_deployments"]:
            events.append({
                "step": "DEPLOYMENT",
                "title": f"Config Deployment {dep['deployment_id']}",
                "status": dep["status"],
                "timestamp": dep.get("completed_at") or dep["created_at"],
                "entity_type": "DEPLOYMENT",
                "entity_id": dep["deployment_id"],
            })
        with self.database.connection() as conn:
            audit_rows = conn.execute(
                "SELECT audit_id, actor_username, action, occurred_at FROM audit_events WHERE resource_type='CHANGE_REQUEST' AND resource_id=? ORDER BY occurred_at ASC",
                (change_id,),
            ).fetchall()
            drift_rows = conn.execute(
                "SELECT drift_id, severity, status, detected_at FROM drift_records WHERE project_id=? AND lab_id=? ORDER BY detected_at DESC LIMIT 10",
                (item["project_id"], item["lab_id"]),
            ).fetchall()
        for aud in audit_rows:
            events.append({
                "step": "AUDIT",
                "title": aud["action"],
                "actor": aud["actor_username"],
                "status": "RECORDED",
                "timestamp": aud["occurred_at"],
                "link": f"/audit?resource_id={change_id}",
            })
        for drf in drift_rows:
            events.append({
                "step": "DRIFT",
                "title": f"{drf['severity']} Drift {drf['drift_id']}",
                "status": drf["status"],
                "timestamp": drf["detected_at"],
                "entity_type": "DRIFT_RECORD",
                "entity_id": drf["drift_id"],
                "link": f"/drift/{drf['drift_id']}",
            })
        events.sort(key=lambda e: str(e.get("timestamp") or ""))
        return events

    def transition(
        self,
        change_id: str,
        *,
        status: str,
        actor: str,
        comment: str | None = None,
        require_peer_approval: bool = True,
        require_comment: bool = False,
    ) -> dict[str, Any]:
        import json

        next_status = str(status or "").strip().upper()
        if next_status not in _STATUSES:
            raise ChangeRequestError("unsupported ChangeRequest status")
        clean_actor = self._text(actor, "actor", maximum=128)
        clean_comment = str(comment or "").strip()[:2000] or None
        if require_comment and next_status in {"APPROVED", "REJECTED"} and not clean_comment:
            raise ChangeRequestError("approval or rejection requires a review comment")
        now = self._now()
        with self.database.transaction(immediate=True) as connection:
            row = connection.execute(
                "SELECT * FROM change_requests WHERE change_id = ?", (change_id,),
            ).fetchone()
            if row is None:
                raise ChangeRequestNotFound(f"ChangeRequest not found: {change_id}")
            current = row["status"]
            allowed = {
                "DRAFT": {"VALIDATING", "READY_FOR_APPROVAL", "CANCELLED"},
                "VALIDATING": {"READY_FOR_APPROVAL", "REJECTED", "CANCELLED"},
                "READY_FOR_APPROVAL": {"APPROVED", "REJECTED", "CANCELLED"},
                "APPROVED": {"DEPLOYED", "REJECTED", "CANCELLED"},
                "DEPLOYED": set(),
                "REJECTED": {"DRAFT"},
                "CANCELLED": set(),
            }
            if next_status not in allowed.get(current, set()):
                raise ChangeRequestConflict(f"cannot transition ChangeRequest from {current} to {next_status}")
            if next_status == "APPROVED":
                if require_peer_approval and str(row["created_by"]).strip().lower() == clean_actor.lower():
                    raise ChangeRequestConflict("ChangeRequest approval requires a different authorized actor than creator")
                connection.execute(
                    "UPDATE change_requests SET status=?, approved_by=?, approved_at=?, approval_comment=?, updated_at=? WHERE change_id=?",
                    (next_status, clean_actor, now, clean_comment, now, change_id),
                )
            elif next_status == "DEPLOYED":
                connection.execute(
                    "UPDATE change_requests SET status=?, deployed_at=?, updated_at=? WHERE change_id=?",
                    (next_status, now, now, change_id),
                )
            else:
                connection.execute(
                    "UPDATE change_requests SET status=?, approval_comment=COALESCE(?, approval_comment), updated_at=? WHERE change_id=?",
                    (next_status, clean_comment, now, change_id),
                )
            self._audit(connection, clean_actor, f"CHANGE_REQUEST_{next_status}", change_id, {
                "project_id": row["project_id"],
                "from_status": current,
                "to_status": next_status,
                "comment": clean_comment or "",
                "policy_mode": "PEER_ENFORCED" if require_peer_approval else "EXTERNAL_ITSM_HMAC",
            })
            if next_status in {"READY_FOR_APPROVAL", "DEPLOYED"}:
                from lib.services.integration_outbox import IntegrationOutboxService

                IntegrationOutboxService.enqueue_in_tx(
                    connection,
                    project_id=row["project_id"],
                    event_type=f"CHANGE_{next_status}",
                    entity_type="CHANGE_REQUEST",
                    entity_id=change_id,
                    payload={
                        "change_id": change_id,
                        "title": row["title"],
                        "change_type": row["change_type"],
                        "status": next_status,
                        "actor": clean_actor,
                    },
                    idempotency_key=f"CHANGE_{next_status}:{change_id}:{now}",
                )
        return self.get(change_id)

    def advance_on_run_outcome(self, run_id: str, outcome: str) -> dict[str, Any] | None:
        """Advance a DRAFT/VALIDATING ChangeRequest to READY_FOR_APPROVAL when a linked Run validates."""
        if str(outcome or "").upper() != "VALIDATED":
            return None
        with self.database.connection() as conn:
            row = conn.execute(
                "SELECT change_request_id FROM runs WHERE run_id = ?",
                (run_id,),
            ).fetchone()
        change_id = row["change_request_id"] if row is not None else None
        if not change_id:
            return None
        current = self.get(str(change_id))
        if current["status"] in {"DRAFT", "VALIDATING"}:
            return self.transition(
                str(change_id),
                status="READY_FOR_APPROVAL",
                actor="regression-gate",
                comment=f"Automatically marked READY_FOR_APPROVAL from validated Run {run_id}",
            )
        return current

    def sync_external_approval(
        self,
        correlation_id: str,
        *,
        approved: bool,
        comment: str,
        actor: str = "servicenow-sync",
    ) -> dict[str, Any]:
        """Apply signed inbound ITSM approval/rejection webhook onto linked ChangeRequest."""
        with self.database.connection() as conn:
            row = conn.execute(
                "SELECT change_id FROM change_requests WHERE change_id = ? OR json_extract(metadata_json, '$.servicenow_sys_id') = ? OR metadata_json LIKE ?",
                (correlation_id, correlation_id, f'%"servicenow_sys_id"%"{correlation_id}"%'),
            ).fetchone()
        if row is None:
            raise ChangeRequestNotFound(f"No matching ChangeRequest for external correlation {correlation_id}")
        return self.transition(
            str(row["change_id"]),
            status="APPROVED" if approved else "REJECTED",
            actor=actor,
            comment=comment or ("Approved in external ITSM" if approved else "Rejected in external ITSM"),
            require_peer_approval=False,
        )

    def link_run(self, change_id: str, run_id: str) -> None:
        with self.database.transaction(immediate=True) as connection:
            cur = connection.execute(
                "UPDATE runs SET change_request_id = ? WHERE run_id = ?",
                (change_id, run_id),
            )
            if cur.rowcount != 1:
                raise ChangeRequestNotFound(f"Run not found: {run_id}")

    def link_deployment(self, change_id: str, deployment_id: str) -> None:
        with self.database.transaction(immediate=True) as connection:
            cur = connection.execute(
                "UPDATE device_configuration_deployments SET change_request_id = ? WHERE deployment_id = ?",
                (change_id, deployment_id),
            )
            if cur.rowcount != 1:
                raise ChangeRequestNotFound(f"Deployment not found: {deployment_id}")
