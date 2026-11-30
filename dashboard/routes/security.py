"""Runtime Security Posture and Cryptographic Audit Checkpoint API v1 routes."""
from __future__ import annotations

from flask import Blueprint, current_app, jsonify, session

from ._context import ApiContext


def register_security_routes(api: Blueprint, ctx: ApiContext) -> None:
    """Register `/security/posture` and `/security/audit-checkpoints` routes."""
    ok = ctx.ok
    error = ctx.error
    require_permission = ctx.require_permission
    idempotency_preflight = ctx.idempotency_preflight
    idempotency_store_response = ctx.idempotency_store_response
    security_posture = ctx.security_posture
    auth = ctx.auth
    login_limiter = ctx.login_limiter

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
        actor = str((session.get("netregress_user") or {}).get("username", "local"))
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
