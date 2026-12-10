"""Read-only Deploy-Readiness Aggregator certifying Digital Twin deployability."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from typing import Any

from lib.services.firmware_compatibility import FirmwareCompatibilityPolicy
from lib.services.security_posture import SecurityPostureService


class DeployReadinessService:
    """Compute DEPLOY_READY | BLOCKED | WARNING across Topology, Versions, Drift, Gate, and Audit."""

    CAPABILITY_MAX_AGE_DAYS = 7

    def __init__(self, database: Any) -> None:
        self.database = database

    def evaluate(
        self,
        project_id: str,
        lab_id: str,
        *,
        topology_revision_id: str,
        intent_revision_id: str | None = None,
        allow_warnings: bool | None = None,
    ) -> dict[str, Any]:
        checks: list[dict[str, Any]] = []
        now = datetime.now(timezone.utc)
        policy_mode = "STANDARD"
        has_warning_waiver = False

        with self.database.connection() as connection:
            proj_row = connection.execute(
                "SELECT governance_mode FROM projects WHERE project_id = ?",
                (project_id,),
            ).fetchone()
            if proj_row is not None and proj_row["governance_mode"]:
                policy_mode = str(proj_row["governance_mode"]).upper()
            waiver_row = connection.execute(
                """SELECT waiver_id FROM release_waivers
                   WHERE active = 1 AND issue_code = 'DEPLOY_READINESS_WARNINGS'
                     AND target_id IN (?, ?, '*')
                     AND (expires_at IS NULL OR expires_at > ?)
                   LIMIT 1""",
                (project_id, lab_id, now.isoformat()),
            ).fetchone()
            has_warning_waiver = waiver_row is not None
            topo_rev = connection.execute(
                """SELECT r.revision_id, r.profile_id, r.status, r.content_sha256, r.definition_json, p.project_id
                   FROM topology_revisions r
                   JOIN topology_profiles p ON p.profile_id = r.profile_id
                   WHERE r.revision_id = ? AND p.project_id = ?""",
                (topology_revision_id, project_id),
            ).fetchone()
            if topo_rev is None:
                return {
                    "status": "BLOCKED",
                    "deploy_ready": False,
                    "project_id": project_id,
                    "lab_id": lab_id,
                    "topology_revision_id": topology_revision_id,
                    "checks": [{
                        "code": "TOPOLOGY_NOT_FOUND",
                        "status": "BLOCK",
                        "detail": "Published topology revision not found in this Project.",
                    }],
                }

            # 1. Topology immutability check
            if topo_rev["status"] != "PUBLISHED":
                checks.append({
                    "code": "TOPOLOGY_UNPUBLISHED",
                    "status": "BLOCK",
                    "detail": f"Topology revision is {topo_rev['status']}; publish before marking DEPLOY_READY.",
                })
            else:
                checks.append({
                    "code": "TOPOLOGY_PUBLISHED",
                    "status": "PASS",
                    "detail": f"Topology revision pinned at SHA-256 {topo_rev['content_sha256'][:12]}.",
                })

            # Optional Intent revision pinning check
            if intent_revision_id:
                intent_rev = connection.execute(
                    """SELECT r.revision_id, r.status, r.topology_content_sha256
                       FROM network_intent_revisions r
                       JOIN network_intent_profiles p ON p.profile_id = r.profile_id
                       WHERE r.revision_id = ? AND p.project_id = ?""",
                    (intent_revision_id, project_id),
                ).fetchone()
                if intent_rev is None or intent_rev["status"] != "PUBLISHED":
                    checks.append({
                        "code": "INTENT_NOT_PUBLISHED",
                        "status": "BLOCK",
                        "detail": "Referenced Network Intent revision is missing or unpublished.",
                    })
                elif intent_rev["topology_content_sha256"] != topo_rev["content_sha256"]:
                    checks.append({
                        "code": "INTENT_TOPOLOGY_HASH_MISMATCH",
                        "status": "BLOCK",
                        "detail": "Network Intent revision is pinned to an older Topology revision SHA-256.",
                    })
                else:
                    checks.append({
                        "code": "INTENT_ALIGNED",
                        "status": "PASS",
                        "detail": "Network Intent matches published Topology SHA-256.",
                    })

            # 2. Devices + Capability freshness
            devices = [
                dict(row) for row in connection.execute(
                    "SELECT * FROM devices WHERE project_id = ? AND lab_id = ? AND status = 'ACTIVE'",
                    (project_id, lab_id),
                ).fetchall()
            ]
            stale_caps: list[str] = []
            cutoff_caps = (now - timedelta(days=self.CAPABILITY_MAX_AGE_DAYS)).isoformat()
            for dev in devices:
                cap = connection.execute(
                    "SELECT observed_at FROM device_capability_reports WHERE device_id = ? ORDER BY observed_at DESC LIMIT 1",
                    (dev["device_id"],),
                ).fetchone()
                if cap is None or str(cap["observed_at"]) < cutoff_caps:
                    stale_caps.append(dev["name"])
            if not devices:
                checks.append({
                    "code": "NO_ACTIVE_DEVICES",
                    "status": "WARN",
                    "detail": "No ACTIVE devices synced to this Lab yet.",
                })
            elif stale_caps:
                checks.append({
                    "code": "CAPABILITY_REPORTS_STALE",
                    "status": "WARN",
                    "detail": f"Devices lacking fresh (<7d) capability reports: {', '.join(stale_caps[:5])}.",
                })
            else:
                checks.append({
                    "code": "CAPABILITY_REPORTS_FRESH",
                    "status": "PASS",
                    "detail": f"All {len(devices)} active device(s) have fresh capability reports.",
                })

            # 3. Open Drift checks
            open_drifts = connection.execute(
                "SELECT drift_id, severity FROM drift_records WHERE project_id = ? AND lab_id = ? AND status = 'OPEN'",
                (project_id, lab_id),
            ).fetchall()
            blocking_drifts = [d for d in open_drifts if d["severity"] in {"SECURITY", "FUNCTIONAL"}]
            if blocking_drifts:
                checks.append({
                    "code": "OPEN_DRIFT_DETECTED",
                    "status": "BLOCK",
                    "detail": f"{len(blocking_drifts)} unresolved SECURITY/FUNCTIONAL drift record(s) in Lab.",
                })
            else:
                checks.append({
                    "code": "NO_BLOCKING_DRIFT",
                    "status": "PASS",
                    "detail": "Zero open SECURITY or FUNCTIONAL drift records.",
                })

            # 4. Latest Covering Validated Run
            run_row = connection.execute(
                """SELECT run_id, display_id, lifecycle, outcome, environment_health, completed_at
                   FROM runs
                   WHERE project_id = ? AND lab_id = ?
                     AND lifecycle = 'COMPLETED'
                     AND outcome = 'VALIDATED'
                     AND environment_health = 'HEALTHY'
                   ORDER BY COALESCE(completed_at, created_at) DESC LIMIT 1""",
                (project_id, lab_id),
            ).fetchone()
            if run_row is None:
                checks.append({
                    "code": "VALIDATED_RUN_MISSING",
                    "status": "BLOCK",
                    "detail": "No COMPLETED + VALIDATED + HEALTHY Run exists for this Project/Lab.",
                })
            else:
                checks.append({
                    "code": "VALIDATED_RUN_VERIFIED",
                    "status": "PASS",
                    "detail": f"Validated Run {run_row['display_id'] or run_row['run_id']} is HEALTHY.",
                })

        # 5. Firmware compatibility matrix across topology
        compat = FirmwareCompatibilityPolicy(self.database).evaluate_topology_compatibility(
            project_id, lab_id, topology_revision_id,
        )
        if not compat["compatible"]:
            checks.append({
                "code": "FIRMWARE_COMPATIBILITY_BLOCKED",
                "status": "BLOCK",
                "detail": "; ".join(item["detail"] for item in compat["issues"]),
            })
        else:
            checks.append({
                "code": "FIRMWARE_COMPATIBLE",
                "status": "PASS",
                "detail": "Sub-component firmware and neighbor protocol compatibility checks passed.",
            })

        # 6. Audit chain integrity
        audit_chain = SecurityPostureService(self.database).verify_audit_chain()
        if audit_chain.get("status") == "TAMPER_DETECTED":
            checks.append({
                "code": "AUDIT_CHAIN_TAMPERED",
                "status": "BLOCK",
                "detail": "Cryptographic audit checkpoint chain verification detected tampering.",
            })
        else:
            checks.append({
                "code": "AUDIT_CHAIN_OK",
                "status": "PASS",
                "detail": f"Audit checkpoint status: {audit_chain.get('status')}.",
            })

        has_block = any(c["status"] == "BLOCK" for c in checks)
        has_warn = any(c["status"] == "WARN" for c in checks)
        blocking_count = sum(1 for c in checks if c["status"] == "BLOCK")
        warning_count = sum(1 for c in checks if c["status"] == "WARN")
        resolved_allow_warnings = (
            bool(allow_warnings)
            if allow_warnings is not None
            else (policy_mode != "CONTROLLED" or has_warning_waiver)
        )
        status = "BLOCKED" if has_block else ("WARNING" if has_warn else "DEPLOY_READY")
        deploy_ready = (not has_block) and (resolved_allow_warnings or not has_warn)
        return {
            "status": status,
            "deploy_ready": deploy_ready,
            "policy_mode": policy_mode,
            "blocking_count": blocking_count,
            "warning_count": warning_count,
            "can_waive_warnings": (not has_block) and has_warn and (policy_mode == "CONTROLLED"),
            "project_id": project_id,
            "lab_id": lab_id,
            "topology_revision_id": topology_revision_id,
            "topology_content_sha256": topo_rev["content_sha256"],
            "intent_revision_id": intent_revision_id,
            "evaluated_at": now.isoformat(),
            "checks": checks,
        }
