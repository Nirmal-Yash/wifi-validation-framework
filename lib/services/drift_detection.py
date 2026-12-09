"""Event-driven configuration & observation drift detection."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import secrets
from typing import Any, Mapping

from lib.services.feature_flags import FeatureFlagService

_SEVERITIES = frozenset({"COSMETIC", "FUNCTIONAL", "SECURITY"})
_STATUSES = frozenset({"OPEN", "ACKNOWLEDGED", "RESOLVED"})


class DriftDetectionError(ValueError):
    """Invalid drift detection or resolution request."""


class DriftRecordNotFound(LookupError):
    """Drift record was not found in scope."""


class DriftDetectionService:
    """Compare device/provider observations against expected config/intent baselines."""

    def __init__(self, database: Any) -> None:
        self.database = database

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _canonical_hash(payload: object) -> str:
        encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
        return hashlib.sha256(encoded.encode("utf-8")).hexdigest()

    @staticmethod
    def _classify_field_severity(field_name: str) -> str:
        lower = field_name.lower()
        if any(tok in lower for tok in ("acl", "firewall", "auth", "cipher", "psk", "ssh", "encryption", "security", "key")):
            return "SECURITY"
        if any(tok in lower for tok in ("link", "state", "down", "ip", "vlan", "route", "bgp", "ospf", "channel", "ssid", "firmware", "interface", "mtu")):
            return "FUNCTIONAL"
        return "COSMETIC"

    def evaluate_observation(
        self,
        observation: Mapping[str, Any],
        *,
        expected_state: Mapping[str, Any] | None = None,
        config_revision_id: str | None = None,
        intent_revision_id: str | None = None,
    ) -> dict[str, Any] | None:
        """Compare an observation snapshot against expected device state and emit DriftRecord if drifted."""
        project_id = str(observation.get("project_id") or "").strip()
        lab_id = str(observation.get("lab_id") or "").strip()
        device_id = str(observation.get("device_id") or "").strip()
        observation_id = str(observation.get("observation_id") or "").strip() or None
        if not all((project_id, lab_id, device_id)):
            raise DriftDetectionError("observation must include project_id, lab_id, and device_id")

        snapshot = observation.get("snapshot") if isinstance(observation.get("snapshot"), Mapping) else {}
        expected = dict(expected_state or {})
        drift_fields: list[dict[str, Any]] = []

        if expected:
            # 1. Interface state expectations (e.g., {"expected_interfaces": {"wlan0": {"up": True}}})
            exp_ifaces = expected.get("expected_interfaces")
            if isinstance(exp_ifaces, Mapping):
                observed_by_name = {
                    str(item.get("name")): item
                    for item in (snapshot.get("interfaces") or [])
                    if isinstance(item, Mapping) and item.get("name")
                }
                for ifname, spec in sorted(exp_ifaces.items()):
                    obs = observed_by_name.get(ifname)
                    if obs is None:
                        drift_fields.append({
                            "field": f"interface.{ifname}",
                            "expected": "present",
                            "observed": "missing",
                            "severity": "FUNCTIONAL",
                        })
                    elif isinstance(spec, Mapping):
                        if spec.get("up") is True and "UP" not in (obs.get("flags") or []):
                            drift_fields.append({
                                "field": f"interface.{ifname}.state",
                                "expected": "UP",
                                "observed": "DOWN",
                                "severity": "FUNCTIONAL",
                            })
                        if spec.get("mtu") is not None and obs.get("mtu") != spec.get("mtu"):
                            drift_fields.append({
                                "field": f"interface.{ifname}.mtu",
                                "expected": spec.get("mtu"),
                                "observed": obs.get("mtu"),
                                "severity": "FUNCTIONAL",
                            })

            # 2. Direct key/value expectations (e.g., firmware_version, encryption, acl_policy_hash, hostname)
            obs_attrs = snapshot.get("attributes") if isinstance(snapshot.get("attributes"), Mapping) else snapshot
            for key, exp_val in sorted(expected.items()):
                if key == "expected_interfaces":
                    continue
                obs_val = obs_attrs.get(key)
                if obs_val != exp_val:
                    drift_fields.append({
                        "field": key,
                        "expected": exp_val,
                        "observed": obs_val,
                        "severity": self._classify_field_severity(key),
                    })
        else:
            # Automatic check against active device configuration deployment / expected firmware
            with self.database.connection() as connection:
                dev = connection.execute(
                    "SELECT firmware_version FROM devices WHERE device_id = ?",
                    (device_id,),
                ).fetchone()
                latest_dep = connection.execute(
                    "SELECT revision_id, configuration_hash FROM device_configuration_deployments "
                    "WHERE device_id = ? AND status = 'APPLIED' ORDER BY completed_at DESC LIMIT 1",
                    (device_id,),
                ).fetchone()
                if latest_dep is not None and config_revision_id is None:
                    config_revision_id = latest_dep["revision_id"]
            obs_fw = snapshot.get("firmware_version")
            if dev and dev["firmware_version"] and obs_fw and str(obs_fw) != str(dev["firmware_version"]):
                drift_fields.append({
                    "field": "firmware_version",
                    "expected": dev["firmware_version"],
                    "observed": obs_fw,
                    "severity": "FUNCTIONAL",
                })

        now = self._now()
        if not drift_fields:
            with self.database.transaction(immediate=True) as connection:
                open_rows = connection.execute(
                    "SELECT drift_id, project_id FROM drift_records WHERE device_id = ? AND status IN ('OPEN','ACKNOWLEDGED')",
                    (device_id,),
                ).fetchall()
                if open_rows:
                    note = "Auto-resolved: subsequent observation matched desired configuration baseline"
                    connection.execute(
                        """UPDATE drift_records
                           SET status = 'RESOLVED', resolved_at = ?, resolved_by = 'system', resolution_note = ?
                           WHERE device_id = ? AND status IN ('OPEN','ACKNOWLEDGED')""",
                        (now, note, device_id),
                    )
                    from lib.services.integration_outbox import IntegrationOutboxService

                    for orow in open_rows:
                        connection.execute(
                            """INSERT INTO audit_events(
                                audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at
                            ) VALUES(?,?,?,?,?,?,?)""",
                            (
                                "AUD-" + secrets.token_hex(12),
                                "system",
                                "DRIFT_AUTO_RESOLVED",
                                "DRIFT_RECORD",
                                orow["drift_id"],
                                json.dumps({"project_id": project_id, "device_id": device_id}, sort_keys=True),
                                now,
                            ),
                        )
                        IntegrationOutboxService.enqueue_in_tx(
                            connection,
                            project_id=project_id,
                            event_type="DRIFT_RESOLVED",
                            entity_type="DRIFT_RECORD",
                            entity_id=orow["drift_id"],
                            payload={"drift_id": orow["drift_id"], "device_id": device_id, "resolved_by": "system"},
                            idempotency_key=f"DRIFT_RESOLVED:{orow['drift_id']}:{now}",
                        )
            return None

        order = {"COSMETIC": 0, "FUNCTIONAL": 1, "SECURITY": 2}
        highest = max((item["severity"] for item in drift_fields), key=lambda s: order[s])
        expected_hash = self._canonical_hash(expected or {"device_id": device_id})
        observed_hash = str(observation.get("payload_sha256") or self._canonical_hash(snapshot))
        drift_id = "drf_" + secrets.token_hex(12)
        encoded_fields = json.dumps(drift_fields, sort_keys=True, separators=(",", ":"))
        auto_alert = FeatureFlagService(self.database).is_enabled("drift_auto_alert", project_id=project_id)

        with self.database.transaction(immediate=True) as connection:
            existing_open = connection.execute(
                """SELECT drift_id, detected_at, severity FROM drift_records
                   WHERE device_id = ? AND expected_hash = ? AND observed_hash = ? AND status = 'OPEN'
                   ORDER BY detected_at DESC LIMIT 1""",
                (device_id, expected_hash, observed_hash),
            ).fetchone()
            if existing_open is not None:
                # Debounce identical drift within 15 minutes unless severity escalated.
                try:
                    prev_dt = datetime.fromisoformat(str(existing_open["detected_at"]))
                    age_s = abs((datetime.fromisoformat(now) - prev_dt).total_seconds())
                except ValueError:
                    age_s = 999999
                if age_s < 900 and order.get(highest, 0) <= order.get(str(existing_open["severity"]), 0):
                    connection.execute(
                        "UPDATE drift_records SET occurrence_count = COALESCE(occurrence_count, 1) + 1, detected_at = ? WHERE drift_id = ?",
                        (now, existing_open["drift_id"]),
                    )
                    drift_id = str(existing_open["drift_id"])
                    updated_row = connection.execute(
                        "SELECT * FROM drift_records WHERE drift_id = ?",
                        (drift_id,),
                    ).fetchone()
                    return self._serialize(updated_row)

            connection.execute(
                """INSERT INTO drift_records(
                    drift_id, project_id, lab_id, device_id, observation_id,
                    config_revision_id, intent_revision_id, expected_hash, observed_hash,
                    drift_fields_json, severity, status, detected_at, occurrence_count, ignored
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,0)""",
                (
                    drift_id, project_id, lab_id, device_id, observation_id,
                    config_revision_id, intent_revision_id, expected_hash, observed_hash,
                    encoded_fields, highest, "OPEN", now,
                ),
            )
            if highest == "SECURITY":
                from lib.services.integration_outbox import IntegrationOutboxService

                IntegrationOutboxService.enqueue_in_tx(
                    connection,
                    project_id=project_id,
                    event_type="DRIFT_SECURITY",
                    entity_type="DRIFT_RECORD",
                    entity_id=drift_id,
                    payload={
                        "drift_id": drift_id,
                        "project_id": project_id,
                        "lab_id": lab_id,
                        "device_id": device_id,
                        "severity": highest,
                        "drift_fields": drift_fields,
                        "expected_hash": expected_hash,
                        "observed_hash": observed_hash,
                    },
                    idempotency_key=f"DRIFT_SECURITY:{drift_id}",
                )
            if highest == "SECURITY" and auto_alert:
                connection.execute(
                    """INSERT INTO audit_events(
                        audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at
                    ) VALUES(?,?,?,?,?,?,?)""",
                    (
                        "AUD-" + secrets.token_hex(12),
                        str(observation.get("observed_by") or "drift-detector"),
                        "DRIFT_SECURITY_DETECTED",
                        "DRIFT_RECORD",
                        drift_id,
                        json.dumps({
                            "project_id": project_id,
                            "lab_id": lab_id,
                            "device_id": device_id,
                            "severity": highest,
                            "field_count": len(drift_fields),
                        }, sort_keys=True, separators=(",", ":")),
                        now,
                    ),
                )
        return self.get(drift_id)

    @staticmethod
    def _serialize(row: Any) -> dict[str, Any]:
        item = dict(row)
        item["ignored"] = bool(item.get("ignored"))
        item["occurrence_count"] = int(item.get("occurrence_count") or 1)
        try:
            item["drift_fields"] = json.loads(item.pop("drift_fields_json", "[]") or "[]")
        except ValueError:
            item["drift_fields"] = []
        return item

    def get(self, drift_id: str) -> dict[str, Any]:
        with self.database.connection() as connection:
            row = connection.execute(
                "SELECT * FROM drift_records WHERE drift_id = ?", (drift_id,),
            ).fetchone()
        if row is None:
            raise DriftRecordNotFound(f"Drift record not found: {drift_id}")
        return self._serialize(row)

    def list(
        self,
        project_id: str,
        *,
        lab_id: str | None = None,
        device_id: str | None = None,
        status: str | None = None,
        severity: str | None = None,
    ) -> list[dict[str, Any]]:
        clauses = ["project_id = ?"]
        params: list[Any] = [project_id]
        if lab_id:
            clauses.append("lab_id = ?")
            params.append(lab_id)
        if device_id:
            clauses.append("device_id = ?")
            params.append(device_id)
        if status:
            st = str(status).strip().upper()
            if st not in _STATUSES:
                raise DriftDetectionError("invalid drift status")
            clauses.append("status = ?")
            params.append(st)
        if severity:
            sv = str(severity).strip().upper()
            if sv not in _SEVERITIES:
                raise DriftDetectionError("invalid drift severity")
            clauses.append("severity = ?")
            params.append(sv)
        where_clause = " AND ".join(clauses)
        with self.database.connection() as connection:
            rows = connection.execute(
                f"SELECT * FROM drift_records WHERE {where_clause} ORDER BY detected_at DESC LIMIT 200",
                tuple(params),
            ).fetchall()
        return [self._serialize(r) for r in rows]

    def resolve(
        self,
        drift_id: str,
        *,
        status: str = "RESOLVED",
        actor: str,
        note: str = "",
    ) -> dict[str, Any]:
        raw_status = str(status or "RESOLVED").strip().upper()
        ignored_flag = 1 if raw_status == "IGNORED" else 0
        next_status = "ACKNOWLEDGED" if raw_status == "IGNORED" else raw_status
        if next_status not in {"ACKNOWLEDGED", "RESOLVED"}:
            raise DriftDetectionError("status must be ACKNOWLEDGED, IGNORED, or RESOLVED")
        if ignored_flag and not str(note or "").strip():
            raise DriftDetectionError("ignoring a drift record requires a justification note")
        clean_actor = str(actor or "").strip()
        if not clean_actor or len(clean_actor) > 128:
            raise DriftDetectionError("actor must be 1 to 128 characters")
        now = self._now()
        with self.database.transaction(immediate=True) as connection:
            row = connection.execute(
                "SELECT * FROM drift_records WHERE drift_id = ?", (drift_id,),
            ).fetchone()
            if row is None:
                raise DriftRecordNotFound(f"Drift record not found: {drift_id}")
            resolved_at = now if next_status == "RESOLVED" else row["resolved_at"]
            connection.execute(
                """UPDATE drift_records
                   SET status = ?, ignored = ?, resolved_at = ?, resolved_by = ?, resolution_note = ?
                   WHERE drift_id = ?""",
                (next_status, ignored_flag, resolved_at, clean_actor, str(note or "")[:1000], drift_id),
            )
            connection.execute(
                """INSERT INTO audit_events(
                    audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at
                ) VALUES(?,?,?,?,?,?,?)""",
                (
                    "AUD-" + secrets.token_hex(12),
                    clean_actor,
                    "DRIFT_IGNORED" if ignored_flag else f"DRIFT_{next_status}",
                    "DRIFT_RECORD",
                    drift_id,
                    json.dumps({"project_id": row["project_id"], "device_id": row["device_id"]}, sort_keys=True, separators=(",", ":")),
                    now,
                ),
            )
        return self.get(drift_id)

    def reconcile_lab(self, project_id: str, lab_id: str | None = None) -> dict[str, Any]:
        """Reconcile latest persisted observation snapshots against active device baselines."""
        clauses = ["project_id = ?", "status = 'ACTIVE'"]
        params: list[Any] = [project_id]
        if lab_id:
            clauses.append("lab_id = ?")
            params.append(lab_id)
        where_clause = " AND ".join(clauses)
        with self.database.connection() as conn:
            devices = conn.execute(
                f"SELECT device_id, project_id, lab_id FROM devices WHERE {where_clause}",
                tuple(params),
            ).fetchall()
            evaluated = 0
            detected: list[str] = []
            for dev in devices:
                obs = conn.execute(
                    """SELECT * FROM device_observation_snapshots
                       WHERE device_id = ? ORDER BY captured_at DESC LIMIT 1""",
                    (dev["device_id"],),
                ).fetchone()
                if obs is None:
                    continue
                evaluated += 1
                try:
                    snap_dict = json.loads(obs["snapshot_json"] or "{}")
                except ValueError:
                    snap_dict = {}
                res = self.evaluate_observation({
                    "observation_id": obs["observation_id"],
                    "project_id": obs["project_id"],
                    "lab_id": obs["lab_id"],
                    "device_id": obs["device_id"],
                    "payload_sha256": obs["payload_sha256"],
                    "observed_by": obs["observed_by"],
                    "snapshot": snap_dict,
                })
                if res is not None:
                    detected.append(res["drift_id"])
        return {"project_id": project_id, "lab_id": lab_id, "evaluated_devices": evaluated, "drift_ids": detected}
