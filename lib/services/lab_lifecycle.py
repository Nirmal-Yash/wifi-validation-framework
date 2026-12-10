"""Unified Lab Runtime Lifecycle & Provider Discovery Service."""
from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone
from typing import Any

from lib.services.gns3_provider import GNS3Provider, GNS3ProviderError

DEFAULT_EVIDENCE_TTL_SECONDS = 900.0


class LabLifecycleError(Exception):
    """Base error for lab lifecycle operations."""


class LabLifecycleNotFound(LabLifecycleError):
    """Raised when the target lab does not exist."""


class LabLifecycleTransitionError(LabLifecycleError):
    """Raised when a runtime state transition is invalid."""


class LabLifecycleEvidenceError(LabLifecycleTransitionError):
    """Raised when READY/RUNNING is requested without verified provider discovery evidence."""


RUNTIME_STATES = (
    "DRAFT",
    "CONFIGURING",
    "CONNECTING",
    "DISCOVERING",
    "PROVISIONING",
    "READY",
    "RUNNING",
    "DEGRADED",
    "FAILED",
    "STOPPING",
    "STOPPED",
    "RECOVERY_REQUIRED",
    "ARCHIVED",
)

ALLOWED_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "DRAFT": ("CONFIGURING", "CONNECTING", "DISCOVERING", "PROVISIONING", "READY", "ARCHIVED"),
    "CONFIGURING": ("CONNECTING", "DISCOVERING", "PROVISIONING", "READY", "DEGRADED", "FAILED", "ARCHIVED"),
    "CONNECTING": ("DISCOVERING", "PROVISIONING", "READY", "DEGRADED", "FAILED", "STOPPED", "ARCHIVED"),
    "DISCOVERING": ("CONFIGURING", "PROVISIONING", "READY", "DEGRADED", "FAILED", "ARCHIVED"),
    "PROVISIONING": ("READY", "DEGRADED", "FAILED", "RECOVERY_REQUIRED", "ARCHIVED"),
    "READY": ("RUNNING", "CONFIGURING", "DISCOVERING", "PROVISIONING", "DEGRADED", "STOPPING", "STOPPED", "ARCHIVED"),
    "RUNNING": ("READY", "DEGRADED", "FAILED", "STOPPING", "STOPPED", "RECOVERY_REQUIRED", "ARCHIVED"),
    "DEGRADED": ("CONFIGURING", "CONNECTING", "DISCOVERING", "PROVISIONING", "READY", "STOPPING", "STOPPED", "RECOVERY_REQUIRED", "ARCHIVED"),
    "FAILED": ("CONFIGURING", "CONNECTING", "DISCOVERING", "PROVISIONING", "STOPPED", "RECOVERY_REQUIRED", "ARCHIVED"),
    "STOPPING": ("STOPPED", "FAILED", "RECOVERY_REQUIRED", "ARCHIVED"),
    "STOPPED": ("CONFIGURING", "CONNECTING", "DISCOVERING", "PROVISIONING", "READY", "ARCHIVED"),
    "RECOVERY_REQUIRED": ("CONFIGURING", "CONNECTING", "PROVISIONING", "STOPPED", "ARCHIVED"),
    "ARCHIVED": (),
}


def _parse_summary(raw: str | None) -> dict[str, Any] | None:
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {"raw": raw}
    except (TypeError, ValueError, json.JSONDecodeError):
        return {"raw": str(raw)}


