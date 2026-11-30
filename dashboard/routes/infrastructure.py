"""OpenTofu infrastructure workspace, plan, apply and reconciliation API v1 routes."""
from __future__ import annotations

from flask import Blueprint, jsonify, request, session

from lib.services.infrastructure_automation import (
    InfrastructureAutomationConflict,
    InfrastructureAutomationError,
    InfrastructureAutomationNotFound,
)
from ._context import ApiContext


def register_infrastructure_routes(api: Blueprint, ctx: ApiContext) -> None:
    """Register `/infrastructure/...` endpoints onto the API v1 blueprint."""
    ok = ctx.ok
    error = ctx.error
    require_permission = ctx.require_permission
    idempotency_preflight = ctx.idempotency_preflight
    idempotency_store_response = ctx.idempotency_store_response
    infrastructure_automation = ctx.infrastructure_automation
    project_repository = ctx.project_repository

    @api.get("/infrastructure/modules")
    def list_infrastructure_modules():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("infrastructure.read", project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND", "Project not found", 404)
        return ok({"items": infrastructure_automation.list_modules()})

    @api.get("/infrastructure/workspaces")
    def list_infrastructure_workspaces():
        project_id = str(request.args.get("project_id", "")).strip()
        lab_id = str(request.args.get("lab_id", "")).strip() or None
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("infrastructure.read", project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND", "Project not found", 404)
        try:
            return ok({"items": infrastructure_automation.list_workspaces(project_id, lab_id=lab_id)})
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)

    @api.post("/infrastructure/workspaces")
    def create_infrastructure_workspace():
        payload = request.get_json(silent=True) or {}
        required = {"project_id", "lab_id", "name", "module_key"}
        if not isinstance(payload, dict) or not required.issubset(payload) or set(payload) - (required | {"variables"}):
            return error("INVALID_REQUEST", "request must contain project_id, lab_id, name, module_key and optional variables", 400)
        project_id = str(payload.get("project_id", "")).strip()
        denied = require_permission("infrastructure.manage", project_id=project_id)
        if denied is not None:
            return denied
        scope = "/api/v1/infrastructure/workspaces"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = infrastructure_automation.create_workspace(
                project_id=project_id,
                lab_id=payload.get("lab_id"),
                name=payload.get("name"),
                module_key=payload.get("module_key"),
                variables=payload.get("variables", {}),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/infrastructure/workspaces/<workspace_id>")
    def get_infrastructure_workspace(workspace_id):
        try:
            item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        denied = require_permission("infrastructure.read", project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok(item)

    @api.post("/infrastructure/workspaces/<workspace_id>/plans")
    def create_infrastructure_plan(workspace_id):
        try:
            workspace_item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if workspace_item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or set(payload) - {"kind"}:
            return error("INVALID_REQUEST", "request may contain only kind (APPLY or DESTROY)", 400)
        kind = str(payload.get("kind", "APPLY")).upper()
        permission = "infrastructure.destroy" if kind == "DESTROY" else "infrastructure.manage"
        denied = require_permission(permission, project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        scope = f"/api/v1/infrastructure/workspaces/{workspace_id}/plans"
        body = {"workspace_id": workspace_id, "kind": kind}
        key, request_hash, cached, security_error = idempotency_preflight(scope, body)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = infrastructure_automation.create_plan(
                workspace_id,
                kind=kind,
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/infrastructure/plans")
    def list_infrastructure_plans():
        project_id = str(request.args.get("project_id", "")).strip()
        workspace_id = str(request.args.get("workspace_id", "")).strip() or None
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("infrastructure.read", project_id=project_id)
        if denied is not None:
            return denied
        try:
            return ok({"items": infrastructure_automation.list_plans(project_id, workspace_id=workspace_id)})
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_PLAN", str(exc), 422)

    @api.get("/infrastructure/plans/<plan_id>")
    def get_infrastructure_plan(plan_id):
        try:
            item = infrastructure_automation.get_plan(plan_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_PLAN", str(exc), 422)
        if item is None:
            return error("NOT_FOUND", "OpenTofu plan not found", 404)
        denied = require_permission("infrastructure.read", project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok(item)

    @api.post("/infrastructure/plans/<plan_id>/approve")
    def approve_infrastructure_plan(plan_id):
        try:
            plan = infrastructure_automation.get_plan(plan_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_PLAN", str(exc), 422)
        if plan is None:
            return error("NOT_FOUND", "OpenTofu plan not found", 404)
        denied = require_permission("infrastructure.approve", project_id=plan["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or set(payload) != {"plan_sha256", "confirmed"}:
            return error("INVALID_REQUEST", "request must contain plan_sha256 and confirmed", 400)
        scope = f"/api/v1/infrastructure/plans/{plan_id}/approve"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = infrastructure_automation.approve(
                plan_id,
                expected_plan_sha256=payload.get("plan_sha256"),
                confirmed=payload.get("confirmed"),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 200)
        return ok(item)

    @api.post("/infrastructure/plans/<plan_id>/apply")
    def apply_infrastructure_plan(plan_id):
        try:
            plan = infrastructure_automation.get_plan(plan_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_PLAN", str(exc), 422)
        if plan is None:
            return error("NOT_FOUND", "OpenTofu plan not found", 404)
        denied = require_permission("infrastructure.execute", project_id=plan["project_id"])
        if denied is not None:
            return denied
        if plan["kind"] == "DESTROY" or plan["summary"].get("requires_destroy_permission"):
            denied = require_permission("infrastructure.destroy", project_id=plan["project_id"])
            if denied is not None:
                return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or set(payload) != {"plan_sha256", "confirmed"}:
            return error("INVALID_REQUEST", "request must contain plan_sha256 and confirmed", 400)
        scope = f"/api/v1/infrastructure/plans/{plan_id}/apply"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = infrastructure_automation.apply(
                plan_id,
                expected_plan_sha256=payload.get("plan_sha256"),
                confirmed=payload.get("confirmed"),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
                destroy_authorized=True,
            )
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 200)
        return ok(item)

    @api.get("/infrastructure/workspaces/<workspace_id>/resources")
    def list_infrastructure_resource_bindings(workspace_id):
        try:
            workspace_item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if workspace_item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        denied = require_permission("infrastructure.read", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        try:
            return ok(infrastructure_automation.list_resource_bindings(workspace_id))
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)

    @api.post("/infrastructure/workspaces/<workspace_id>/resources")
    def create_infrastructure_resource_binding(workspace_id):
        try:
            workspace_item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if workspace_item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        denied = require_permission("infrastructure.manage", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        denied = require_permission("topology.read", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        required = {
            "resource_address", "topology_profile_id",
            "topology_revision_id", "topology_node_id",
        }
        allowed = required | {"expected_current_binding_id"}
        if not isinstance(payload, dict) or not required.issubset(payload) or set(payload) - allowed:
            return error("INVALID_REQUEST", "request must contain resource_address, topology_profile_id, topology_revision_id and topology_node_id", 400)
        scope = f"/api/v1/infrastructure/workspaces/{workspace_id}/resources"
        body = {"workspace_id": workspace_id, **payload}
        key, request_hash, cached, security_error = idempotency_preflight(scope, body)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = infrastructure_automation.create_resource_binding(
                workspace_id,
                resource_address=payload.get("resource_address"),
                topology_profile_id=payload.get("topology_profile_id"),
                topology_revision_id=payload.get("topology_revision_id"),
                topology_node_id=payload.get("topology_node_id"),
                expected_current_binding_id=payload.get("expected_current_binding_id"),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/infrastructure/workspaces/<workspace_id>/reconciliations")
    def list_infrastructure_reconciliations(workspace_id):
        try:
            workspace_item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if workspace_item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        denied = require_permission("infrastructure.read", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        try:
            return ok({"items": infrastructure_automation.list_reconciliations(workspace_id)})
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)

    @api.post("/infrastructure/workspaces/<workspace_id>/reconcile")
    def reconcile_infrastructure_workspace(workspace_id):
        try:
            workspace_item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if workspace_item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        denied = require_permission("infrastructure.reconcile", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if payload != {}:
            return error("INVALID_REQUEST", "reconciliation takes no caller-supplied state or provider data", 400)
        scope = f"/api/v1/infrastructure/workspaces/{workspace_id}/reconcile"
        body = {"workspace_id": workspace_id}
        key, request_hash, cached, security_error = idempotency_preflight(scope, body)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = infrastructure_automation.reconcile(
                workspace_id,
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 200)
        return ok(item)

    @api.post("/infrastructure/workspaces/<workspace_id>/recover")
    def recover_infrastructure_workspace(workspace_id):
        try:
            workspace_item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if workspace_item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        denied = require_permission("infrastructure.execute", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        denied = require_permission("infrastructure.reconcile", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or set(payload) != {"confirmed"} or payload.get("confirmed") is not True:
            return error("EXPLICIT_CONFIRMATION_REQUIRED", "Set confirmed=true after reviewing the partial apply and authorizing a refresh/recovery plan", 409)
        scope = f"/api/v1/infrastructure/workspaces/{workspace_id}/recover"
        body = {"workspace_id": workspace_id, "confirmed": True}
        key, request_hash, cached, security_error = idempotency_preflight(scope, body)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        actor = str((session.get("netregress_user") or {}).get("username", "local"))
        try:
            reconciliation = infrastructure_automation.reconcile(workspace_id, actor=actor)
            plan = infrastructure_automation.create_recovery_plan(
                workspace_id,
                reconciliation_id=reconciliation["reconciliation_id"],
                actor=actor,
            )
            item = {"reconciliation": reconciliation, "plan": plan}
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/infrastructure/workspaces/<workspace_id>/state")
    def inspect_infrastructure_workspace(workspace_id):
        try:
            workspace_item = infrastructure_automation.get_workspace(workspace_id)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_WORKSPACE", str(exc), 422)
        if workspace_item is None:
            return error("NOT_FOUND", "OpenTofu workspace not found", 404)
        denied = require_permission("infrastructure.read", project_id=workspace_item["project_id"])
        if denied is not None:
            return denied
        try:
            return ok(infrastructure_automation.inspect(workspace_id))
        except InfrastructureAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except InfrastructureAutomationConflict as exc:
            return error("INFRASTRUCTURE_CONFLICT", str(exc), 409)
        except InfrastructureAutomationError as exc:
            return error("INVALID_INFRASTRUCTURE_REQUEST", str(exc), 422)
