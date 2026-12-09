"""First-class Firmware Compatibility Policy in the Device & Configuration Context."""
from __future__ import annotations

import json
import re
from typing import Any, Mapping

from lib.services.feature_flags import FeatureFlagService

_VERSION_NUM = re.compile(r"(\d+(?:\.\d+)*)")


class FirmwareCompatibilityError(ValueError):
    """Raised when firmware version compatibility checks block an operation."""


class FirmwareCompatibilityPolicy:
    """Evaluate device firmware compatibility matrices and neighbor protocol alignment."""

    def __init__(self, database: Any) -> None:
        self.database = database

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
        clean_target = str(target_firmware or "").strip()
        if not clean_target:
            return {
                "compatible": False,
                "status": "BLOCK",
                "reason": "target_firmware_version must not be empty",
                "device_id": device.get("device_id"),
                "hardware_model": device.get("hardware_model") or device.get("model"),
                "compatible_versions": compat,
            }

        if not compat:
            return {
                "compatible": not strict,
                "status": "BLOCK" if strict else "WARN",
                "reason": (
                    "Device has no declared compatible_firmware_versions matrix"
                    + (" (strict enforcement enabled)" if strict else " (advisory warning only)")
                ),
                "device_id": device.get("device_id"),
                "hardware_model": device.get("hardware_model") or device.get("model"),
                "compatible_versions": compat,
            }

        if clean_target in compat or any(clean_target.startswith(prefix.rstrip("*")) for prefix in compat if prefix.endswith("*")):
            return {
                "compatible": True,
                "status": "PASS",
                "reason": f"Firmware {clean_target} matches device compatibility matrix",
                "device_id": device.get("device_id"),
                "hardware_model": device.get("hardware_model") or device.get("model"),
                "compatible_versions": compat,
            }

        return {
            "compatible": False,
            "status": "BLOCK",
            "reason": f"Firmware {clean_target} is not in compatible_firmware_versions {compat} for {device.get('hardware_model') or device.get('model') or device.get('name')}",
            "device_id": device.get("device_id"),
            "hardware_model": device.get("hardware_model") or device.get("model"),
            "compatible_versions": compat,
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
