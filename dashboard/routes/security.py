"""Runtime Security Posture, Cryptographic Audit Viewer/Export, and Enterprise OIDC API v1 routes."""
from __future__ import annotations

from flask import Blueprint, Response, current_app, jsonify, request, session

from lib.services.oidc_identity import OidcError, OidcNotFound

from ._context import ApiContext


def register_security_routes(api: Blueprint, ctx: ApiContext) -> None:
    """Register security posture, audit log query/export, and OIDC auth routes."""
    ok = ctx.ok
    error = ctx.error
    require_permission = ctx.require_permission
    idempotency_preflight = ctx.idempotency_preflight
    idempotency_store_response = ctx.idempotency_store_response
    security_posture = ctx.security_posture
    auth = ctx.auth
    login_limiter = ctx.login_limiter

    def _actor() -> str:
        raw = session.get("netregress_user") or {}
        return str(raw.get("username") or "local")

    @api.get("/security/posture")
    def get_security_posture():
        denied = require_permission("audit.read", global_scope=True)
        if denied is not None:
            return denied
        return ok(
            security_posture.posture(
                app_config=current_app.config,
                auth_required=auth.required,
                rate_limiter=login_limiter,
            )
        )

    @api.post("/security/audit-checkpoints")
    def create_security_audit_checkpoint():
        denied = require_permission("audit.read", global_scope=True)
        if denied is not None:
            return denied
        denied = require_permission("users.manage", global_scope=True)
        if denied is not None:
            return denied
        scope = "/api/v1/security/audit-checkpoints"
        actor = _actor()
        key, request_hash, cached, security_error = idempotency_preflight(scope, {"actor": actor})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = security_posture.record_audit_checkpoint(actor)
        except (ValueError, RuntimeError) as exc:
            return error("AUDIT_CHAIN_ERROR", str(exc), 409)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/audit-events")
    def list_audit_events():
        project_id = str(request.args.get("project_id", "")).strip() or None
        denied = require_permission("audit.read", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        try:
            limit = int(request.args.get("limit", "100"))
            offset = int(request.args.get("offset", "0"))
        except ValueError:
            return error("INVALID_REQUEST", "limit and offset must be integers", 400)
        data = security_posture.list_audit_events(
            actor=str(request.args.get("actor", "")).strip() or None,
            action=str(request.args.get("action", "")).strip() or None,
            resource_type=str(request.args.get("resource_type", "")).strip() or None,
            resource_id=str(request.args.get("resource_id", "")).strip() or None,
            project_id=project_id,
            from_ts=str(request.args.get("from_ts", "")).strip() or None,
            to_ts=str(request.args.get("to_ts", "")).strip() or None,
            limit=limit,
            offset=offset,
        )
        return ok(data)

    @api.get("/audit-events/export")
    def export_audit_events():
        project_id = str(request.args.get("project_id", "")).strip() or None
        denied = require_permission("audit.export", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        fmt = str(request.args.get("format", "json")).strip().lower()
        if fmt not in {"json", "csv"}:
            return error("INVALID_REQUEST", "format must be json or csv", 400)
        body, mimetype = security_posture.export_audit_events(
            fmt=fmt,
            actor=str(request.args.get("actor", "")).strip() or None,
            action=str(request.args.get("action", "")).strip() or None,
            resource_type=str(request.args.get("resource_type", "")).strip() or None,
            resource_id=str(request.args.get("resource_id", "")).strip() or None,
            project_id=project_id,
            from_ts=str(request.args.get("from_ts", "")).strip() or None,
            to_ts=str(request.args.get("to_ts", "")).strip() or None,
        )
        ctx.identity.record_audit(
            _actor(),
            "AUDIT_EVENTS_EXPORTED",
            "AUDIT_LOG",
            project_id or "global",
            {"format": fmt},
        )
        ext = "csv" if fmt == "csv" else "json"
        return Response(
            body,
            status=200,
            mimetype=mimetype,
            headers={"Content-Disposition": f'attachment; filename="netregress-audit.{ext}"'},
        )

    @api.get("/auth/oidc/providers")
    def list_public_oidc_providers():
        return ok({"items": ctx.oidc_identity.list_public_providers()})

    @api.post("/auth/oidc/<provider_id>/authorize")
    def oidc_authorize(provider_id):
        payload = request.get_json(silent=True) or {}
        redirect_uri = str(payload.get("redirect_uri") or f"{request.host_url.rstrip('/')}/api/v1/auth/oidc/{provider_id}/callback").strip()
        try:
            data = ctx.oidc_identity.start_authorization(provider_id, redirect_uri=redirect_uri)
        except OidcNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except OidcError as exc:
            return error("OIDC_ERROR", str(exc), 400)
        return ok(data)

    @api.get("/auth/oidc/<provider_id>/callback")
    def oidc_callback(provider_id):
        code = str(request.args.get("code", "")).strip()
        state = str(request.args.get("state", "")).strip()
        if not code or not state:
            return error("OIDC_ERROR", "code and state query parameters are required", 400)
        try:
            result = ctx.oidc_identity.complete_callback(
                provider_id,
                code=code,
                state=state,
                redirect_uri=str(request.args.get("redirect_uri", "")).strip() or None,
                identity_store=ctx.identity,
            )
        except OidcNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except OidcError as exc:
            return error("OIDC_AUTH_FAILED", str(exc), 401)
        session_payload = ctx.establish_user_session(result["username"])
        if session_payload is None:
            return error("ACCOUNT_INACTIVE", "authenticated OIDC user account is inactive", 403)
        return ok({
            **session_payload,
            "oidc_provider_id": provider_id,
            "oidc_issuer": result["issuer"],
        })

    @api.get("/admin/oidc/providers")
    def list_admin_oidc_providers():
        denied = require_permission("users.read", global_scope=True)
        if denied is not None:
            return denied
        return ok({"items": ctx.oidc_identity.list_providers()})

    @api.post("/admin/oidc/providers")
    def create_admin_oidc_provider():
        denied = require_permission("users.manage", global_scope=True)
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "request body must be a JSON object", 400)
        scope = "/api/v1/admin/oidc/providers"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = ctx.oidc_identity.create_provider(payload, actor=_actor())
        except OidcError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201
