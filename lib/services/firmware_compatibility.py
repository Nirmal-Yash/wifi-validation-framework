"""First-class Firmware Compatibility Policy in the Device & Configuration Context."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import re
import secrets
from typing import Any, Mapping

from lib.services.feature_flags import FeatureFlagService

_VERSION_NUM = re.compile(r"(\d+(?:\.\d+)*)")
_SUPPORT_TIERS = frozenset({"RECOMMENDED", "SUPPORTED", "DEPRECATED", "UNSUPPORTED"})
_MATRIX_SOURCES = frozenset({"MANUAL", "CSV_IMPORT", "CATALYST_CENTER"})


class FirmwareCompatibilityError(ValueError):
    """Raised when firmware version compatibility checks block an operation."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "FIRMWARE_INCOMPATIBLE",
        device_id: str | None = None,
        supported_versions: list[str] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.device_id = device_id
        self.supported_versions = list(supported_versions or [])


class FirmwareCompatibilityPolicy:
    """Evaluate device firmware compatibility matrices and neighbor protocol alignment."""

    def __init__(self, database: Any) -> None:
        self.database = database

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    def list_matrix(self, project_id: str, *, hardware_model: str | None = None) -> list[dict[str, Any]]:
        clauses = ["project_id = ?"]
        params: list[Any] = [str(project_id)]
        if hardware_model:
            clauses.append("hardware_model = ?")
            params.append(str(hardware_model).strip())
        where_clause = " AND ".join(clauses)
        with self.database.connection() as conn:
            try:
                rows = conn.execute(
                    f"SELECT * FROM firmware_compatibility_matrix WHERE {where_clause} ORDER BY hardware_model, firmware_version DESC",
                    tuple(params),
                ).fetchall()
            except Exception:
                return []
        return [dict(r) for r in rows]

    def upsert_matrix_entry(
        self,
        project_id: str,
        *,
        vendor: str,
        hardware_model: str,
        firmware_version: str,
        support_tier: str = "SUPPORTED",
        notes: str = "",
        source: str = "MANUAL",
        actor: str = "owner",
    ) -> dict[str, Any]:
        clean_vendor = str(vendor or "Generic").strip()[:80]
        clean_model = str(hardware_model or "").strip()[:120]
        clean_fw = str(firmware_version or "").strip()[:80]
        tier = str(support_tier or "SUPPORTED").strip().upper()
        src = str(source or "MANUAL").strip().upper()
        if not clean_model or not clean_fw:
            raise FirmwareCompatibilityError("hardware_model and firmware_version are required", code="INVALID_REQUEST")
        if tier not in _SUPPORT_TIERS:
            raise FirmwareCompatibilityError("unsupported firmware support_tier", code="INVALID_REQUEST")
        if src not in _MATRIX_SOURCES:
            src = "MANUAL"
        now = self._now()
        mid = "fwm_" + secrets.token_hex(10)
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT INTO firmware_compatibility_matrix(
                    matrix_id, project_id, vendor, hardware_model, firmware_version,
                    support_tier, notes, source, created_by, created_at, updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(project_id, vendor, hardware_model, firmware_version) DO UPDATE SET
                    support_tier = excluded.support_tier,
                    notes = excluded.notes,
                    source = excluded.source,
                    updated_at = excluded.updated_at""",
                (
                    mid, project_id, clean_vendor, clean_model, clean_fw,
                    tier, str(notes or "")[:500], src, str(actor or "owner")[:128], now, now,
                ),
            )
            row = conn.execute(
                """SELECT * FROM firmware_compatibility_matrix
                   WHERE project_id = ? AND vendor = ? AND hardware_model = ? AND firmware_version = ?""",
                (project_id, clean_vendor, clean_model, clean_fw),
            ).fetchone()
        return dict(row)

    def import_matrix_entries(
        self,
        project_id: str,
        entries: list[Mapping[str, Any]],
        *,
        actor: str,
        default_source: str = "CSV_IMPORT",
    ) -> dict[str, Any]:
        saved: list[dict[str, Any]] = []
        for entry in entries:
            saved.append(
                self.upsert_matrix_entry(
                    project_id,
                    vendor=str(entry.get("vendor") or "Generic"),
                    hardware_model=str(entry.get("hardware_model") or entry.get("model") or ""),
                    firmware_version=str(entry.get("firmware_version") or entry.get("version") or ""),
                    support_tier=str(entry.get("support_tier") or "SUPPORTED"),
                    notes=str(entry.get("notes") or ""),
                    source=str(entry.get("source") or default_source),
                    actor=actor,
                )
            )
        return {"count": len(saved), "items": saved}

    @staticmethod
    def _parse_compat_list(device: Mapping[str, Any]) -> list[str]:
        raw = device.get("compatible_firmware_versions")
        if isinstance(raw, list):
            return [str(item).strip() for item in raw if str(item).strip()]
        raw_json = device.get("compatible_firmware_versions_json")
        if isinstance(raw_json, str) and raw_json.strip():
            try:
                parsed = json.loads(raw_json)
                if isinstance(parsed, list):
                    return [str(item).strip() for item in parsed if str(item).strip()]
            except ValueError:
                return []
        return []

    @staticmethod
    def _major_token(version: str | None) -> str | None:
        if not version:
            return None
        m = _VERSION_NUM.search(str(version))
        if not m:
            return None
        return m.group(1).split(".", 1)[0]

    def evaluate_device(
        self,
        device: Mapping[str, Any],
        target_firmware: str,
    ) -> dict[str, Any]:
        project_id = str(device.get("project_id") or "").strip() or None
        strict = FeatureFlagService(self.database).is_enabled(
            "firmware_compat_strict", project_id=project_id,
        )
        compat = self._parse_compat_list(device)
        hw_model = str(device.get("hardware_model") or device.get("model") or "").strip()
        matrix_rows = self.list_matrix(project_id, hardware_model=hw_model) if (project_id and hw_model) else []
        matrix_supported = [
            r["firmware_version"] for r in matrix_rows if r["support_tier"] in {"RECOMMENDED", "SUPPORTED"}
        ]
        all_supported = list(dict.fromkeys([*compat, *matrix_supported]))
        clean_target = str(target_firmware or "").strip()
        if not clean_target:
            return {
                "compatible": False,
                "status": "BLOCK",
                "code": "FIRMWARE_INCOMPATIBLE",
                "reason": "target_firmware_version must not be empty",
                "device_id": device.get("device_id"),
                "hardware_model": hw_model or None,
                "compatible_versions": all_supported,
            }

        matching_matrix = next((r for r in matrix_rows if r["firmware_version"] == clean_target), None)
        if matching_matrix is not None:
            tier = matching_matrix["support_tier"]
            if tier == "UNSUPPORTED":
                return {
                    "compatible": False,
                    "status": "BLOCK",
                    "code": "FIRMWARE_INCOMPATIBLE",
                    "support_tier": tier,
                    "reason": f"Firmware {clean_target} is explicitly marked UNSUPPORTED in matrix for {hw_model}",
                    "device_id": device.get("device_id"),
                    "hardware_model": hw_model,
                    "compatible_versions": all_supported,
                }
            if tier == "DEPRECATED":
                return {
                    "compatible": not strict,
                    "status": "BLOCK" if strict else "WARN",
                    "code": "FIRMWARE_INCOMPATIBLE" if strict else "FIRMWARE_DEPRECATED",
                    "support_tier": tier,
                    "reason": f"Firmware {clean_target} is DEPRECATED for {hw_model}",
                    "device_id": device.get("device_id"),
                    "hardware_model": hw_model,
                    "compatible_versions": all_supported,
                }
            return {
                "compatible": True,
                "status": "PASS",
                "code": "FIRMWARE_COMPATIBLE",
                "support_tier": tier,
                "reason": f"Firmware {clean_target} is {tier} in compatibility matrix for {hw_model}",
                "device_id": device.get("device_id"),
                "hardware_model": hw_model,
                "compatible_versions": all_supported,
            }

        if not all_supported:
            return {
                "compatible": not strict,
                "status": "BLOCK" if strict else "WARN",
                "code": "FIRMWARE_INCOMPATIBLE" if strict else "FIRMWARE_UNDECLARED",
                "reason": (
                    "Device has no declared compatible_firmware_versions matrix"
                    + (" (strict enforcement enabled)" if strict else " (advisory warning only)")
                ),
                "device_id": device.get("device_id"),
                "hardware_model": hw_model or None,
                "compatible_versions": all_supported,
            }

        if clean_target in all_supported or any(clean_target.startswith(prefix.rstrip("*")) for prefix in all_supported if prefix.endswith("*")):
            return {
                "compatible": True,
                "status": "PASS",
                "code": "FIRMWARE_COMPATIBLE",
                "reason": f"Firmware {clean_target} matches device compatibility matrix",
                "device_id": device.get("device_id"),
                "hardware_model": hw_model or None,
                "compatible_versions": all_supported,
            }

        return {
            "compatible": False,
            "status": "BLOCK",
            "code": "FIRMWARE_INCOMPATIBLE",
            "reason": f"Firmware {clean_target} is not in compatible versions {all_supported} for {hw_model or device.get('name')}",
            "device_id": device.get("device_id"),
            "hardware_model": hw_model or None,
            "compatible_versions": all_supported,
        }

    def evaluate_topology_compatibility(
        self,
        project_id: str,
        lab_id: str,
        topology_revision_id: str,
        *,
        target_overrides: Mapping[str, str] | None = None,
    ) -> dict[str, Any]:
        overrides = dict(target_overrides or {})
        issues: list[dict[str, Any]] = []
        device_results: list[dict[str, Any]] = []

        with self.database.connection() as connection:
            rev = connection.execute(
                "SELECT definition_json FROM topology_revisions WHERE revision_id = ?",
                (topology_revision_id,),
            ).fetchone()
            devices = [
                dict(row) for row in connection.execute(
                    "SELECT * FROM devices WHERE project_id = ? AND lab_id = ? AND status = 'ACTIVE'",
                    (project_id, lab_id),
                ).fetchall()
            ]
            caps_rows = connection.execute(
                """SELECT device_id, platform, software_version, capabilities_json
                   FROM device_capability_reports
                   WHERE project_id = ?
                   ORDER BY observed_at DESC""",
                (project_id,),
            ).fetchall()

        latest_caps: dict[str, dict[str, Any]] = {}
        for row in caps_rows:
            did = str(row["device_id"])
            if did not in latest_caps:
                try:
                    caps = json.loads(row["capabilities_json"] or "{}")
                except ValueError:
                    caps = {}
                latest_caps[did] = {
                    "platform": row["platform"],
                    "software_version": row["software_version"],
                    "capabilities": caps if isinstance(caps, dict) else {},
                }

        by_logical: dict[str, dict[str, Any]] = {}
        for dev in devices:
            key = str(dev.get("logical_node_id") or dev.get("device_key") or "")
            if key:
                by_logical[key] = dev
            target_fw = overrides.get(dev["device_id"]) or overrides.get(key) or dev.get("firmware_version")
            if target_fw:
                res = self.evaluate_device(dev, str(target_fw))
                device_results.append(res)
                if res["status"] == "BLOCK":
                    issues.append({"code": "FIRMWARE_INCOMPATIBLE", "device_id": dev["device_id"], "detail": res["reason"]})

        # Peer-link capability check (e.g. WPA3-only AP linked to WPA2-only client)
        if rev is not None:
            try:
                definition = json.loads(rev["definition_json"] or "{}")
            except ValueError:
                definition = {}
            for link in definition.get("links") or []:
                src = by_logical.get(str(link.get("source_node_id") or ""))
                dst = by_logical.get(str(link.get("target_node_id") or ""))
                if not src or not dst:
                    continue
                src_caps = latest_caps.get(src["device_id"], {}).get("capabilities", {})
                dst_caps = latest_caps.get(dst["device_id"], {}).get("capabilities", {})
                if src_caps and dst_caps:
                    if src_caps.get("requires_wpa3") and not dst_caps.get("supports_wpa3", True):
                        issues.append({
                            "code": "NEIGHBOR_PROTOCOL_MISMATCH",
                            "link_id": link.get("id"),
                            "detail": f"{src['name']} requires WPA3 but linked peer {dst['name']} lacks WPA3 capability",
                        })

        return {
            "compatible": not issues,
            "device_results": device_results,
            "issues": issues,
        }
