"""Unified Change & Deployment Orchestration + default-deny resource policy."""
from __future__ import annotations

import hashlib
import json
import secrets
from pathlib import Path
from typing import Any, Callable, Mapping


def authorize_resource(
    require_permission: Callable[..., Any],
    permission: str,
    *,
    project_id: str | None,
    resource_project_id: str | None = None,
    global_scope: bool = False,
    error_builder: Callable[..., Any] | None = None,
) -> Any:
    """Evaluate RBAC permission and fail closed on missing or mismatched Project scope."""
    if not global_scope:
        if not project_id or not str(project_id).strip():
            if error_builder is not None:
                return error_builder("FORBIDDEN", "project scope is required for authorization", 403)
            raise PermissionError("project scope is required for authorization")
        if resource_project_id is not None and str(resource_project_id).strip() != str(project_id).strip():
            if error_builder is not None:
                return error_builder("FORBIDDEN", "resource belongs to a different Project", 403)
            raise PermissionError("resource belongs to a different Project")
    return require_permission(permission, project_id=project_id, global_scope=global_scope)


def authorize_action(
    identity_store: Any,
    subject: Mapping[str, Any] | None,
    action: str,
    *,
    resource_type: str | None = None,
    resource_id: str | None = None,
    project_id: str | None = None,
    global_scope: bool = False,
) -> bool:
    """Centralized default-deny authorization policy evaluating actor, permission, and resource scope."""
    if not subject or not isinstance(subject, Mapping):
        return False
    username = str(subject.get("username") or "").strip()
    if not username or not action:
        return False
    projects = tuple(subject.get("projects") or ())
    wildcard = projects == ("*",) or str(subject.get("workspace_scope") or "").upper() == "WILDCARD"
    if not global_scope and not project_id and not wildcard:
        return False
    if identity_store is None:
        return False
    allowed = bool(
        identity_store.authorize(
            username,
            action,
            None if global_scope else project_id,
            wildcard=wildcard,
        )
    )
    if not allowed or not resource_type or not resource_id or global_scope:
        return allowed
    # Resource-scoped check: verify resource belongs to the authorized project when persisted.
    query_map = {
        "CHANGE_REQUEST": "SELECT project_id FROM change_requests WHERE change_id = ?",
        "DRIFT_RECORD": "SELECT project_id FROM drift_records WHERE drift_id = ?",
        "KNOWLEDGE_DOC": "SELECT project_id FROM project_documents WHERE doc_id = ?",
        "DEVICE": "SELECT project_id FROM devices WHERE device_id = ?",
        "RUN": "SELECT project_id FROM runs WHERE run_id = ?",
    }
    sql = query_map.get(str(resource_type).upper())
    if sql is None:
        return allowed
    with identity_store.database.connection() as conn:
        row = conn.execute(sql, (str(resource_id),)).fetchone()
    if row is None:
        return allowed
    return str(row["project_id"] or "") == str(project_id or "")


