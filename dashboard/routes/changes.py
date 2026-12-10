"""ChangeRequest, Topology-Device Sync, Drift, Deploy-Readiness, Feature Flags, and Evidence Search routes."""
from __future__ import annotations

from flask import Blueprint, jsonify, request, session

from lib.platform.contracts import SecretStoreError
from lib.services.change_request import ChangeRequestConflict, ChangeRequestError, ChangeRequestNotFound
from lib.services.credential_vault import CredentialVaultError
from lib.services.drift_detection import DriftDetectionError, DriftRecordNotFound
from lib.services.evidence_search import EvidenceSearchError
from lib.services.feature_flags import FeatureFlagError, FeatureFlagPolicyError
from lib.services.firmware_compatibility import FirmwareCompatibilityError
from lib.services.integration_connectors import verify_webhook_hmac
from lib.services.integration_outbox import IntegrationEndpointNotFound, IntegrationOutboxError
from lib.services.topology_device_sync import TopologyDeviceSyncError
from lib.services.topology_studio import TopologyStudioNotFound
from lib.services.user_layout import UserLayoutError, UserLayoutNotFound

from ._context import ApiContext


def register_change_routes(api: Blueprint, ctx: ApiContext) -> None:
    ok = ctx.ok
    error = ctx.error
    require_permission = ctx.require_permission
    idempotency_preflight = ctx.idempotency_preflight
    idempotency_store_response = ctx.idempotency_store_response

    def _actor() -> str:
        raw = session.get("netregress_user") or {}
        return str(raw.get("username") or "local")

    @api.get("/changes")
    def list_change_requests():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("changes.read", project_id=project_id)
        if denied is not None:
            return denied
        lab_id = str(request.args.get("lab_id", "")).strip() or None
        status = str(request.args.get("status", "")).strip() or None
        try:
            items = ctx.change_requests.list(project_id, lab_id=lab_id, status=status)
        except ChangeRequestError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        return ok({"items": items})

    @api.post("/changes")
    def create_change_request():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "request body must be a JSON object", 400)
        project_id = str(payload.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id is required", 400)
        denied = require_permission("changes.manage", project_id=project_id)
        if denied is not None:
            return denied
        scope = "/api/v1/changes"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = ctx.change_requests.create(payload, actor=_actor())
        except ChangeRequestNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except ChangeRequestError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/changes/<change_id>")
    def get_change_request(change_id):
        try:
            item = ctx.change_requests.get(change_id)
        except ChangeRequestNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        denied = require_permission("changes.read", project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok(item)

    @api.post("/changes/<change_id>/transition")
    def transition_change_request(change_id):
        try:
            existing = ctx.change_requests.get(change_id)
        except ChangeRequestNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        payload = request.get_json(silent=True) or {}
        next_status = str(payload.get("status", "")).strip().upper()
        perm = "changes.approve" if next_status == "APPROVED" else "changes.manage"
        denied = require_permission(perm, project_id=existing["project_id"])
        if denied is not None:
            return denied
        scope = f"/api/v1/changes/{change_id}/transition"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            updated = ctx.change_requests.transition(
                change_id,
                status=next_status,
                actor=_actor(),
                comment=payload.get("comment"),
                require_peer_approval=True,
                require_comment=next_status in {"APPROVED", "REJECTED"},
            )
        except ChangeRequestConflict as exc:
            return error("INVALID_TRANSITION", str(exc), 409)
        except ChangeRequestError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, updated, 200)
        return ok(updated)

    @api.get("/changes/<change_id>/timeline")
    def get_change_timeline(change_id):
        try:
            item = ctx.change_requests.get(change_id)
        except ChangeRequestNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        denied = require_permission("changes.read", project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok({"items": ctx.change_requests.get_timeline(change_id)})

    @api.post("/topologies/<profile_id>/revisions/<revision_id>/sync-devices")
    def sync_topology_devices(profile_id, revision_id):
        profile = ctx.topology_device_sync.topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("devices.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        scope = f"/api/v1/topologies/{profile_id}/revisions/{revision_id}/sync-devices"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = ctx.topology_device_sync.sync_revision(
                profile_id,
                revision_id,
                lab_id=str(payload.get("lab_id", "")).strip() or None,
                default_host=str(payload.get("default_host", "127.0.0.1")).strip() or "127.0.0.1",
                actor=_actor(),
            )
        except TopologyStudioNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyDeviceSyncError as exc:
            return error("INVALID_SYNC_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)

    @api.get("/drift")
    def list_drift_records():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("devices.read", project_id=project_id)
        if denied is not None:
            return denied
        try:
            items = ctx.drift_detection.list(
                project_id,
                lab_id=str(request.args.get("lab_id", "")).strip() or None,
                device_id=str(request.args.get("device_id", "")).strip() or None,
                status=str(request.args.get("status", "")).strip() or None,
                severity=str(request.args.get("severity", "")).strip() or None,
            )
        except DriftDetectionError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        return ok({"items": items})

    @api.post("/drift/<drift_id>/resolve")
    def resolve_drift_record(drift_id):
        try:
            record = ctx.drift_detection.get(drift_id)
        except DriftRecordNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        denied = require_permission("drift.manage", project_id=record["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        scope = f"/api/v1/drift/{drift_id}/resolve"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            updated = ctx.drift_detection.resolve(
                drift_id,
                status=str(payload.get("status", "RESOLVED")),
                actor=_actor(),
                note=str(payload.get("note", "")),
            )
        except DriftDetectionError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, updated, 200)
        return ok(updated)

    @api.get("/deploy-readiness")
    def get_deploy_readiness():
        project_id = str(request.args.get("project_id", "")).strip()
        lab_id = str(request.args.get("lab_id", "")).strip()
        topology_revision_id = str(request.args.get("topology_revision_id", "")).strip()
        if not all((project_id, lab_id, topology_revision_id)):
            return error("INVALID_REQUEST", "project_id, lab_id, and topology_revision_id are required", 400)
        denied = require_permission("topology.read", project_id=project_id)
        if denied is not None:
            return denied
        intent_revision_id = str(request.args.get("intent_revision_id", "")).strip() or None
        report = ctx.deploy_readiness.evaluate(
            project_id,
            lab_id,
            topology_revision_id=topology_revision_id,
            intent_revision_id=intent_revision_id,
        )
        return ok(report)

    @api.put("/feature-flags/<flag_key>")
    def update_feature_flag(flag_key):
        payload = request.get_json(silent=True) or {}
        project_id = str(payload.get("project_id", "")).strip() or None
        denied = require_permission("changes.approve", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        scope = f"/api/v1/feature-flags/{flag_key}"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            updated = ctx.feature_flags.set_flag(
                flag_key,
                enabled=bool(payload.get("enabled")),
                actor=_actor(),
                project_id=project_id,
            )
        except FeatureFlagPolicyError as exc:
            return error("CONTROLLED_POLICY_LOCKED", str(exc), 409)
        except FeatureFlagError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, updated, 200)
        return ok(updated)

    @api.get("/search/evidence")
    def search_evidence():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("workspace.read", project_id=project_id)
        if denied is not None:
            return denied
        q = str(request.args.get("q", "")).strip()
        try:
            limit = int(request.args.get("limit", "25"))
        except ValueError:
            return error("INVALID_REQUEST", "limit must be an integer", 400)
        try:
            items = ctx.evidence_search.search(project_id, q, limit=limit)
        except EvidenceSearchError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        return ok({"items": items})

    @api.get("/drift/<drift_id>")
    def get_drift_record(drift_id):
        try:
            item = ctx.drift_detection.get(drift_id)
        except DriftRecordNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        denied = require_permission("devices.read", project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok(item)

    @api.post("/drift/reconcile")
    def reconcile_lab_drift():
        payload = request.get_json(silent=True) or {}
        project_id = str(payload.get("project_id") or "").strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id is required", 400)
        denied = require_permission("drift.manage", project_id=project_id)
        if denied is not None:
            return denied
        scope = "/api/v1/drift/reconcile"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        lab_id = str(payload.get("lab_id") or "").strip() or None
        result = ctx.drift_detection.reconcile_lab(project_id, lab_id=lab_id)
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)

    @api.get("/firmware/matrix")
    def list_firmware_matrix():
        project_id = str(request.args.get("project_id") or "").strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("devices.read", project_id=project_id)
        if denied is not None:
            return denied
        model = str(request.args.get("hardware_model") or "").strip() or None
        return ok({"items": ctx.firmware_compatibility.list_matrix(project_id, hardware_model=model)})

    @api.post("/firmware/matrix/import")
    def import_firmware_matrix():
        payload = request.get_json(silent=True) or {}
        project_id = str(payload.get("project_id") or "").strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id is required", 400)
        denied = require_permission("devices.manage", project_id=project_id)
        if denied is not None:
            return denied
        entries = payload.get("entries")
        if not isinstance(entries, list) or not entries:
            return error("INVALID_REQUEST", "entries must be a non-empty array", 400)
        scope = "/api/v1/firmware/matrix/import"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = ctx.firmware_compatibility.import_matrix_entries(project_id, entries, actor=_actor())
        except FirmwareCompatibilityError as exc:
            return error(exc.code, str(exc), 400)
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)

    @api.get("/integrations/endpoints")
    def list_integration_endpoints():
        project_id = str(request.args.get("project_id") or "").strip() or None
        denied = require_permission("integrations.read", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        ctype = str(request.args.get("connector_type") or "").strip() or None
        return ok({"items": ctx.integration_outbox.list_endpoints(project_id=project_id, connector_type=ctype)})

    @api.post("/integrations/endpoints")
    def create_integration_endpoint():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "request body must be a JSON object", 400)
        project_id = str(payload.get("project_id") or "").strip() or None
        denied = require_permission("integrations.manage", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        scope = "/api/v1/integrations/endpoints"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = ctx.integration_outbox.create_endpoint(payload, actor=_actor())
        except IntegrationOutboxError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/integrations/outbox")
    def list_integration_outbox():
        project_id = str(request.args.get("project_id") or "").strip() or None
        denied = require_permission("integrations.read", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        status = str(request.args.get("status") or "").strip() or None
        return ok({"items": ctx.integration_outbox.list_outbox(project_id=project_id, status=status)})

    @api.post("/integrations/outbox/process")
    def process_integration_outbox():
        payload = request.get_json(silent=True) or {}
        project_id = str(payload.get("project_id") or "").strip() or None
        denied = require_permission("integrations.manage", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        scope = "/api/v1/integrations/outbox/process"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        res = ctx.integration_outbox.process_batch(limit=int(payload.get("limit", 20)))
        idempotency_store_response(scope, key, request_hash, res, 200)
        return ok(res)

    @api.post("/integrations/outbox/<outbox_id>/retry")
    def retry_integration_outbox_item(outbox_id):
        payload = request.get_json(silent=True) or {}
        project_id = str(payload.get("project_id") or "").strip() or None
        denied = require_permission("integrations.manage", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        scope = f"/api/v1/integrations/outbox/{outbox_id}/retry"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            res = ctx.integration_outbox.retry_outbox_item(outbox_id)
        except IntegrationEndpointNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        idempotency_store_response(scope, key, request_hash, res, 200)
        return ok(res)

    @api.post("/integrations/catalyst-center/sync")
    def sync_catalyst_center():
        payload = request.get_json(silent=True) or {}
        project_id = str(payload.get("project_id") or "").strip()
        lab_id = str(payload.get("lab_id") or "").strip()
        endpoint_id = str(payload.get("endpoint_id") or "").strip()
        if not all((project_id, lab_id, endpoint_id)):
            return error("INVALID_REQUEST", "endpoint_id, project_id, and lab_id are required", 400)
        denied = require_permission("integrations.manage", project_id=project_id)
        if denied is not None:
            return denied
        scope = "/api/v1/integrations/catalyst-center/sync"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            res = ctx.integration_outbox.sync_catalyst_center(endpoint_id, project_id=project_id, lab_id=lab_id, actor=_actor())
        except IntegrationEndpointNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except Exception as exc:
            return error("CATALYST_SYNC_ERROR", str(exc), 502)
        idempotency_store_response(scope, key, request_hash, res, 200)
        return ok(res)

    @api.post("/integrations/servicenow/webhook")
    def servicenow_integration_webhook():
        endpoint_id = str(request.args.get("endpoint_id") or "").strip()
        if not endpoint_id:
            return error("INVALID_REQUEST", "endpoint_id query parameter is required", 400)
        try:
            endpoint = ctx.integration_outbox.get_endpoint(endpoint_id)
        except IntegrationEndpointNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        cfg = endpoint.get("config") or {}
        webhook_cred_id = cfg.get("webhook_secret_credential_id")
        try:
            _, secret = ctx.integration_outbox.http_client.resolve_vault_secret(webhook_cred_id)
        except (SecretStoreError, CredentialVaultError):
            secret = None
        if not secret:
            return error("WEBHOOK_UNCONFIGURED", "ServiceNow webhook HMAC secret credential not configured", 403)
        raw_body = request.get_data(cache=True) or b""
        if not verify_webhook_hmac(secret, raw_body, request.headers.get("X-NetRegress-Signature")):
            return error("INVALID_SIGNATURE", "Invalid webhook signature", 401)
        payload = request.get_json(silent=True) or {}
        correlation_id = str(payload.get("correlation_id") or payload.get("change_id") or payload.get("sys_id") or "").strip()
        if not correlation_id:
            return error("INVALID_REQUEST", "correlation_id is required", 400)
        approved = str(payload.get("state") or payload.get("decision") or "").strip().lower() in {"approved", "approve", "true", "3"}
        try:
            updated = ctx.change_requests.sync_external_approval(
                correlation_id,
                approved=approved,
                comment=str(payload.get("comment") or payload.get("work_notes") or ""),
                actor=f"servicenow:{endpoint['endpoint_id']}",
            )
        except ChangeRequestNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except ChangeRequestConflict as exc:
            return error("INVALID_TRANSITION", str(exc), 409)
        return ok(updated)

    @api.get("/topologies/revisions/<revision_id>/layout")
    def get_topology_user_layout(revision_id):
        project_id = str(request.args.get("project_id") or "").strip() or None
        denied = require_permission("topology.read", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        item = ctx.user_layouts.get_layout(_actor(), revision_id)
        return ok(item or {"topology_revision_id": revision_id, "positions": {}, "viewport": {}})

    @api.put("/topologies/revisions/<revision_id>/layout")
    def save_topology_user_layout(revision_id):
        payload = request.get_json(silent=True) or {}
        project_id = str(payload.get("project_id") or "").strip() or None
        denied = require_permission("topology.read", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        positions = payload.get("positions")
        if not isinstance(positions, dict):
            return error("INVALID_REQUEST", "positions object is required", 400)
        scope = f"/api/v1/topologies/revisions/{revision_id}/layout"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            saved = ctx.user_layouts.save_layout(
                _actor(),
                revision_id,
                positions=positions,
                viewport=payload.get("viewport") if isinstance(payload.get("viewport"), dict) else None,
            )
        except UserLayoutNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except UserLayoutError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, saved, 200)
        return ok(saved)

    @api.delete("/topologies/revisions/<revision_id>/layout")
    def reset_topology_user_layout(revision_id):
        project_id = str(request.args.get("project_id") or "").strip() or None
        denied = require_permission("topology.read", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        return ok(ctx.user_layouts.reset_layout(_actor(), revision_id))