class LabLifecycleService:
    """Manages unified lab runtime state transitions and provider discovery."""

    def __init__(
        self,
        database: Any,
        *,
        identity_service: Any = None,
        credential_vault: Any = None,
        wifi_provisioner: Any = None,
    ) -> None:
        self.database = database
        self.identity_service = identity_service
        self.credential_vault = credential_vault
        self.wifi_provisioner = wifi_provisioner

    def _record_audit(self, actor: str, action: str, lab_id: str, project_id: str, details: dict[str, Any]) -> None:
        if self.identity_service is not None and hasattr(self.identity_service, "record_audit"):
            self.identity_service.record_audit(actor, action, "LAB", lab_id, {"project_id": project_id, **details})
            return
        now_iso = datetime.now(timezone.utc).isoformat()
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT INTO audit_events(audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at)
                   VALUES (?, ?, ?, 'LAB', ?, ?, ?)""",
                (str(uuid.uuid4()), actor, action, lab_id, json.dumps({"project_id": project_id, **details}, sort_keys=True), now_iso),
            )

    def _load_lab_row(self, lab_id: str) -> dict[str, Any]:
        with self.database.connection() as conn:
            row = conn.execute(
                """SELECT lab_id, project_id, name, provider_id, topology_version, status,
                          created_at, updated_at, runtime_state, last_health_checked_at,
                          last_health_summary, provision_profile, controller_version
                   FROM labs WHERE lab_id = ?""",
                (lab_id,),
            ).fetchone()
            if row is None:
                raise LabLifecycleNotFound(f"Lab {lab_id!r} not found")
            binding = conn.execute(
                """SELECT binding_id, endpoint_url, gns3_project_id, controller_device_id,
                          credential_id, status, provider_id, provider_workspace_id, updated_at
                   FROM gns3_lab_bindings WHERE lab_id = ? AND status = 'ACTIVE'
                   ORDER BY updated_at DESC LIMIT 1""",
                (lab_id,),
            ).fetchone()
            return {
                "lab_id": row["lab_id"],
                "project_id": row["project_id"],
                "name": row["name"],
                "provider_id": row["provider_id"],
                "topology_version": row["topology_version"],
                "status": row["status"],
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                "runtime_state": row["runtime_state"] or "DRAFT",
                "last_health_checked_at": row["last_health_checked_at"],
                "last_health_summary": _parse_summary(row["last_health_summary"]),
                "provision_profile": row["provision_profile"],
                "controller_version": row["controller_version"],
                "provider_binding": dict(binding) if binding is not None else None,
            }

    @staticmethod
    def _evidence_ttl_seconds() -> float:
        raw = os.getenv("NETREGRESS_LAB_EVIDENCE_TTL_SECONDS", "").strip()
        if raw:
            try:
                val = float(raw)
                if val > 0:
                    return val
            except ValueError:
                pass
        return DEFAULT_EVIDENCE_TTL_SECONDS

    @classmethod
    def _evidence_status(cls, info: dict[str, Any]) -> tuple[bool, float | None, float]:
        ttl = cls._evidence_ttl_seconds()
        provider_id = str(info.get("provider_id") or "").lower()
        if provider_id == "mock":
            return True, 0.0, ttl
        summary = info.get("last_health_summary") or {}
        if not bool(summary.get("connected")):
            return False, None, ttl
        checked_raw = info.get("last_health_checked_at")
        if not checked_raw:
            return False, None, ttl
        try:
            checked_dt = datetime.fromisoformat(str(checked_raw).replace("Z", "+00:00"))
            if checked_dt.tzinfo is None:
                checked_dt = checked_dt.replace(tzinfo=timezone.utc)
            age = round(max(0.0, (datetime.now(timezone.utc) - checked_dt).total_seconds()), 1)
            return age <= ttl, age, ttl
        except ValueError:
            return False, None, ttl

    def get_lifecycle(self, lab_id: str) -> dict[str, Any]:
        info = self._load_lab_row(lab_id)
        current_state = info["runtime_state"]
        evidence_fresh, age_seconds, ttl_seconds = self._evidence_status(info)
        info["allowed_transitions"] = list(ALLOWED_TRANSITIONS.get(current_state, ()))
        info["evidence_fresh"] = evidence_fresh
        info["evidence_age_seconds"] = age_seconds
        info["evidence_ttl_seconds"] = ttl_seconds
        info["can_run_tests"] = current_state in ("READY", "RUNNING") and evidence_fresh
        return info

    def transition_runtime(
        self,
        lab_id: str,
        target_state: str,
        *,
        actor: str = "system",
        summary: dict[str, Any] | None = None,
        provision_profile: str | None = None,
        controller_version: str | None = None,
        require_evidence: bool = False,
    ) -> dict[str, Any]:
        normalized = str(target_state or "").strip().upper()
        if normalized not in RUNTIME_STATES:
            raise LabLifecycleTransitionError(f"Unsupported runtime_state {target_state!r}")
        current = self._load_lab_row(lab_id)
        from_state = current["runtime_state"]
        if normalized != from_state and normalized not in ALLOWED_TRANSITIONS.get(from_state, ()):
            raise LabLifecycleTransitionError(
                f"Cannot transition lab {lab_id!r} from {from_state} to {normalized}"
            )
        if require_evidence and normalized in ("READY", "RUNNING"):
            evidence_fresh, age_seconds, ttl_seconds = self._evidence_status(current)
            if not evidence_fresh:
                detail = (
                    f"stale ({age_seconds}s > {ttl_seconds}s TTL)"
                    if age_seconds is not None
                    else "missing connected provider observation"
                )
                raise LabLifecycleEvidenceError(
                    f"Cannot transition lab {lab_id!r} to {normalized}: provider evidence is {detail}"
                )
        now_iso = datetime.now(timezone.utc).isoformat()
        summary_json = json.dumps(summary, sort_keys=True) if summary is not None else current.get("last_health_summary")
        if isinstance(summary_json, dict):
            summary_json = json.dumps(summary_json, sort_keys=True)
        next_profile = provision_profile if provision_profile is not None else current["provision_profile"]
        next_version = controller_version if controller_version is not None else current["controller_version"]
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """UPDATE labs
                   SET runtime_state = ?,
                       last_health_checked_at = ?,
                       last_health_summary = ?,
                       provision_profile = ?,
                       controller_version = ?,
                       updated_at = ?
                   WHERE lab_id = ?""",
                (normalized, now_iso, summary_json, next_profile, next_version, now_iso, lab_id),
            )
        self._record_audit(
            actor,
            "LAB_RUNTIME_TRANSITION",
            lab_id,
            current["project_id"],
            {"from_state": from_state, "to_state": normalized, "summary": summary or {}},
        )
        return self.get_lifecycle(lab_id)

    def probe_and_discover(
        self,
        lab_id: str,
        *,
        actor: str = "system",
        gns3_client: Any = None,
    ) -> dict[str, Any]:
        current = self._load_lab_row(lab_id)
        provider_id = str(current["provider_id"] or "").lower()
        if current["runtime_state"] != "ARCHIVED":
            if current["runtime_state"] not in ("CONNECTING", "DISCOVERING"):
                self.transition_runtime(
                    lab_id,
                    "DISCOVERING",
                    actor=actor,
                    summary={"phase": "DISCOVERING", "provider_id": provider_id},
                )

        if provider_id == "gns3":
            binding = current.get("provider_binding")
            if gns3_client is None and binding is None:
                lifecycle = self.transition_runtime(
                    lab_id,
                    "CONFIGURING",
                    actor=actor,
                    summary={
                        "connected": False,
                        "provider_id": "gns3",
                        "reason": "No active GNS3 provider binding configured for this lab",
                    },
                )
                return {"discovered": False, "provider_id": "gns3", "lifecycle": lifecycle}

            try:
                client = gns3_client
                if client is None:
                    token = None
                    if self.credential_vault is not None and binding.get("credential_id"):
                        secret = self.credential_vault.use_secret(binding["credential_id"])
                        token = secret.get("token") or secret.get("api_token") or secret.get("password")
                    client = GNS3Provider(
                        binding["endpoint_url"],
                        token=token,
                    )
                info = client.get_controller_info()
                version = str((info.get("controller") or {}).get("version") or "unknown")
                projects = info.get("projects") or []
                bound_pid = binding.get("gns3_project_id") if binding else None
                bound_proj = next((p for p in projects if p.get("project_id") == bound_pid), None) if bound_pid else None
                if bound_pid and bound_proj is None:
                    summary = {
                        "connected": False,
                        "provider_id": "gns3",
                        "controller_version": version,
                        "project_count": len(projects),
                        "bound_project_id": bound_pid,
                        "reason": f"Bound GNS3 project {bound_pid!r} not found on controller",
                        "observed_at": info.get("observed_at"),
                    }
                    lifecycle = self.transition_runtime(
                        lab_id,
                        "DEGRADED",
                        actor=actor,
                        summary=summary,
                        provision_profile="gns3_controller",
                        controller_version=version,
                    )
                    return {"discovered": False, "provider_id": "gns3", **info, "lifecycle": lifecycle}
                target_state = "READY"
                if bound_proj is not None and str(bound_proj.get("status", "")).lower() == "closed":
                    target_state = "STOPPED"
                summary = {
                    "connected": True,
                    "provider_id": "gns3",
                    "controller_version": version,
                    "project_count": len(projects),
                    "template_count": len(info.get("templates") or []),
                    "compute_count": len(info.get("computes") or []),
                    "bound_project_status": bound_proj.get("status") if bound_proj else None,
                    "observed_at": info.get("observed_at"),
                }
                lifecycle = self.transition_runtime(
                    lab_id,
                    target_state,
                    actor=actor,
                    summary=summary,
                    provision_profile="gns3_controller",
                    controller_version=version,
                )
                return {"discovered": True, "provider_id": "gns3", **info, "lifecycle": lifecycle}
            except GNS3ProviderError as exc:
                lifecycle = self.transition_runtime(
                    lab_id,
                    "DEGRADED",
                    actor=actor,
                    summary={"connected": False, "provider_id": "gns3", "error": str(exc)},
                )
                return {"discovered": False, "provider_id": "gns3", "error": str(exc), "lifecycle": lifecycle}

        if provider_id in ("linux_wifi", "wifi_reference_lab") and self.wifi_provisioner is not None:
            plan = self.wifi_provisioner.plan(lab_id, actor=actor)
            ready = bool(plan.get("ready"))
            target_state = "READY" if ready else "PROVISIONING"
            summary = {
                "connected": ready,
                "provider_id": provider_id,
                "ready": ready,
                "missing_nodes": plan.get("missing_nodes") or [],
            }
            lifecycle = self.transition_runtime(
                lab_id,
                target_state,
                actor=actor,
                summary=summary,
                provision_profile="wifi_reference_lab",
            )
            return {"discovered": True, "provider_id": provider_id, "plan": plan, "lifecycle": lifecycle}

        if provider_id in ("cml", "eve-ng"):
            ttl = self._evidence_ttl_seconds()
            with self.database.connection() as conn:
                obs_row = conn.execute(
                    """SELECT observation_id, observed_at FROM provider_observation_snapshots
                       WHERE lab_id = ? AND lower(provider_id) = ?
                       ORDER BY observed_at DESC LIMIT 1""",
                    (lab_id, provider_id),
                ).fetchone()
            if obs_row is not None and obs_row["observed_at"]:
                try:
                    obs_dt = datetime.fromisoformat(str(obs_row["observed_at"]).replace("Z", "+00:00"))
                    if obs_dt.tzinfo is None:
                        obs_dt = obs_dt.replace(tzinfo=timezone.utc)
                    age = (datetime.now(timezone.utc) - obs_dt).total_seconds()
                    if age <= ttl:
                        summary = {
                            "connected": True,
                            "provider_id": provider_id,
                            "observation_id": obs_row["observation_id"],
                            "observed_at": obs_row["observed_at"],
                        }
                        lifecycle = self.transition_runtime(
                            lab_id,
                            "READY",
                            actor=actor,
                            summary=summary,
                            provision_profile=provider_id,
                        )
                        return {"discovered": True, "provider_id": provider_id, "lifecycle": lifecycle}
                except ValueError:
                    pass

        if provider_id == "mock":
            summary = {
                "connected": True,
                "provider_id": "mock",
                "mode": "synthetic_mock",
            }
            lifecycle = self.transition_runtime(
                lab_id,
                "READY",
                actor=actor,
                summary=summary,
                provision_profile="mock",
            )
            return {"discovered": True, "provider_id": "mock", "lifecycle": lifecycle}

        reason = (
            "Packet Tracer is a presentation-only file interop bridge and does not support live test execution"
            if provider_id == "packet_tracer"
            else f"Live controller verification is not configured or verified for provider {provider_id or 'unknown'!r}"
        )
        summary = {
            "connected": False,
            "provider_id": provider_id or "unknown",
            "reason": reason,
        }
        lifecycle = self.transition_runtime(
            lab_id,
            "CONFIGURING",
            actor=actor,
            summary=summary,
            provision_profile=provider_id or "unknown",
        )
        return {"discovered": False, "provider_id": provider_id or "unknown", "reason": reason, "lifecycle": lifecycle}
