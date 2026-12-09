"""Synchronize canonical TopologyStudio nodes into Project/Lab Device Inventory."""
from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

from lib.services.device_inventory import DeviceInventoryService
from lib.services.topology_studio import TopologyStudioNotFound, TopologyStudioService

_NODE_TO_DEVICE_TYPE = {
    "ROUTER": "ROUTER",
    "SWITCH": "SWITCH",
    "ACCESS_POINT": "ACCESS_POINT",
    "CLIENT": "CLIENT",
    "MONITOR": "MONITOR",
    "CLOUD": "SERVER",
    "OTHER": "OTHER",
}
_SAFE_KEY = re.compile(r"[^A-Za-z0-9_.-]+")


class TopologyDeviceSyncError(ValueError):
    """Raised when a topology revision cannot be synced into Device Inventory."""


class TopologyDeviceSyncService:
    """Deterministically upsert Devices from canonical TopologyRevision nodes."""

    def __init__(
        self,
        database: Any,
        *,
        topology_studio: TopologyStudioService | None = None,
        device_inventory: DeviceInventoryService | None = None,
    ) -> None:
        self.database = database
        self.topology_studio = topology_studio or TopologyStudioService(database)
        self.device_inventory = device_inventory or DeviceInventoryService(database)

    @staticmethod
    def _sanitize_key(node_id: str) -> str:
        cleaned = _SAFE_KEY.sub("-", str(node_id or "").strip()).strip(".-")
        return (cleaned or "node")[:64]

    def sync_revision(
        self,
        profile_id: str,
        revision_id: str,
        *,
        lab_id: str | None = None,
        default_host: str = "127.0.0.1",
        actor: str,
    ) -> dict[str, Any]:
        profile = self.topology_studio.get_profile(profile_id)
        revision = self.topology_studio.get_revision(revision_id)
        if profile is None or revision is None or revision.get("profile_id") != profile_id:
            raise TopologyStudioNotFound("Topology profile or revision not found")

        target_lab_id = str(lab_id or profile.get("lab_id") or "").strip()
        if not target_lab_id:
            raise TopologyDeviceSyncError("A target Lab is required to synchronize topology nodes into Device Inventory")

        project_id = str(profile["project_id"])
        existing_devices = self.device_inventory.list(project_id, lab_id=target_lab_id, include_archived=True)
        by_logical = {
            str(d.get("logical_node_id") or d.get("device_key")): d
            for d in existing_devices
        }

        definition = revision.get("definition") or {}
        nodes = definition.get("nodes") or []
        created: list[dict[str, Any]] = []
        updated: list[dict[str, Any]] = []
        skipped: list[dict[str, Any]] = []

        for node in nodes:
            logical_id = str(node.get("id") or "").strip()
            if not logical_id:
                continue
            node_type = str(node.get("node_type") or "OTHER").upper()
            device_type = _NODE_TO_DEVICE_TYPE.get(node_type, "OTHER")
            host = str(node.get("management_address") or "").strip() or default_host
            vendor = str(node.get("vendor") or "").strip() or None
            model = str(node.get("operating_system") or node.get("template_id") or "").strip() or None
            props = node.get("properties") if isinstance(node.get("properties"), dict) else {}
            firmware_version = str(props.get("firmware_version") or "").strip() or None
            zone = str(props.get("zone") or "").strip() or None
            location = str(props.get("location") or "").strip() or None
            device_key = self._sanitize_key(logical_id)

            existing = by_logical.get(logical_id) or by_logical.get(device_key)
            if existing is None:
                device = self.device_inventory.create(
                    {
                        "project_id": project_id,
                        "lab_id": target_lab_id,
                        "device_key": device_key,
                        "name": str(node.get("name") or device_key)[:120],
                        "device_type": device_type,
                        "host": host,
                        "port": 22,
                        "vendor": vendor,
                        "model": model,
                        "hardware_model": model,
                        "firmware_version": firmware_version,
                        "location": location,
                        "zone": zone,
                        "logical_node_id": logical_id,
                        "metadata": {"topology_profile_id": profile_id, "topology_revision_id": revision_id},
                    },
                    actor=actor,
                )
                created.append({"device_id": device["device_id"], "name": device["name"], "logical_node_id": logical_id, "device_key": device_key})
            else:
                if existing.get("status") == "ARCHIVED":
                    skipped.append({"device_id": existing["device_id"], "logical_node_id": logical_id, "reason": "ARCHIVED"})
                    continue
                patch: dict[str, Any] = {
                    "name": str(node.get("name") or existing["name"])[:120],
                    "device_type": device_type,
                    "logical_node_id": logical_id,
                }
                if node.get("management_address"):
                    patch["host"] = str(node["management_address"]).strip()
                if vendor:
                    patch["vendor"] = vendor
                if model:
                    patch["model"] = model
                    patch["hardware_model"] = model
                if firmware_version:
                    patch["firmware_version"] = firmware_version
                if zone:
                    patch["zone"] = zone
                if location:
                    patch["location"] = location
                device = self.device_inventory.update(existing["device_id"], patch, actor=actor)
                updated.append({"device_id": device["device_id"], "name": device["name"], "logical_node_id": logical_id, "device_key": device_key})

        return {
            "project_id": project_id,
            "lab_id": target_lab_id,
            "profile_id": profile_id,
            "revision_id": revision_id,
            "synced_at": datetime.now(timezone.utc).isoformat(),
            "created": created,
            "updated": updated,
            "skipped": skipped,
            "total_nodes": len(nodes),
        }
