"""Cross-domain deterministic Pre-Flight Readiness & Blast-Radius Engine."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import datetime, timedelta, timezone
import os
from typing import Any, Mapping, Sequence

from lib.services.feature_flags import FeatureFlagService
from lib.services.test_registry import TestRegistry
from lib.services.waiver_service import WaiverService


class PreflightError(RuntimeError):
    """Base error raised by the deterministic preflight engine."""


class PreflightNotFoundError(PreflightError):
    """Raised when a requested preflight target does not exist."""


class PreflightConflictError(PreflightError):
    """Raised when strict preflight rejects an unsafe operation."""


_SENSITIVE_KEY_TOKENS = (
    "password",
    "passphrase",
    "secret",
    "token",
    "private_key",
    "psk",
    "api_key",
    "credential",
)


def _parse_iso_dt(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)


def _table_exists(connection: sqlite3.Connection, table_name: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (table_name,),
    ).fetchone()
    return row is not None


def _is_sensitive_key(key_path: str) -> bool:
    lowered = key_path.lower()
    return any(token in lowered for token in _SENSITIVE_KEY_TOKENS)


def _flatten_json(value: Any, prefix: str = "") -> dict[str, Any]:
    if isinstance(value, Mapping):
        flattened: dict[str, Any] = {}
        for key in sorted(value.keys(), key=lambda item: str(item)):
            next_prefix = f"{prefix}.{key}" if prefix else str(key)
            flattened.update(_flatten_json(value[key], next_prefix))
        return flattened
    if prefix:
        return {prefix: value}
    return {}


def _diff_json_payloads(previous: Any, candidate: Any, *, max_items: int = 30) -> dict[str, Any]:
    prev_flat = _flatten_json(previous)
    next_flat = _flatten_json(candidate)
    prev_keys = set(prev_flat.keys())
    next_keys = set(next_flat.keys())

    added = sorted(next_keys - prev_keys)
    removed = sorted(prev_keys - next_keys)
    changed = [
        key for key in sorted(prev_keys & next_keys)
        if prev_flat[key] != next_flat[key]
    ]

    def _safe_repr(key: str, raw: Any) -> Any:
        if _is_sensitive_key(key):
            return "[REDACTED]"
        if isinstance(raw, (str, int, float, bool)) or raw is None:
            text = str(raw)
            return text if len(text) <= 80 else f"{text[:77]}..."
        encoded = json.dumps(raw, sort_keys=True, separators=(",", ":"))
        return encoded if len(encoded) <= 80 else f"{encoded[:77]}..."

    samples = []
    for key in added[: max_items // 3 + 2]:
        samples.append({"path": key, "change": "ADDED", "before": None, "after": _safe_repr(key, next_flat[key])})
    for key in changed[: max_items // 2 + 2]:
        samples.append({
            "path": key,
            "change": "MODIFIED",
            "before": _safe_repr(key, prev_flat[key]),
            "after": _safe_repr(key, next_flat[key]),
        })
    for key in removed[: max_items // 3 + 2]:
        samples.append({"path": key, "change": "REMOVED", "before": _safe_repr(key, prev_flat[key]), "after": None})

    return {
        "has_baseline_revision": bool(prev_keys),
        "added_count": len(added),
        "removed_count": len(removed),
        "changed_count": len(changed),
        "added_keys": added[:max_items],
        "removed_keys": removed[:max_items],
        "changed_keys": changed[:max_items],
        "changes": samples[:max_items],
    }


def _check(
    code: str,
    category: str,
    status: str,
    title: str,
    detail: str,
    *,
    remediation: str | None = None,
    target: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "code": code,
        "category": category,
        "status": status,
        "title": title,
        "detail": detail,
        "remediation": remediation,
        "target": target,
    }


def _finalize_report(
    *,
    domain: str,
    target_id: str,
    project_id: str | None,
    lab_id: str | None,
    checks: list[dict[str, Any]],
    impact: dict[str, Any],
    advisories: dict[str, Any] | None = None,
    context_inputs: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    blocking_count = sum(1 for item in checks if item["status"] == "BLOCK")
    warning_count = sum(1 for item in checks if item["status"] == "WARN")
    if blocking_count > 0:
        status = "BLOCKED"
    elif warning_count > 0:
        status = "WARNING"
    else:
        status = "READY"
    fingerprint = hashlib.sha256(
        json.dumps(
            {
                "domain": domain,
                "target_id": target_id,
                "project_id": project_id,
                "lab_id": lab_id,
                **(dict(context_inputs) if context_inputs else {}),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
    return {
        "domain": domain,
        "target_id": target_id,
        "project_id": project_id,
        "lab_id": lab_id,
        "status": status,
        "ready": status != "BLOCKED",
        "blocking_count": blocking_count,
        "warning_count": warning_count,
        "context_fingerprint": fingerprint,
        "checks": checks,
        "impact": impact,
        "advisories": advisories or {"flaky_tests": [], "expiring_waivers": [], "stale_observations": []},
    }


class PreflightReadinessService:
    """Evaluates cross-domain operational readiness and downstream blast radius."""

    def __init__(self, database: Any, *, observation_stale_hours: float = 24.0, waiver_warning_hours: float = 48.0) -> None:
        self.database = database
        self.observation_stale_hours = float(observation_stale_hours)
        self.waiver_warning_hours = float(waiver_warning_hours)

    def _recent_flaky_tests(
        self,
        connection: sqlite3.Connection,
        *,
        lab_id: str | None,
        project_id: str | None = None,
        selected_tests: Sequence[str] = (),
        limit_runs: int = 8,
    ) -> list[dict[str, Any]]:
        if not _table_exists(connection, "runs") or not _table_exists(connection, "test_results"):
            return []
        runs = connection.execute(
            "SELECT run_id FROM runs "
            "WHERE lifecycle = 'COMPLETED' "
            "AND (? IS NULL OR lab_id = ?) "
            "AND (? IS NULL OR project_id = ?) "
            "ORDER BY created_at DESC LIMIT ?",
            (lab_id, lab_id, project_id, project_id, limit_runs),
        ).fetchall()
        if len(runs) < 2:
            return []
        selected_set = {str(t).strip() for t in selected_tests if str(t).strip()}
        per_test: dict[str, list[str]] = {}
        for row in runs:
            run_id = row["run_id"]
            attempt_row = connection.execute(
                "SELECT attempt_id FROM attempts WHERE run_id = ? ORDER BY number DESC LIMIT 1",
                (run_id,),
            ).fetchone()
            if attempt_row is None:
                continue
            results = connection.execute(
                "SELECT test_id, status FROM test_results WHERE attempt_id = ?",
                (attempt_row["attempt_id"],),
            ).fetchall()
            for res in results:
                tid = res["test_id"]
                if selected_set and tid not in selected_set:
                    continue
                per_test.setdefault(tid, []).append(str(res["status"]))

        flaky: list[dict[str, Any]] = []
        for tid in sorted(per_test.keys()):
            obs = per_test[tid]
            pass_count = sum(1 for s in obs if s == "PASS")
            fail_count = sum(1 for s in obs if s == "FAIL")
            if pass_count > 0 and fail_count > 0:
                transitions = sum(1 for prev, curr in zip(obs, obs[1:]) if prev != curr)
                flaky.append({
                    "test_id": tid,
                    "pass_count": pass_count,
                    "fail_count": fail_count,
                    "transitions": transitions,
                    "sample_size": len(obs),
                    "history": obs,
                })
        return flaky

    def _evaluate_lab_devices_and_credentials(
        self,
        connection: sqlite3.Connection,
        *,
        project_id: str,
        lab_id: str,
        checks: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        if not _table_exists(connection, "devices"):
            return []
        devices = connection.execute(
            "SELECT device_id, device_key, name, device_type, host, credential_id, status "
            "FROM devices WHERE project_id = ? AND lab_id = ? AND status = 'ACTIVE' ORDER BY name",
            (project_id, lab_id),
        ).fetchall()
        device_list = [dict(row) for row in devices]
        if not device_list:
            checks.append(_check(
                "NO_ACTIVE_DEVICES",
                "INVENTORY",
                "WARN",
                "No active devices in Lab inventory",
                f"Lab {lab_id} currently has zero active registered devices.",
                remediation="Register Lab devices in Inventory before executing device-targeted suites.",
                target={"type": "lab", "id": lab_id},
            ))
            return device_list

        revoked_creds: list[str] = []
        failed_creds: list[str] = []
        unverified_creds: list[str] = []
        if _table_exists(connection, "managed_credentials"):
            for dev in device_list:
                cred_id = dev.get("credential_id")
                if not cred_id:
                    continue
                cred = connection.execute(
                    "SELECT credential_id, label, status, verification_status "
                    "FROM managed_credentials WHERE credential_id = ? AND project_id = ?",
                    (cred_id, project_id),
                ).fetchone()
                if cred is None:
                    revoked_creds.append(f"{dev['name']} (missing credential)")
                    continue
                if cred["status"] != "ACTIVE":
                    revoked_creds.append(f"{dev['name']} ({cred['label']})")
                elif cred["verification_status"] == "FAILED":
                    failed_creds.append(f"{dev['name']} ({cred['label']})")
                elif cred["verification_status"] in ("NOT_VERIFIED", "UNAVAILABLE"):
                    unverified_creds.append(f"{dev['name']} ({cred['label']})")

        if revoked_creds:
            checks.append(_check(
                "CREDENTIAL_REVOKED",
                "CREDENTIAL",
                "BLOCK",
                "Revoked or missing device credential",
                f"Active device(s) reference revoked/missing credentials: {', '.join(revoked_creds)}.",
                remediation="Rotate or assign an ACTIVE credential in the Credential Vault before continuing.",
            ))
        if failed_creds:
            checks.append(_check(
                "CREDENTIAL_VERIFICATION_FAILED",
                "CREDENTIAL",
                "BLOCK",
                "Device credential verification failed",
                f"Credential verification failed for: {', '.join(failed_creds)}.",
                remediation="Verify or rotate the failing secret in the Credential Vault.",
            ))
        if unverified_creds:
            checks.append(_check(
                "CREDENTIAL_UNVERIFIED",
                "CREDENTIAL",
                "WARN",
                "Unverified device credentials",
                f"{len(unverified_creds)} device credential(s) have not been verified yet: {', '.join(unverified_creds[:4])}.",
                remediation="Run credential verification from the Devices / Vault panel to rule out SSH/API auth failures.",
            ))
        if not revoked_creds and not failed_creds and not unverified_creds:
            checks.append(_check(
                "CREDENTIALS_VERIFIED",
                "CREDENTIAL",
                "PASS",
                "Device credentials active",
                f"Checked {len(device_list)} active Lab device(s); no revoked or failed credentials detected.",
            ))
        return device_list

    def _check_provider_and_observations(
        self,
        connection: sqlite3.Connection,
        *,
        project_id: str,
        lab_id: str,
        now: datetime,
        checks: list[dict[str, Any]],
        stale_observations: list[dict[str, Any]],
    ) -> None:
        if not _table_exists(connection, "gns3_lab_bindings"):
            return
        binding = connection.execute(
            "SELECT binding_id, endpoint_url, gns3_project_id, credential_id, status "
            "FROM gns3_lab_bindings WHERE project_id = ? AND lab_id = ? AND status = 'ACTIVE' LIMIT 1",
            (project_id, lab_id),
        ).fetchone()
        if binding is None:
            return
        if _table_exists(connection, "managed_credentials"):
            b_cred = connection.execute(
                "SELECT label, status, verification_status FROM managed_credentials WHERE credential_id = ?",
                (binding["credential_id"],),
            ).fetchone()
            if b_cred is None or b_cred["status"] != "ACTIVE":
                checks.append(_check(
                    "PROVIDER_BINDING_CREDENTIAL_INACTIVE",
                    "CREDENTIAL",
                    "BLOCK",
                    "Provider binding credential inactive",
                    f"Lab simulator binding {binding['binding_id']} uses a missing or revoked credential.",
                    remediation="Update or re-verify the simulator binding credential in Topologies.",
                ))
            elif b_cred["verification_status"] == "FAILED":
                checks.append(_check(
                    "PROVIDER_BINDING_CREDENTIAL_FAILED",
                    "CREDENTIAL",
                    "BLOCK",
                    "Provider binding credential failed verification",
                    f"Simulator credential {b_cred['label']} failed its last verification check.",
                    remediation="Verify provider controller API token connectivity.",
                ))

        if _table_exists(connection, "provider_observation_snapshots"):
            obs = connection.execute(
                "SELECT observation_id, provider_id, observed_at FROM provider_observation_snapshots "
                "WHERE project_id = ? AND lab_id = ? ORDER BY observed_at DESC LIMIT 1",
                (project_id, lab_id),
            ).fetchone()
            if obs is None:
                checks.append(_check(
                    "NO_PROVIDER_OBSERVATION",
                    "DRIFT",
                    "WARN",
                    "No provider runtime observation captured",
                    f"Active provider binding {binding['binding_id']} has no recorded provider observation snapshot.",
                    remediation="Run a provider observation check before relying on runtime hardware state.",
                ))
            else:
                observed_dt = _parse_iso_dt(obs["observed_at"])
                if observed_dt is not None and (now - observed_dt) > timedelta(hours=self.observation_stale_hours):
                    age_hours = round((now - observed_dt).total_seconds() / 3600.0, 1)
                    stale_observations.append({
                        "type": "provider",
                        "observation_id": obs["observation_id"],
                        "provider_id": obs["provider_id"],
                        "age_hours": age_hours,
                    })
                    checks.append(_check(
                        "STALE_PROVIDER_OBSERVATION",
                        "DRIFT",
                        "WARN",
                        "Provider observation snapshot is stale",
                        f"Last {obs['provider_id']} observation was captured {age_hours}h ago.",
                        remediation="Refresh provider observation snapshot to verify runtime nodes are running.",
                    ))

    def evaluate_run_preflight(
        self,
        *,
        project_id: str | None = None,
        lab_id: str | None = None,
        tests: Sequence[str] = (),
        firmware_version: str = "",
        performance_policy_revision_id: str | None = None,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        current_time = now or datetime.now(timezone.utc)
        checks: list[dict[str, Any]] = []
        stale_observations: list[dict[str, Any]] = []
        flaky_tests: list[dict[str, Any]] = []
        expiring_waivers: list[dict[str, Any]] = []
        affected_devices: list[dict[str, Any]] = []
        active_locks: list[dict[str, Any]] = []

        with self.database.connection() as connection:
            if project_id and lab_id:
                proj = connection.execute(
                    "SELECT project_id, name, status FROM projects WHERE project_id = ?",
                    (project_id,),
                ).fetchone()
                lab = connection.execute(
                    "SELECT lab_id, project_id, name, provider_id, status FROM labs WHERE lab_id = ?",
                    (lab_id,),
                ).fetchone()
                if proj is None:
                    checks.append(_check(
                        "PROJECT_NOT_FOUND", "SCOPE", "BLOCK", "Project not found",
                        f"Project '{project_id}' does not exist.",
                        remediation="Select an active Project from the workspace switcher.",
                    ))
                elif proj["status"] != "ACTIVE":
                    checks.append(_check(
                        "PROJECT_INACTIVE", "SCOPE", "BLOCK", "Project is not active",
                        f"Project '{proj['name']}' is currently {proj['status']}.",
                        remediation="Activate the Project or select an active Project.",
                    ))
                if lab is None or lab["project_id"] != project_id:
                    checks.append(_check(
                        "LAB_INVALID_SCOPE", "SCOPE", "BLOCK", "Lab does not belong to Project",
                        f"Lab '{lab_id}' is missing or belongs to another Project.",
                        remediation="Select a valid Lab within the chosen Project.",
                    ))
                elif lab["status"] != "ACTIVE":
                    checks.append(_check(
                        "LAB_INACTIVE", "SCOPE", "BLOCK", "Lab is archived/inactive",
                        f"Lab '{lab['name']}' has status {lab['status']}.",
                        remediation="Select an ACTIVE Lab before launching a validation Run.",
                    ))
                if proj is not None and proj["status"] == "ACTIVE" and lab is not None and lab["project_id"] == project_id and lab["status"] == "ACTIVE":
                    checks.append(_check(
                        "PROJECT_LAB_ACTIVE", "SCOPE", "PASS", "Project and Lab active",
                        f"Scoped to active Project '{proj['name']}' and Lab '{lab['name']}' ({lab['provider_id']}).",
                    ))
                    affected_devices = self._evaluate_lab_devices_and_credentials(
                        connection, project_id=project_id, lab_id=lab_id, checks=checks,
                    )
                    self._check_provider_and_observations(
                        connection, project_id=project_id, lab_id=lab_id,
                        now=current_time, checks=checks, stale_observations=stale_observations,
                    )
                    if _table_exists(connection, "topology_profiles") and _table_exists(connection, "topology_revisions"):
                        topo_profiles = connection.execute(
                            "SELECT profile_id, name FROM topology_profiles "
                            "WHERE project_id = ? AND scope_type = 'LAB' AND lab_id = ? AND status = 'ACTIVE'",
                            (project_id, lab_id),
                        ).fetchall()
                        unpublished_topos = []
                        for tp in topo_profiles:
                            pub_count = connection.execute(
                                "SELECT COUNT(*) FROM topology_revisions WHERE profile_id = ? AND status = 'PUBLISHED'",
                                (tp["profile_id"],),
                            ).fetchone()[0]
                            if pub_count == 0:
                                unpublished_topos.append(tp["name"])
                        if unpublished_topos:
                            checks.append(_check(
                                "TOPOLOGY_UNPUBLISHED", "TOPOLOGY", "WARN",
                                "Topology profile has no published revision",
                                f"Lab topology profile(s) {(', '.join(unpublished_topos))} only exist as drafts.",
                                remediation="Publish a canonical topology revision in Topology Studio.",
                            ))
            else:
                checks.append(_check(
                    "GLOBAL_UNSCOPED_RUN", "SCOPE", "WARN", "Unscoped Run launch",
                    "Launching without explicit Project/Lab scoping disables Lab inventory and drift checks.",
                    remediation="Select a Project and Lab in the workspace selector for scoped governance.",
                ))

            if performance_policy_revision_id:
                if not project_id or not lab_id:
                    checks.append(_check(
                        "POLICY_REQUIRES_LAB", "POLICY", "BLOCK",
                        "Performance policy requires Project and Lab",
                        "Cannot attach a Performance Policy revision without Project and Lab scope.",
                    ))
                elif _table_exists(connection, "performance_policy_revisions"):
                    pol_rev = connection.execute(
                        "SELECT r.revision_id, r.status, r.policy_profile_id, p.project_id, p.scope_type, p.scope_id "
                        "FROM performance_policy_revisions r "
                        "JOIN performance_policy_profiles p ON p.policy_profile_id = r.policy_profile_id "
                        "WHERE r.revision_id = ?",
                        (performance_policy_revision_id,),
                    ).fetchone()
                    if pol_rev is None or pol_rev["status"] != "PUBLISHED":
                        checks.append(_check(
                            "PERFORMANCE_POLICY_INVALID", "POLICY", "BLOCK",
                            "Performance policy revision missing or unpublished",
                            f"Policy revision '{performance_policy_revision_id}' is missing or not PUBLISHED.",
                            remediation="Publish the Performance Policy revision before referencing it in a Run.",
                        ))
                    elif pol_rev["project_id"] != project_id:
                        checks.append(_check(
                            "PERFORMANCE_POLICY_CROSS_PROJECT", "POLICY", "BLOCK",
                            "Performance policy belongs to another Project",
                            "Selected performance policy belongs to a different Project.",
                        ))
                    elif _table_exists(connection, "performance_policy_assignments"):
                        assigned = connection.execute(
                            "SELECT 1 FROM performance_policy_assignments "
                            "WHERE lab_id = ? AND policy_profile_id = ? AND revision_id = ?",
                            (lab_id, pol_rev["policy_profile_id"], performance_policy_revision_id),
                        ).fetchone()
                        if assigned is None:
                            checks.append(_check(
                                "PERFORMANCE_POLICY_NOT_ASSIGNED", "POLICY", "BLOCK",
                                "Performance policy not assigned to Lab",
                                f"Published revision '{performance_policy_revision_id}' is not assigned to Lab '{lab_id}'.",
                                remediation="Assign the published policy revision to this Lab first.",
                            ))

            if lab_id and _table_exists(connection, "runs"):
                active_runs = connection.execute(
                    "SELECT run_id, display_id, lifecycle FROM runs "
                    "WHERE lab_id = ? AND lifecycle IN ('QUEUED','PREPARING','LAB_HEALTH_CHECK','RUNNING') ORDER BY created_at DESC LIMIT 5",
                    (lab_id,),
                ).fetchall()
                if active_runs:
                    for row in active_runs:
                        active_locks.append({"type": "run", "id": row["run_id"], "label": row["display_id"], "status": row["lifecycle"]})
                    checks.append(_check(
                        "CONCURRENT_LAB_RUN", "LOCK", "WARN",
                        "Active validation Run already in progress",
                        f"Lab '{lab_id}' currently has {len(active_runs)} active run(s): {', '.join(r['display_id'] for r in active_runs)}.",
                        remediation="Consider waiting for active runs to finish to prevent wireless channel/device contention.",
                    ))

            if project_id and lab_id and _table_exists(connection, "pipeline_executions"):
                active_pipes = connection.execute(
                    "SELECT execution_id, status FROM pipeline_executions "
                    "WHERE project_id = ? AND lab_id = ? AND status IN ('QUEUED','RUNNING','CANCELLING') ORDER BY created_at DESC LIMIT 5",
                    (project_id, lab_id),
                ).fetchall()
                if active_pipes:
                    for row in active_pipes:
                        active_locks.append({"type": "pipeline_execution", "id": row["execution_id"], "label": row["execution_id"], "status": row["status"]})
                    checks.append(_check(
                        "CONCURRENT_PIPELINE_EXECUTION", "LOCK", "WARN",
                        "Queued or running Pipeline on this Lab",
                        f"{len(active_pipes)} pipeline execution(s) are active on Lab '{lab_id}'.",
                        remediation="Pipeline steps may modify device configs or restart lab topology during your Run.",
                    ))

            flaky_tests = self._recent_flaky_tests(
                connection, lab_id=lab_id, project_id=project_id, selected_tests=tests,
            )
            if flaky_tests:
                checks.append(_check(
                    "FLAKY_TEST_HISTORY", "STABILITY", "WARN",
                    "Recent flaky test history detected",
                    f"{len(flaky_tests)} test(s) showed mixed PASS/FAIL history in recent completed Runs: {', '.join(t['test_id'] for t in flaky_tests[:4])}.",
                    remediation="Inspect baseline comparability or lab RF stability before promoting new firmware baselines.",
                ))

        if _table_exists_via_db(self.database, "release_waivers"):
            expiring_waivers = WaiverService.from_sqlite(self.database).list_expiring_soon(
                within_hours=self.waiver_warning_hours, now=current_time,
            )
            if expiring_waivers:
                checks.append(_check(
                    "WAIVER_EXPIRING_SOON", "GOVERNANCE", "WARN",
                    "Active release waiver expiring soon",
                    f"{len(expiring_waivers)} active waiver(s) expire within {int(self.waiver_warning_hours)}h.",
                    remediation="Review and renew or remediate waived regressions before release gating.",
                ))

        impact = {
            "affected_labs": [{"lab_id": lab_id}] if lab_id else [],
            "affected_devices": [
                {"device_id": d["device_id"], "name": d["name"], "device_type": d["device_type"]}
                for d in affected_devices
            ],
            "affected_pipelines": [],
            "affected_ansible_plans": [],
            "active_locks": active_locks,
            "summary": (
                f"Targets Lab '{lab_id}' ({len(affected_devices)} active device(s), firmware '{firmware_version or 'default'}')."
                if lab_id else "Global unscoped Run target."
            ),
        }
        return _finalize_report(
            domain="run",
            target_id=lab_id or "global",
            project_id=project_id,
            lab_id=lab_id,
            checks=checks,
            impact=impact,
            advisories={
                "flaky_tests": flaky_tests,
                "expiring_waivers": expiring_waivers,
                "stale_observations": stale_observations,
            },
        )

    def _evaluate_covering_regression_run(
        self,
        connection: sqlite3.Connection,
        *,
        project_id: str,
        lab_id: str | None,
        device_id: str | None,
        checks: list[dict[str, Any]],
    ) -> None:
        if not _table_exists(connection, "runs"):
            return
        max_age_hours = max(1, int(os.getenv("NETREGRESS_REGRESSION_MAX_AGE_HOURS", "168")))
        cutoff = (datetime.now(timezone.utc) - timedelta(hours=max_age_hours)).isoformat()
        enforce = FeatureFlagService(self.database).is_enabled(
            "regression_gate_enforce", project_id=project_id,
        )
        if lab_id:
            row = connection.execute(
                """SELECT run_id, display_id, completed_at, outcome
                   FROM runs
                   WHERE project_id = ? AND lab_id = ?
                     AND lifecycle = 'COMPLETED'
                     AND outcome IN ('VALIDATED', 'VALIDATED_WITH_WARNINGS')
                     AND COALESCE(completed_at, created_at) >= ?
                   ORDER BY COALESCE(completed_at, created_at) DESC LIMIT 1""",
                (project_id, lab_id, cutoff),
            ).fetchone()
        else:
            row = connection.execute(
                """SELECT run_id, display_id, completed_at, outcome
                   FROM runs
                   WHERE project_id = ?
                     AND lifecycle = 'COMPLETED'
                     AND outcome IN ('VALIDATED', 'VALIDATED_WITH_WARNINGS')
                     AND COALESCE(completed_at, created_at) >= ?
                   ORDER BY COALESCE(completed_at, created_at) DESC LIMIT 1""",
                (project_id, cutoff),
            ).fetchone()
        if row is not None:
            checks.append(_check(
                "COVERING_REGRESSION_PASSED", "REGRESSION", "PASS",
                "Covering validation Run verified",
                f"Validated Run {row['display_id'] or row['run_id']} ({row['outcome']}) covers this deployment window.",
                target={"type": "run", "id": row["run_id"], "lab_id": lab_id, "device_id": device_id},
            ))
            return
        checks.append(_check(
            "REGRESSION_REQUIRED",
            "REGRESSION",
            "BLOCK" if enforce else "WARN",
            "Covering validation regression required before deployment",
            f"No COMPLETED/VALIDATED Run found within {max_age_hours}h for Project {project_id}"
            + (f" / Lab {lab_id}." if lab_id else "."),
            remediation="Execute a validation Run covering the target Lab/Device before deploying.",
            target={"type": "lab", "id": lab_id, "project_id": project_id, "device_id": device_id},
        ))

    def evaluate_config_impact(
        self,
        profile_id: str,
        *,
        revision_id: str | None = None,
        action: str = "publish",
        device_id: str | None = None,
    ) -> dict[str, Any]:
        checks: list[dict[str, Any]] = []
        affected_labs: list[dict[str, Any]] = []
        affected_devices: list[dict[str, Any]] = []
        affected_pipelines: list[dict[str, Any]] = []
        diff_summary: dict[str, Any] = _diff_json_payloads({}, {})

        with self.database.connection() as connection:
            profile = connection.execute(
                "SELECT profile_id, project_id, name, scope_type, scope_id, status "
                "FROM configuration_profiles WHERE profile_id = ?",
                (profile_id,),
            ).fetchone()
            if profile is None:
                raise PreflightNotFoundError(f"Configuration profile not found: {profile_id}")

            project_id = profile["project_id"]
            if profile["status"] == "ARCHIVED":
                checks.append(_check(
                    "CONFIG_PROFILE_ARCHIVED", "CONFIGURATION", "BLOCK",
                    "Configuration profile is archived",
                    f"Profile '{profile['name']}' has status ARCHIVED and cannot be modified or deployed.",
                ))

            target_rev = None
            if revision_id:
                target_rev = connection.execute(
                    "SELECT * FROM configuration_revisions WHERE profile_id = ? AND revision_id = ?",
                    (profile_id, revision_id),
                ).fetchone()
            else:
                target_rev = connection.execute(
                    "SELECT * FROM configuration_revisions WHERE profile_id = ? ORDER BY revision_number DESC LIMIT 1",
                    (profile_id,),
                ).fetchone()
            if target_rev is None:
                raise PreflightNotFoundError(f"Configuration revision not found for profile {profile_id}")

            latest_pub = connection.execute(
                "SELECT * FROM configuration_revisions WHERE profile_id = ? AND status = 'PUBLISHED' "
                "ORDER BY revision_number DESC LIMIT 1",
                (profile_id,),
            ).fetchone()

            if action == "deploy" and target_rev["status"] != "PUBLISHED":
                checks.append(_check(
                    "CONFIG_REVISION_UNPUBLISHED", "CONFIGURATION", "BLOCK",
                    "Revision must be published before deployment",
                    f"Revision #{target_rev['revision_number']} is {target_rev['status']}.",
                    remediation="Publish this immutable revision before deploying to a device.",
                ))
            else:
                checks.append(_check(
                    "CONFIG_REVISION_ELIGIBLE", "CONFIGURATION", "PASS",
                    "Configuration revision validated",
                    f"Revision #{target_rev['revision_number']} ({target_rev['status']}) ready for {action}.",
                ))

            prev_values = json.loads(latest_pub["values_json"]) if latest_pub is not None and latest_pub["revision_id"] != target_rev["revision_id"] else {}
            cand_values = json.loads(target_rev["values_json"])
            diff_summary = _diff_json_payloads(prev_values, cand_values)

            # Blast radius via assignments
            assignments = connection.execute(
                "SELECT assignment_id, target_type, target_id, revision_id FROM configuration_assignments WHERE profile_id = ?",
                (profile_id,),
            ).fetchall()
            seen_labs: set[str] = set()
            seen_devices: set[str] = set()

            def _record_lab(lid: str) -> None:
                if lid in seen_labs:
                    return
                row = connection.execute("SELECT lab_id, name, status FROM labs WHERE lab_id = ?", (lid,)).fetchone()
                if row is not None:
                    seen_labs.add(lid)
                    affected_labs.append(dict(row))

            def _record_device(did: str) -> None:
                if did in seen_devices:
                    return
                row = connection.execute(
                    "SELECT device_id, lab_id, name, device_type, credential_id, status FROM devices WHERE device_id = ?",
                    (did,),
                ).fetchone()
                if row is not None:
                    seen_devices.add(did)
                    affected_devices.append({
                        "device_id": row["device_id"],
                        "lab_id": row["lab_id"],
                        "name": row["name"],
                        "device_type": row["device_type"],
                        "status": row["status"],
                    })
                    _record_lab(row["lab_id"])

            if profile["scope_type"] == "LAB":
                _record_lab(profile["scope_id"])
            elif profile["scope_type"] == "DEVICE":
                _record_device(profile["scope_id"])
            if device_id:
                _record_device(device_id)

            for a in assignments:
                if a["target_type"] == "LAB":
                    _record_lab(a["target_id"])
                elif a["target_type"] == "DEVICE":
                    _record_device(a["target_id"])
                elif a["target_type"] == "PROJECT":
                    for lrow in connection.execute("SELECT lab_id FROM labs WHERE project_id = ? AND status = 'ACTIVE'", (project_id,)).fetchall():
                        _record_lab(lrow["lab_id"])

            if assignments:
                checks.append(_check(
                    "CONFIG_DOWNSTREAM_ASSIGNMENTS", "BLAST_RADIUS", "WARN",
                    "Existing configuration assignments in scope",
                    f"{len(assignments)} active assignment(s) across {len(affected_labs)} Lab(s) / {len(affected_devices)} device(s) reference this profile.",
                    remediation="Assigned Labs/Devices will need explicit re-assignment or deployment to adopt a newly published revision.",
                ))

            # Credential checks on target devices
            if _table_exists(connection, "managed_credentials"):
                for d in affected_devices:
                    dev_row = connection.execute(
                        "SELECT credential_id, name FROM devices WHERE device_id = ?",
                        (d["device_id"],),
                    ).fetchone()
                    if dev_row and dev_row["credential_id"]:
                        cred = connection.execute(
                            "SELECT label, status, verification_status FROM managed_credentials WHERE credential_id = ?",
                            (dev_row["credential_id"],),
                        ).fetchone()
                        if cred and (cred["status"] != "ACTIVE" or cred["verification_status"] == "FAILED"):
                            level = "BLOCK" if action == "deploy" else "WARN"
                            checks.append(_check(
                                "TARGET_DEVICE_CREDENTIAL_UNHEALTHY", "CREDENTIAL", level,
                                "Target device credential unusable",
                                f"Device '{dev_row['name']}' credential '{cred['label']}' is {cred['status']}/{cred['verification_status']}.",
                                remediation="Rotate or verify the device credential before deploying configuration.",
                            ))

            if _table_exists(connection, "pipeline_definitions") and _table_exists(connection, "pipeline_revisions"):
                pipes = connection.execute(
                    "SELECT p.pipeline_id, p.name, r.definition_json FROM pipeline_definitions p "
                    "JOIN pipeline_revisions r ON r.pipeline_id = p.pipeline_id "
                    "WHERE p.project_id = ? AND p.status = 'ACTIVE' AND r.definition_json LIKE ?",
                    (project_id, f"%{profile_id}%"),
                ).fetchall()
                seen_p = set()
                for row in pipes:
                    if row["pipeline_id"] not in seen_p:
                        seen_p.add(row["pipeline_id"])
                        affected_pipelines.append({"pipeline_id": row["pipeline_id"], "name": row["name"]})

            if action == "deploy":
                target_lab_id = affected_labs[0]["lab_id"] if len(affected_labs) == 1 else None
                self._evaluate_covering_regression_run(
                    connection,
                    project_id=project_id,
                    lab_id=target_lab_id,
                    device_id=device_id or (affected_devices[0]["device_id"] if len(affected_devices) == 1 else None),
                    checks=checks,
                )

            if target_rev is not None:
                try:
                    rev_values = json.loads(target_rev["values_json"] or "{}")
                except ValueError:
                    rev_values = {}
                target_fw = rev_values.get("target_firmware_version") if isinstance(rev_values, dict) else None
                if target_fw:
                    from lib.services.firmware_compatibility import FirmwareCompatibilityPolicy

                    fw_policy = FirmwareCompatibilityPolicy(self.database)
                    for affected in affected_devices:
                        dev_row = connection.execute(
                            "SELECT * FROM devices WHERE device_id = ?",
                            (affected["device_id"],),
                        ).fetchone()
                        if dev_row is None:
                            continue
                        res = fw_policy.evaluate_device(dict(dev_row), str(target_fw))
                        if res["status"] == "BLOCK":
                            checks.append({
                                "code": "FIRMWARE_INCOMPATIBLE",
                                "category": "FIRMWARE",
                                "status": "BLOCK",
                                "title": "Target firmware incompatible with device",
                                "detail": res["reason"],
                                "remediation": f"Select a compatible firmware version ({res.get('compatible_versions') or []}) or update the compatibility matrix.",
                                "target": {"device_id": dev_row["device_id"], "supported_versions": res.get("compatible_versions", [])},
                            })

        impact = {
            "affected_labs": affected_labs,
            "affected_devices": affected_devices,
            "affected_pipelines": affected_pipelines,
            "affected_ansible_plans": [],
            "active_locks": [],
            "diff": diff_summary,
            "summary": (
                f"Revision #{target_rev['revision_number']} modifies {diff_summary['changed_count']} key(s), "
                f"adds {diff_summary['added_count']}, removes {diff_summary['removed_count']}; "
                f"touches {len(affected_labs)} Lab(s), {len(affected_devices)} Device(s), {len(affected_pipelines)} Pipeline(s)."
            ),
        }
        return _finalize_report(
            domain="configuration",
            target_id=profile_id,
            project_id=project_id,
            lab_id=affected_labs[0]["lab_id"] if len(affected_labs) == 1 else None,
            checks=checks,
            impact=impact,
        )

    def evaluate_intent_impact(
        self,
        profile_id: str,
        *,
        revision_id: str | None = None,
    ) -> dict[str, Any]:
        checks: list[dict[str, Any]] = []
        affected_labs: list[dict[str, Any]] = []
        affected_devices: list[dict[str, Any]] = []
        affected_ansible_plans: list[dict[str, Any]] = []
        diff_summary: dict[str, Any] = _diff_json_payloads({}, {})

        with self.database.connection() as connection:
            profile = connection.execute(
                "SELECT profile_id, project_id, topology_profile_id, name, scope_type, scope_id, lab_id, status "
                "FROM network_intent_profiles WHERE profile_id = ?",
                (profile_id,),
            ).fetchone()
            if profile is None:
                raise PreflightNotFoundError(f"Network intent profile not found: {profile_id}")

            project_id = profile["project_id"]
            if profile["status"] == "ARCHIVED":
                checks.append(_check(
                    "INTENT_PROFILE_ARCHIVED", "INTENT", "BLOCK",
                    "Network Intent profile is archived",
                    f"Intent profile '{profile['name']}' is ARCHIVED and cannot be published.",
                ))

            if revision_id:
                target_rev = connection.execute(
                    "SELECT * FROM network_intent_revisions WHERE profile_id = ? AND revision_id = ?",
                    (profile_id, revision_id),
                ).fetchone()
            else:
                target_rev = connection.execute(
                    "SELECT * FROM network_intent_revisions WHERE profile_id = ? ORDER BY revision_number DESC LIMIT 1",
                    (profile_id,),
                ).fetchone()
            if target_rev is None:
                raise PreflightNotFoundError(f"Network intent revision not found for profile {profile_id}")

            latest_topo_pub = connection.execute(
                "SELECT revision_id, revision_number, content_sha256 FROM topology_revisions "
                "WHERE profile_id = ? AND status = 'PUBLISHED' ORDER BY revision_number DESC LIMIT 1",
                (profile["topology_profile_id"],),
            ).fetchone()
            if latest_topo_pub is None:
                checks.append(_check(
                    "TOPOLOGY_NOT_PUBLISHED", "TOPOLOGY", "BLOCK",
                    "Bound Topology has no published revision",
                    "Network Intent revisions require a published canonical Topology revision.",
                    remediation="Publish the linked Topology profile revision first.",
                ))
            elif latest_topo_pub["revision_id"] != target_rev["topology_revision_id"]:
                checks.append(_check(
                    "TOPOLOGY_REVISION_DRIFT", "TOPOLOGY", "WARN",
                    "Intent bound to an older Topology revision",
                    f"Intent revision #{target_rev['revision_number']} binds topology revision '{target_rev['topology_revision_id']}', "
                    f"but Topology has newer published revision #{latest_topo_pub['revision_number']}.",
                    remediation="Re-target or regenerate a revision against the latest published topology before provisioning.",
                ))
            else:
                checks.append(_check(
                    "TOPOLOGY_REVISION_ALIGNED", "TOPOLOGY", "PASS",
                    "Topology binding aligned",
                    f"Matches latest published topology revision #{latest_topo_pub['revision_number']}.",
                ))

            latest_pub = connection.execute(
                "SELECT * FROM network_intent_revisions WHERE profile_id = ? AND status = 'PUBLISHED' "
                "ORDER BY revision_number DESC LIMIT 1",
                (profile_id,),
            ).fetchone()
            prev_def = json.loads(latest_pub["definition_json"]) if latest_pub is not None and latest_pub["revision_id"] != target_rev["revision_id"] else {}
            diff_summary = _diff_json_payloads(prev_def, json.loads(target_rev["definition_json"]))

            if _table_exists(connection, "ansible_automation_plans"):
                plans = connection.execute(
                    "SELECT plan_id, revision_id, status FROM ansible_automation_plans "
                    "WHERE profile_id = ? AND status IN ('PREVIEWED','APPROVED','EXECUTING')",
                    (profile_id,),
                ).fetchall()
                affected_ansible_plans = [dict(r) for r in plans]
                if affected_ansible_plans:
                    checks.append(_check(
                        "ANSIBLE_PLANS_IMPACTED", "BLAST_RADIUS", "WARN",
                        "Existing Ansible plans reference this Intent",
                        f"{len(affected_ansible_plans)} active/approved Ansible plan(s) exist for '{profile['name']}'.",
                        remediation="Generate a fresh Ansible automation preview after publishing this Intent revision.",
                    ))

            if profile["lab_id"]:
                lrow = connection.execute("SELECT lab_id, name, status FROM labs WHERE lab_id = ?", (profile["lab_id"],)).fetchone()
                if lrow:
                    affected_labs.append(dict(lrow))
                for drow in connection.execute(
                    "SELECT device_id, name, device_type FROM devices WHERE project_id = ? AND lab_id = ? AND status = 'ACTIVE'",
                    (project_id, profile["lab_id"]),
                ).fetchall():
                    affected_devices.append(dict(drow))

        impact = {
            "affected_labs": affected_labs,
            "affected_devices": affected_devices,
            "affected_pipelines": [],
            "affected_ansible_plans": affected_ansible_plans,
            "active_locks": [],
            "diff": diff_summary,
            "summary": (
                f"Intent rev #{target_rev['revision_number']}: {diff_summary['changed_count']} modified, "
                f"{diff_summary['added_count']} added, {diff_summary['removed_count']} removed fields; "
                f"{len(affected_ansible_plans)} Ansible plan(s) and {len(affected_devices)} Lab device(s) in scope."
            ),
        }
        return _finalize_report(
            domain="network_intent",
            target_id=profile_id,
            project_id=project_id,
            lab_id=profile["lab_id"],
            checks=checks,
            impact=impact,
        )

    def evaluate_pipeline_preflight(
        self,
        pipeline_id: str,
        *,
        revision_id: str | None = None,
    ) -> dict[str, Any]:
        checks: list[dict[str, Any]] = []
        affected_devices: list[dict[str, Any]] = []
        active_locks: list[dict[str, Any]] = []
        step_types: list[str] = []

        with self.database.connection() as connection:
            pipe = connection.execute(
                "SELECT pipeline_id, project_id, lab_id, name, status FROM pipeline_definitions WHERE pipeline_id = ?",
                (pipeline_id,),
            ).fetchone()
            if pipe is None:
                raise PreflightNotFoundError(f"Pipeline not found: {pipeline_id}")

            project_id = pipe["project_id"]
            lab_id = pipe["lab_id"]

            if pipe["status"] != "ACTIVE":
                checks.append(_check(
                    "PIPELINE_INACTIVE", "PIPELINE", "BLOCK",
                    "Pipeline is archived",
                    f"Pipeline '{pipe['name']}' is {pipe['status']} and cannot be executed.",
                ))

            proj = connection.execute("SELECT name, status FROM projects WHERE project_id = ?", (project_id,)).fetchone()
            lab = connection.execute("SELECT name, provider_id, status FROM labs WHERE lab_id = ?", (lab_id,)).fetchone()
            if proj is None or proj["status"] != "ACTIVE" or lab is None or lab["status"] != "ACTIVE":
                checks.append(_check(
                    "PIPELINE_SCOPE_INACTIVE", "SCOPE", "BLOCK",
                    "Project or Lab is inactive",
                    "Pipeline execution requires both its parent Project and Lab to be ACTIVE.",
                ))
            else:
                checks.append(_check(
                    "PIPELINE_SCOPE_ACTIVE", "SCOPE", "PASS",
                    "Pipeline Project and Lab active",
                    f"Pipeline '{pipe['name']}' targets active Lab '{lab['name']}' in Project '{proj['name']}'.",
                ))

            if revision_id:
                rev = connection.execute(
                    "SELECT * FROM pipeline_revisions WHERE pipeline_id = ? AND revision_id = ?",
                    (pipeline_id, revision_id),
                ).fetchone()
                if rev is None:
                    raise PreflightNotFoundError(f"Pipeline revision not found: {revision_id}")
                if rev["status"] != "PUBLISHED":
                    checks.append(_check(
                        "PIPELINE_REVISION_UNPUBLISHED", "PIPELINE", "BLOCK",
                        "Pipeline revision is not published",
                        f"Selected revision #{rev['revision_number']} is {rev['status']}.",
                        remediation="Publish the Pipeline revision before enqueueing execution.",
                    ))
            else:
                rev = connection.execute(
                    "SELECT * FROM pipeline_revisions WHERE pipeline_id = ? AND status = 'PUBLISHED' "
                    "ORDER BY revision_number DESC LIMIT 1",
                    (pipeline_id,),
                ).fetchone()
                if rev is None:
                    checks.append(_check(
                        "NO_PUBLISHED_PIPELINE_REVISION", "PIPELINE", "BLOCK",
                        "No published Pipeline revision",
                        f"Pipeline '{pipe['name']}' has no PUBLISHED revision available for execution.",
                        remediation="Publish at least one revision in Pipeline Studio before executing.",
                    ))

            if rev is not None:
                definition = json.loads(rev["definition_json"])
                test_registry = TestRegistry.default()
                for step in definition.get("steps") or []:
                    if not isinstance(step, Mapping):
                        continue
                    step_type = str(step.get("step_type") or step.get("type") or "UNKNOWN")
                    step_types.append(step_type)
                    step_input = step.get("input") if isinstance(step.get("input"), Mapping) else {}
                    cfg_id = (
                        step.get("profile_id")
                        or step.get("configuration_profile_id")
                        or step_input.get("profile_id")
                        or step_input.get("configuration_profile_id")
                    )
                    if cfg_id and step_type in {"CONFIGURATION_DEPLOY", "VALIDATION_RUN"} and _table_exists(connection, "configuration_profiles"):
                        cp = connection.execute(
                            "SELECT project_id, name, status FROM configuration_profiles WHERE profile_id = ?",
                            (str(cfg_id),),
                        ).fetchone()
                        if cp is None or cp["status"] == "ARCHIVED" or cp["project_id"] != project_id:
                            checks.append(_check(
                                "REFERENCED_CONFIG_INVALID", "CONFIGURATION", "BLOCK",
                                "Step references archived or missing config",
                                f"Pipeline step '{step.get('key', step_type)}' references configuration profile '{cfg_id}', which is missing, archived, or outside Project scope.",
                            ))
                    cfg_rev_id = step_input.get("configuration_revision_id") or (step_input.get("revision_id") if step_type == "CONFIGURATION_DEPLOY" else None)
                    if cfg_rev_id and _table_exists(connection, "configuration_revisions"):
                        cr = connection.execute(
                            "SELECT status FROM configuration_revisions WHERE revision_id = ?",
                            (str(cfg_rev_id),),
                        ).fetchone()
                        if cr is None or cr["status"] != "PUBLISHED":
                            checks.append(_check(
                                "REFERENCED_CONFIG_REVISION_UNPUBLISHED", "CONFIGURATION", "BLOCK",
                                "Step references missing or unpublished configuration revision",
                                f"Pipeline step '{step.get('key', step_type)}' references configuration revision '{cfg_rev_id}', which is not PUBLISHED.",
                            ))
                    if step_type == "VALIDATION_RUN":
                        raw_tests = step_input.get("tests") or []
                        for selector in raw_tests:
                            if not isinstance(selector, str) or not selector.strip():
                                continue
                            try:
                                test_registry.get(selector.strip())
                            except KeyError:
                                try:
                                    test_registry.resolve(selector.strip())
                                except KeyError:
                                    checks.append(_check(
                                        "INVALID_PIPELINE_TEST_SELECTOR", "PIPELINE", "BLOCK",
                                        "Unknown test selector in VALIDATION_RUN",
                                        f"Test selector '{selector}' is not registered in TestRegistry.",
                                        remediation="Use a canonical semantic test ID or registered pytest node ID.",
                                    ))

            affected_devices = self._evaluate_lab_devices_and_credentials(
                connection, project_id=project_id, lab_id=lab_id, checks=checks,
            )

            unresolved_recovery = connection.execute(
                "SELECT execution_id, pipeline_id, last_error FROM pipeline_executions "
                "WHERE project_id = ? AND lab_id = ? AND status = 'RECOVERY_REQUIRED' "
                "ORDER BY created_at DESC LIMIT 1",
                (project_id, lab_id),
            ).fetchone()
            if unresolved_recovery is not None:
                checks.append(_check(
                    "UNRESOLVED_PIPELINE_RECOVERY", "LOCK", "BLOCK",
                    "Unresolved RECOVERY_REQUIRED pipeline execution on Lab",
                    f"Execution '{unresolved_recovery['execution_id']}' is awaiting manual reconciliation and explicit recovery approval: {unresolved_recovery['last_error'] or 'provider outcome uncertain'}.",
                    remediation="Inspect provider/device state in Pipelines and approve recovery before queueing another execution.",
                ))

            active_execs = connection.execute(
                "SELECT execution_id, status FROM pipeline_executions "
                "WHERE project_id = ? AND lab_id = ? AND status IN ('QUEUED','RUNNING','CANCELLING')",
                (project_id, lab_id),
            ).fetchall()
            if active_execs:
                for row in active_execs:
                    active_locks.append({"type": "pipeline_execution", "id": row["execution_id"], "status": row["status"]})
                checks.append(_check(
                    "CONCURRENT_PIPELINE_EXECUTION", "LOCK", "WARN",
                    "Concurrent Pipeline execution on Lab",
                    f"{len(active_execs)} pipeline execution(s) already active on Lab '{lab_id}'.",
                    remediation="Concurrent hardware/topology pipelines may contend for lab resource locks.",
                ))

            last_exec = connection.execute(
                "SELECT execution_id, status, last_error FROM pipeline_executions "
                "WHERE pipeline_id = ? ORDER BY created_at DESC LIMIT 1",
                (pipeline_id,),
            ).fetchone()
            if last_exec is not None and last_exec["status"] == "FAILED":
                checks.append(_check(
                    "RECENT_PIPELINE_FAILURE", "STABILITY", "WARN",
                    f"Previous execution ended with {last_exec['status']}",
                    f"Last execution {last_exec['execution_id']} failed: {last_exec['last_error'] or 'check step logs'}.",
                ))

        impact = {
            "affected_labs": [{"lab_id": lab_id}],
            "affected_devices": [
                {"device_id": d["device_id"], "name": d["name"], "device_type": d["device_type"]}
                for d in affected_devices
            ],
            "affected_pipelines": [{"pipeline_id": pipeline_id, "step_types": step_types}],
            "affected_ansible_plans": [],
            "active_locks": active_locks,
            "summary": f"Executes {len(step_types)} step(s) on Lab '{lab_id}' across {len(affected_devices)} active device(s).",
        }
        return _finalize_report(
            domain="pipeline",
            target_id=pipeline_id,
            project_id=project_id,
            lab_id=lab_id,
            checks=checks,
            impact=impact,
        )


def _table_exists_via_db(database: Any, table_name: str) -> bool:
    with database.connection() as connection:
        return _table_exists(connection, table_name)
