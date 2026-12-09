"""Transactional Integration Outbox and delivery worker."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import secrets
from typing import Any, Mapping

from lib.services.integration_connectors import (
    CatalystCenterConnector,
    EgressHttpClient,
    IntegrationConnectorError,
    ServiceNowConnector,
    SplunkHecConnector,
    WebhookAlertConnector,
)

_CONNECTOR_TYPES = frozenset({"SERVICENOW", "SPLUNK_HEC", "CATALYST_CENTER", "PAGERDUTY", "SLACK"})
_BACKOFF_SECONDS = (30, 120, 600, 3600)


class IntegrationOutboxError(ValueError):
    """Invalid endpoint or outbox operation."""


class IntegrationEndpointNotFound(LookupError):
    """Integration endpoint or outbox entry was not found."""


class IntegrationOutboxService:
    """Persist allowlisted enterprise endpoints, enqueue domain events transactionally, and deliver reliably."""

    def __init__(
        self,
        database: Any,
        *,
        credential_vault: Any | None = None,
        http_client: EgressHttpClient | None = None,
    ) -> None:
        self.database = database
        self.http_client = http_client or EgressHttpClient(database, credential_vault=credential_vault)
        self.servicenow = ServiceNowConnector(self.http_client)
        self.splunk = SplunkHecConnector(self.http_client)
        self.catalyst = CatalystCenterConnector(self.http_client)
        self.webhooks = WebhookAlertConnector(self.http_client)

    @staticmethod
    def _now() -> datetime:
        return datetime.now(timezone.utc)

    @staticmethod
    def _serialize_endpoint(row: Any) -> dict[str, Any]:
        item = dict(row)
        item["enabled"] = bool(item.get("enabled"))
        item["allow_private_egress"] = bool(item.get("allow_private_egress"))
        try:
            item["config"] = json.loads(item.pop("config_json", "{}") or "{}")
        except ValueError:
            item["config"] = {}
        return item

    def create_endpoint(self, payload: Mapping[str, Any], *, actor: str) -> dict[str, Any]:
        ctype = str(payload.get("connector_type") or "").strip().upper()
        if ctype not in _CONNECTOR_TYPES:
            raise IntegrationOutboxError("connector_type must be one of: " + ", ".join(sorted(_CONNECTOR_TYPES)))
        name = str(payload.get("name") or "").strip()[:120]
        base_url = str(payload.get("base_url") or "").strip().rstrip("/")
        allowed_host = str(payload.get("allowed_host") or "").strip().lower()[:256]
        if not all((name, base_url, allowed_host)):
            raise IntegrationOutboxError("name, base_url, and allowed_host are required")
        allow_private = 1 if payload.get("allow_private_egress") else 0
        # Validate target URL eagerly so broken/SSRF URLs never enter DB
        self.http_client._validate_target(f"{base_url}/", allowed_host, allow_private_egress=bool(allow_private))

        endpoint_id = "int_" + secrets.token_hex(10)
        project_id = str(payload.get("project_id") or "").strip()[:128] or None
        cred_id = str(payload.get("credential_id") or "").strip()[:128] or None
        mtls_id = str(payload.get("mtls_cert_credential_id") or "").strip()[:128] or None
        config = payload.get("config") if isinstance(payload.get("config"), Mapping) else {}
        enabled = 1 if payload.get("enabled", True) else 0
        now = self._now().isoformat()
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT INTO integration_endpoints(
                    endpoint_id, project_id, connector_type, name, base_url, allowed_host,
                    credential_id, mtls_cert_credential_id, allow_private_egress, config_json,
                    enabled, created_by, created_at, updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    endpoint_id, project_id, ctype, name, base_url, allowed_host,
                    cred_id, mtls_id, allow_private, json.dumps(dict(config), sort_keys=True),
                    enabled, str(actor or "owner")[:128], now, now,
                ),
            )
        return self.get_endpoint(endpoint_id)

    def get_endpoint(self, endpoint_id: str) -> dict[str, Any]:
        with self.database.connection() as conn:
            row = conn.execute(
                "SELECT * FROM integration_endpoints WHERE endpoint_id = ?",
                (endpoint_id,),
            ).fetchone()
        if row is None:
            raise IntegrationEndpointNotFound(f"Integration endpoint not found: {endpoint_id}")
        return self._serialize_endpoint(row)

    def list_endpoints(self, *, project_id: str | None = None, connector_type: str | None = None) -> list[dict[str, Any]]:
        clauses = ["1=1"]
        params: list[Any] = []
        if project_id:
            clauses.append("(project_id = ? OR project_id IS NULL)")
            params.append(project_id)
        if connector_type:
            clauses.append("connector_type = ?")
            params.append(str(connector_type).strip().upper())
        where_clause = " AND ".join(clauses)
        with self.database.connection() as conn:
            rows = conn.execute(
                f"SELECT * FROM integration_endpoints WHERE {where_clause} ORDER BY created_at DESC",
                tuple(params),
            ).fetchall()
        return [self._serialize_endpoint(r) for r in rows]

    @staticmethod
    def enqueue_in_tx(
        connection: Any,
        *,
        project_id: str | None,
        event_type: str,
        entity_type: str,
        entity_id: str,
        payload: Mapping[str, Any],
        idempotency_key: str | None = None,
    ) -> list[str]:
        """Enqueue domain event to all enabled matching endpoints inside the caller's DB transaction."""
        now = datetime.now(timezone.utc).isoformat()
        if project_id:
            endpoints = connection.execute(
                "SELECT endpoint_id, connector_type FROM integration_endpoints WHERE enabled = 1 AND (project_id = ? OR project_id IS NULL)",
                (project_id,),
            ).fetchall()
        else:
            endpoints = connection.execute(
                "SELECT endpoint_id, connector_type FROM integration_endpoints WHERE enabled = 1 AND project_id IS NULL"
            ).fetchall()
        created_ids: list[str] = []
        base_key = str(idempotency_key or f"{event_type}:{entity_id}")[:120]
        encoded_payload = json.dumps(dict(payload), sort_keys=True, separators=(",", ":"), default=str)
        for ep in endpoints:
            ctype = str(ep["connector_type"])
            if ctype == "CATALYST_CENTER":
                continue
            if ctype in {"PAGERDUTY", "SLACK"} and event_type not in {"DRIFT_SECURITY", "DRIFT_RESOLVED", "CHANGE_READY_FOR_APPROVAL", "PREFLIGHT_BLOCKED"}:
                continue
            oid = "obx_" + secrets.token_hex(10)
            connection.execute(
                """INSERT OR IGNORE INTO integration_outbox(
                    outbox_id, endpoint_id, project_id, event_type, entity_type, entity_id,
                    idempotency_key, payload_json, status, attempt_count, next_attempt_at, created_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    oid, ep["endpoint_id"], project_id, event_type, entity_type, entity_id,
                    base_key, encoded_payload, "PENDING", 0, now, now,
                ),
            )
            created_ids.append(oid)
        return created_ids

    def list_outbox(self, *, project_id: str | None = None, status: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        clauses = ["1=1"]
        params: list[Any] = []
        if project_id:
            clauses.append("(project_id = ? OR project_id IS NULL)")
            params.append(project_id)
        if status:
            clauses.append("status = ?")
            params.append(str(status).strip().upper())
        where_clause = " AND ".join(clauses)
        with self.database.connection() as conn:
            rows = conn.execute(
                f"SELECT * FROM integration_outbox WHERE {where_clause} ORDER BY created_at DESC LIMIT ?",
                tuple([*params, max(1, min(200, int(limit)))]),
            ).fetchall()
        items: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            try:
                item["payload"] = json.loads(item.pop("payload_json", "{}") or "{}")
            except ValueError:
                item["payload"] = {}
            items.append(item)
        return items

    def _deliver_one(self, endpoint: Mapping[str, Any], row: Mapping[str, Any]) -> dict[str, Any]:
        payload = json.loads(row["payload_json"] or "{}")
        ctype = str(endpoint["connector_type"]).upper()
        event_type = str(row["event_type"])
        if ctype == "SERVICENOW":
            return self.servicenow.dispatch_event(endpoint, event_type, payload)
        if ctype == "SPLUNK_HEC":
            return self.splunk.dispatch_event(endpoint, event_type, payload)
        if ctype in {"PAGERDUTY", "SLACK"}:
            return self.webhooks.dispatch_event(endpoint, event_type, payload)
        raise IntegrationOutboxError(f"Unsupported outbox connector {ctype}")

    def process_batch(self, *, limit: int = 20) -> dict[str, int]:
        """Deliver all due PENDING/RETRYING outbox items with bounded exponential backoff."""
        now_dt = self._now()
        now_iso = now_dt.isoformat()
        with self.database.connection() as conn:
            due_rows = conn.execute(
                """SELECT * FROM integration_outbox
                   WHERE status IN ('PENDING','RETRYING') AND next_attempt_at <= ?
                   ORDER BY created_at ASC LIMIT ?""",
                (now_iso, max(1, min(100, int(limit)))),
            ).fetchall()

        delivered = 0
        retrying = 0
        dead_lettered = 0
        for row in due_rows:
            row_dict = dict(row)
            try:
                endpoint = self.get_endpoint(row_dict["endpoint_id"])
            except IntegrationEndpointNotFound as exc:
                self._mark_failure(row_dict, str(exc), now_dt, force_dead=True)
                dead_lettered += 1
                continue
            if not endpoint["enabled"]:
                continue
            try:
                res = self._deliver_one(endpoint, row_dict)
                with self.database.transaction(immediate=True) as conn:
                    conn.execute(
                        "UPDATE integration_outbox SET status='DELIVERED', attempt_count=attempt_count+1, delivered_at=?, last_error=NULL WHERE outbox_id=?",
                        (now_iso, row_dict["outbox_id"]),
                    )
                    # Record external ServiceNow sys_id / number back onto ChangeRequest metadata when returned.
                    if endpoint["connector_type"] == "SERVICENOW" and row_dict["entity_type"] == "CHANGE_REQUEST":
                        sn_result = res.get("result") if isinstance(res.get("result"), dict) else res
                        sn_sys_id = sn_result.get("sys_id") or res.get("sys_id")
                        if sn_sys_id:
                            cr_row = conn.execute(
                                "SELECT metadata_json FROM change_requests WHERE change_id = ?",
                                (row_dict["entity_id"],),
                            ).fetchone()
                            if cr_row is not None:
                                try:
                                    meta = json.loads(cr_row["metadata_json"] or "{}")
                                except ValueError:
                                    meta = {}
                                meta["servicenow_sys_id"] = sn_sys_id
                                if sn_result.get("number"):
                                    meta["servicenow_number"] = sn_result["number"]
                                conn.execute(
                                    "UPDATE change_requests SET metadata_json = ? WHERE change_id = ?",
                                    (json.dumps(meta, sort_keys=True), row_dict["entity_id"]),
                                )
                delivered += 1
            except (IntegrationConnectorError, IntegrationOutboxError, ValueError) as exc:
                dead = self._mark_failure(row_dict, str(exc), now_dt)
                if dead:
                    dead_lettered += 1
                else:
                    retrying += 1
        return {"processed": len(due_rows), "delivered": delivered, "retrying": retrying, "dead_lettered": dead_lettered}

    def _mark_failure(self, row_dict: Mapping[str, Any], error_msg: str, now_dt: datetime, *, force_dead: bool = False) -> bool:
        attempts = int(row_dict.get("attempt_count") or 0) + 1
        if force_dead or attempts >= 5:
            status = "DEAD_LETTER"
            next_iso = now_dt.isoformat()
            dead = True
        else:
            delay = _BACKOFF_SECONDS[min(attempts - 1, len(_BACKOFF_SECONDS) - 1)]
            status = "RETRYING"
            next_iso = (now_dt + timedelta(seconds=delay)).isoformat()
            dead = False
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                "UPDATE integration_outbox SET status=?, attempt_count=?, next_attempt_at=?, last_error=? WHERE outbox_id=?",
                (status, attempts, next_iso, error_msg[:1000], row_dict["outbox_id"]),
            )
        return dead

    def retry_outbox_item(self, outbox_id: str) -> dict[str, Any]:
        now_iso = self._now().isoformat()
        with self.database.transaction(immediate=True) as conn:
            cur = conn.execute(
                "UPDATE integration_outbox SET status='PENDING', next_attempt_at=? WHERE outbox_id=? AND status IN ('RETRYING','DEAD_LETTER')",
                (now_iso, outbox_id),
            )
            if cur.rowcount != 1:
                raise IntegrationEndpointNotFound(f"Retryable outbox item not found: {outbox_id}")
        result = self.process_batch(limit=10)
        return {"outbox_id": outbox_id, **result}

    def sync_catalyst_center(self, endpoint_id: str, *, project_id: str, lab_id: str, actor: str) -> dict[str, Any]:
        """Pull live device inventory and SWIM matrix from Catalyst Center into NetRegress."""
        from lib.services.device_inventory import DeviceInventoryService
        from lib.services.firmware_compatibility import FirmwareCompatibilityPolicy

        endpoint = self.get_endpoint(endpoint_id)
        if endpoint["connector_type"] != "CATALYST_CENTER":
            raise IntegrationOutboxError("Endpoint is not a CATALYST_CENTER connector")
        payload = self.catalyst.fetch_inventory_and_swim(endpoint)
        inv = DeviceInventoryService(self.database)
        existing = {d["device_key"]: d for d in inv.list(project_id, lab_id=lab_id, include_archived=True)}
        synced_devices = 0
        for item in payload["devices"]:
            serial = str(item.get("serialNumber") or item.get("id") or item.get("hostname") or "").strip()
            if not serial:
                continue
            dkey = f"cat_{''.join(c if c.isalnum() or c in '._-' else '-' for c in serial)[:56]}"
            patch = {
                "name": str(item.get("hostname") or serial)[:120],
                "host": str(item.get("managementIpAddress") or "127.0.0.1"),
                "vendor": "Cisco",
                "model": str(item.get("platformId") or item.get("family") or "Catalyst"),
                "hardware_model": str(item.get("platformId") or item.get("family") or "Catalyst"),
                "firmware_version": str(item.get("softwareVersion") or "")[:80] or None,
                "location": str(item.get("locationName") or item.get("location") or "")[:120] or None,
            }
            if dkey in existing:
                inv.update(existing[dkey]["device_id"], patch, actor=actor)
            else:
                inv.create(
                    {
                        "project_id": project_id,
                        "lab_id": lab_id,
                        "device_key": dkey,
                        "device_type": "SWITCH" if "switch" in str(item.get("family") or "").lower() else "ROUTER",
                        **patch,
                    },
                    actor=actor,
                )
            synced_devices += 1

        matrix_rows = []
        for img in payload["images"]:
            fw_ver = str(img.get("version") or img.get("displayVersion") or "").strip()
            for fam in (img.get("applicableDevicesForImage") or []):
                hw = str(fam.get("productId") or fam.get("name") or "").strip()
                if fw_ver and hw:
                    matrix_rows.append({
                        "vendor": "Cisco",
                        "hardware_model": hw,
                        "firmware_version": fw_ver,
                        "support_tier": "RECOMMENDED" if img.get("isGoldenTagged") else "SUPPORTED",
                        "source": "CATALYST_CENTER",
                    })
        imported = FirmwareCompatibilityPolicy(self.database).import_matrix_entries(
            project_id, matrix_rows, actor=actor, default_source="CATALYST_CENTER",
        )
        return {"synced_devices": synced_devices, "imported_matrix_entries": imported["count"]}