class ChangeOrchestrationError(RuntimeError):
    """Raised when preflight or orchestration blocks an operation."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 409,
        *,
        details: Mapping[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = dict(details or {})


class ChangeOrchestrationService:
    """Coordinate preflight, execution/deployment, and correlated audit events."""

    def __init__(
        self,
        *,
        database: Any,
        identity: Any,
        preflight: Any,
        configuration_profiles: Any,
        configuration_deployer: Any,
        pipeline_service: Any,
        run_manager_factory: Callable[[Path], Any],
        root_path: Path,
    ) -> None:
        self.database = database
        self.identity = identity
        self.preflight = preflight
        self.configuration_profiles = configuration_profiles
        self.configuration_deployer = configuration_deployer
        self.pipeline_service = pipeline_service
        self.run_manager_factory = run_manager_factory
        self.root_path = root_path

    @staticmethod
    def resolve_trace_id(raw_trace_id: str | None) -> str:
        candidate = str(raw_trace_id or "").strip()
        if candidate and len(candidate) <= 64 and all(c.isalnum() or c in "-_." for c in candidate):
            return candidate
        return "trc_" + secrets.token_hex(12)

    def _record_audit(
        self,
        *,
        actor: str,
        action: str,
        resource_type: str,
        resource_id: str,
        trace_id: str,
        details: Mapping[str, Any],
    ) -> None:
        if self.identity is None:
            return
        payload = {"trace_id": trace_id, **dict(details)}
        try:
            self.identity.record_audit(actor, action, resource_type, resource_id, payload)
        except Exception:
            # Audit table may be absent only in legacy pre-migration fixtures.
            pass

    def preflight_run(
        self,
        *,
        project_id: str | None,
        lab_id: str | None,
        firmware_version: str,
        tests: tuple[str, ...],
        performance_policy_revision_id: str | None = None,
        trace_id: str | None = None,
    ) -> dict[str, Any]:
        trace = self.resolve_trace_id(trace_id)
        report = self.preflight.evaluate_run_preflight(
            project_id=project_id,
            lab_id=lab_id,
            tests=tests,
            firmware_version=firmware_version,
            performance_policy_revision_id=performance_policy_revision_id,
        )
        if not report["ready"]:
            blockers = "; ".join(c["detail"] for c in report["checks"] if c["status"] == "BLOCK")
            raise ChangeOrchestrationError(
                "PREFLIGHT_BLOCKED",
                blockers or "Run failed strict preflight validation",
                409,
                details={"checks": report["checks"], "trace_id": trace},
            )
        return report

    def preflight_config(
        self,
        profile_id: str,
        *,
        revision_id: str,
        action: str,
        device_id: str | None = None,
        trace_id: str | None = None,
    ) -> dict[str, Any]:
        trace = self.resolve_trace_id(trace_id)
        impact = self.preflight.evaluate_config_impact(
            profile_id, revision_id=revision_id, action=action, device_id=device_id,
        )
        if not impact["ready"]:
            blocking = [c for c in impact["checks"] if c["status"] == "BLOCK"]
            non_fw_blockers = [c for c in blocking if c["code"] != "FIRMWARE_INCOMPATIBLE"]
            if not non_fw_blockers and any(c["code"] == "FIRMWARE_INCOMPATIBLE" for c in blocking):
                fw_check = next(c for c in blocking if c["code"] == "FIRMWARE_INCOMPATIBLE")
                raise ChangeOrchestrationError(
                    "FIRMWARE_INCOMPATIBLE",
                    fw_check["detail"],
                    409,
                    details={
                        "target": fw_check.get("target") or {"device_id": device_id},
                        "remediation": fw_check.get("remediation"),
                        "trace_id": trace,
                    },
                )
            non_reg_blockers = [c for c in blocking if c["code"] != "REGRESSION_REQUIRED"]
            if action == "deploy" and not non_reg_blockers and any(c["code"] == "REGRESSION_REQUIRED" for c in blocking):
                reg_check = next(c for c in blocking if c["code"] == "REGRESSION_REQUIRED")
                raise ChangeOrchestrationError(
                    "REGRESSION_REQUIRED",
                    reg_check["detail"],
                    409,
                    details={
                        "target": reg_check.get("target") or {"device_id": device_id},
                        "remediation": reg_check.get("remediation"),
                        "trace_id": trace,
                    },
                )
            blockers = "; ".join(c["detail"] for c in blocking)
            raise ChangeOrchestrationError(
                "PREFLIGHT_BLOCKED",
                blockers or f"Configuration {action} failed preflight validation",
                409,
                details={"checks": impact["checks"], "trace_id": trace},
            )
        return impact

    def preflight_pipeline(
        self,
        pipeline_id: str,
        *,
        revision_id: str | None,
        trace_id: str | None = None,
    ) -> dict[str, Any] | None:
        if self.preflight is None:
            return None
        trace = self.resolve_trace_id(trace_id)
        report = self.preflight.evaluate_pipeline_preflight(
            pipeline_id,
            revision_id=str(revision_id).strip() if revision_id else None,
        )
        if not report.get("ready", False):
            blockers = "; ".join(c["detail"] for c in report.get("checks", []) if c.get("status") == "BLOCK")
            raise ChangeOrchestrationError(
                "PREFLIGHT_BLOCKED",
                blockers or "Pipeline execution failed server-side preflight validation",
                409,
                details={"checks": report.get("checks", []), "trace_id": trace},
            )
        return report

    def launch_validated_run(
        self,
        *,
        project_id: str | None,
        lab_id: str | None,
        firmware_version: str,
        tests: tuple[str, ...],
        device_ref: str | None = None,
        managed_device: Mapping[str, Any] | None = None,
        performance_policy_revision_id: str | None = None,
        performance_policy_hash: str | None = None,
        change_request_id: str | None = None,
        strict_preflight: bool = True,
        actor: str = "local",
        trace_id: str | None = None,
    ) -> dict[str, Any]:
        trace = self.resolve_trace_id(trace_id)
        if strict_preflight:
            self.preflight_run(
                project_id=project_id,
                lab_id=lab_id,
                firmware_version=firmware_version,
                tests=tests,
                performance_policy_revision_id=performance_policy_revision_id,
                trace_id=trace,
            )

        run_env: dict[str, str] = {"NETREGRESS_RUN_REQUESTED_BY": actor}
        if project_id:
            run_env["NETREGRESS_PROJECT_ID"] = project_id
            if lab_id:
                run_env["NETREGRESS_LAB_ID"] = lab_id
        if managed_device is not None:
            run_env["NETREGRESS_DEVICE_ID"] = str(managed_device["device_key"])
            run_env["NETREGRESS_MANAGED_DEVICE_ID"] = str(managed_device["device_id"])
            if managed_device.get("credential_id"):
                run_env["NETREGRESS_DEVICE_SSH_CREDENTIAL_ID"] = str(managed_device["credential_id"])
        elif device_ref:
            run_env["NETREGRESS_DEVICE_ID"] = device_ref
        if performance_policy_revision_id:
            run_env["NETREGRESS_PERFORMANCE_POLICY_REVISION_ID"] = performance_policy_revision_id
            if performance_policy_hash:
                run_env["NETREGRESS_PERFORMANCE_POLICY_HASH"] = performance_policy_hash
        if change_request_id:
            run_env["NETREGRESS_CHANGE_REQUEST_ID"] = change_request_id

        manager = self.run_manager_factory(self.root_path)
        handle = manager.start(tests=tests or None, firmware_version=firmware_version, env=run_env)
        response_data: dict[str, Any] = {
            "process_id": handle.pid,
            "command": list(handle.command),
            "status": "STARTED",
            "trace_id": trace,
        }
        if device_ref:
            response_data["device_id"] = str(managed_device["device_id"]) if managed_device is not None else device_ref
            response_data["device_key"] = str(managed_device["device_key"]) if managed_device is not None else device_ref
        if performance_policy_revision_id:
            response_data["performance_policy_revision_id"] = performance_policy_revision_id
            if performance_policy_hash:
                response_data["performance_policy_hash"] = performance_policy_hash
        if change_request_id:
            response_data["change_request_id"] = change_request_id
        self._record_audit(
            actor=actor,
            action="RUN_LAUNCHED",
            resource_type="RUN_PROCESS",
            resource_id=f"pid:{handle.pid}",
            trace_id=trace,
            details={
                "project_id": project_id,
                "lab_id": lab_id,
                "device_id": response_data.get("device_id"),
                "firmware_version": firmware_version,
                "test_count": len(tests),
                "change_request_id": change_request_id,
            },
        )
        return response_data

    def publish_configuration(
        self,
        profile_id: str,
        *,
        revision_id: str,
        actor: str,
        trace_id: str | None = None,
        impact: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        trace = self.resolve_trace_id(trace_id)
        resolved_impact = impact or self.preflight_config(
            profile_id, revision_id=revision_id, action="publish", trace_id=trace,
        )
        revision = self.configuration_profiles.publish(profile_id, revision_id, actor=actor)
        self._record_audit(
            actor=actor,
            action="CONFIG_PUBLISHED",
            resource_type="CONFIGURATION_REVISION",
            resource_id=revision_id,
            trace_id=trace,
            details={
                "profile_id": profile_id,
                "configuration_hash": revision.get("configuration_hash"),
                "diff_summary": resolved_impact.get("diff_summary", resolved_impact.get("impact", {}).get("diff", {})),
            },
        )
        return revision

    def deploy_configuration(
        self,
        profile_id: str,
        *,
        revision_id: str,
        device_id: str,
        ssh_credential_id: str,
        wifi_psk_credential_id: str,
        expected_sha256: str,
        confirmed: Any,
        actor: str,
        change_request_id: str | None = None,
        trace_id: str | None = None,
        skip_preflight: bool = False,
    ) -> dict[str, Any]:
        trace = self.resolve_trace_id(trace_id)
        if not skip_preflight:
            self.preflight_config(
                profile_id, revision_id=revision_id, action="deploy", device_id=device_id, trace_id=trace,
            )
        result = self.configuration_deployer.deploy(
            profile_id,
            revision_id,
            device_id=device_id,
            ssh_credential_id=ssh_credential_id,
            wifi_psk_credential_id=wifi_psk_credential_id,
            expected_sha256=expected_sha256,
            confirmed=confirmed,
            actor=actor,
        )
        self._record_audit(
            actor=actor,
            action="CONFIG_DEPLOYED",
            resource_type="CONFIGURATION_DEPLOYMENT",
            resource_id=str(result.get("deployment_id") or revision_id),
            trace_id=trace,
            details={
                "profile_id": profile_id,
                "revision_id": revision_id,
                "device_id": device_id,
                "configuration_hash": expected_sha256,
                "change_request_id": change_request_id,
            },
        )
        return result

    def enqueue_pipeline(
        self,
        pipeline_id: str,
        *,
        revision_id: str | None,
        inputs: Mapping[str, Any],
        idempotency_key: str,
        actor: str,
        change_request_id: str | None = None,
        trace_id: str | None = None,
        skip_preflight: bool = False,
    ) -> dict[str, Any]:
        trace = self.resolve_trace_id(trace_id)
        if not skip_preflight:
            self.preflight_pipeline(pipeline_id, revision_id=revision_id, trace_id=trace)
        stored_key = hashlib.sha256((pipeline_id + ":" + str(idempotency_key)).encode("utf-8")).hexdigest()
        execution = self.pipeline_service.enqueue(
            pipeline_id,
            revision_id=revision_id,
            inputs=dict(inputs or {}),
            idempotency_key=stored_key,
            actor=actor,
        )
        self._record_audit(
            actor=actor,
            action="PIPELINE_ENQUEUED",
            resource_type="PIPELINE_EXECUTION",
            resource_id=str(execution.get("execution_id") or pipeline_id),
            trace_id=trace,
            details={
                "pipeline_id": pipeline_id,
                "revision_id": execution.get("revision_id"),
                "change_request_id": change_request_id,
            },
        )
        return execution
