"""Shared service and security context passed from create_api_blueprint to domain route modules."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable


@dataclass(frozen=True, slots=True)
class ApiContext:
    """Typed container exposing core API helpers and domain services to modular route handlers."""

    auth: Any
    login_limiter: Any
    security_posture: Any
    project_repository: Any
    lab_repository: Any
    pipeline_service: Any
    preflight: Any
    infrastructure_automation: Any
    ok: Callable[[Any], Any]
    error: Callable[..., Any]
    require_permission: Callable[..., Any]
    idempotency_preflight: Callable[[str, dict[str, Any]], tuple[Any, Any, Any, Any]]
    idempotency_store_response: Callable[[str, str, str, Any, int], None]
