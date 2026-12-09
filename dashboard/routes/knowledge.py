"""Project & Topology Knowledge Vault and New-Joiner Onboarding routes."""
from __future__ import annotations

from flask import Blueprint, jsonify, request, session

from lib.services.project_knowledge import (
    ProjectKnowledgeConflict,
    ProjectKnowledgeError,
    ProjectKnowledgeNotFound,
)

from ._context import ApiContext


def register_knowledge_routes(api: Blueprint, ctx: ApiContext) -> None:
    ok = ctx.ok
    error = ctx.error
    require_permission = ctx.require_permission
    idempotency_preflight = ctx.idempotency_preflight
    idempotency_store_response = ctx.idempotency_store_response

    def _actor() -> str:
        raw = session.get("netregress_user") or {}
        return str(raw.get("username") or "local")

    @api.get("/knowledge/documents")
    def list_knowledge_documents():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("knowledge.read", project_id=project_id)
        if denied is not None:
            return denied
        try:
            items = ctx.project_knowledge.list_documents(
                project_id,
                topology_profile_id=str(request.args.get("topology_profile_id", "")).strip() or None,
                doc_type=str(request.args.get("doc_type", "")).strip() or None,
            )
        except ProjectKnowledgeError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        return ok({"items": items})

    @api.post("/knowledge/documents")
    def create_knowledge_document():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "request body must be a JSON object", 400)
        project_id = str(payload.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id is required", 400)
        denied = require_permission("knowledge.manage", project_id=project_id)
        if denied is not None:
            return denied
        scope = "/api/v1/knowledge/documents"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            doc = ctx.project_knowledge.create_document(payload, actor=_actor())
        except ProjectKnowledgeNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except ProjectKnowledgeConflict as exc:
            return error("DOCUMENT_CONFLICT", str(exc), 409)
        except ProjectKnowledgeError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, doc, 201)
        return ok(doc), 201

    @api.get("/knowledge/documents/<doc_id>")
    def get_knowledge_document(doc_id):
        try:
            doc = ctx.project_knowledge.get_document(doc_id)
        except ProjectKnowledgeNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        denied = require_permission("knowledge.read", project_id=doc["project_id"])
        if denied is not None:
            return denied
        return ok(doc)

    @api.post("/knowledge/documents/<doc_id>/revisions")
    def create_knowledge_revision(doc_id):
        try:
            doc = ctx.project_knowledge.get_document(doc_id)
        except ProjectKnowledgeNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        denied = require_permission("knowledge.manage", project_id=doc["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        scope = f"/api/v1/knowledge/documents/{doc_id}/revisions"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            rev = ctx.project_knowledge.add_revision(
                doc_id,
                content_md=payload.get("content_md", ""),
                actor=_actor(),
                adr_status=payload.get("adr_status"),
                linked_topology_sha256=payload.get("linked_topology_sha256"),
                linked_intent_sha256=payload.get("linked_intent_sha256"),
            )
        except ProjectKnowledgeError as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, rev, 201)
        return ok(rev), 201

    @api.post("/knowledge/documents/<doc_id>/publish")
    def publish_knowledge_revision(doc_id):
        try:
            doc = ctx.project_knowledge.get_document(doc_id)
        except ProjectKnowledgeNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        denied = require_permission("knowledge.publish", project_id=doc["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        revision_id = str(payload.get("revision_id", "")).strip()
        if not revision_id:
            return error("INVALID_REQUEST", "revision_id is required", 400)
        scope = f"/api/v1/knowledge/documents/{doc_id}/publish"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            rev = ctx.project_knowledge.publish_revision(doc_id, revision_id, actor=_actor())
        except ProjectKnowledgeNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except ProjectKnowledgeConflict as exc:
            return error("INVALID_TRANSITION", str(exc), 409)
        idempotency_store_response(scope, key, request_hash, rev, 200)
        return ok(rev)

    @api.get("/knowledge/onboarding/<project_id>")
    def get_project_onboarding(project_id):
        denied = require_permission("knowledge.read", project_id=project_id)
        if denied is not None:
            return denied
        try:
            checklist = ctx.project_knowledge.onboarding_checklist(project_id)
        except ProjectKnowledgeNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        return ok(checklist)
