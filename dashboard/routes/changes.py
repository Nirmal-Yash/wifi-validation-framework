"""ChangeRequest, Topology-Device Sync, Drift, Deploy-Readiness, Feature Flags, and Evidence Search routes."""
from __future__ import annotations

from flask import Blueprint, jsonify, request, session

from lib.services.change_request import ChangeRequestConflict, ChangeRequestError, ChangeRequestNotFound
from lib.services.drift_detection import DriftDetectionError, DriftRecordNotFound
from lib.services.evidence_search import EvidenceSearchError
from lib.services.feature_flags import FeatureFlagError
from lib.services.topology_device_sync import TopologyDeviceSyncError
from lib.services.topology_studio import TopologyStudioNotFound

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
                require_peer_approval=bool(payload.get("require_peer_approval", True)),
            )
        except ChangeRequestConflict as exc:
            return error("INVALID_TRANSITION", str(exc), 409)
        except ChangeRequestError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, updated, 200)
        return ok(updated)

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
