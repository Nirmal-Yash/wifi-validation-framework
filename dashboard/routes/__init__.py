"""Modular domain route registration helpers for the NetRegress API v1 blueprint."""
from __future__ import annotations

from ._context import ApiContext
from .changes import register_change_routes
from .infrastructure import register_infrastructure_routes
from .knowledge import register_knowledge_routes
from .pipelines import register_pipeline_routes
from .security import register_security_routes

__all__ = [
    "ApiContext",
    "register_change_routes",
    "register_infrastructure_routes",
    "register_knowledge_routes",
    "register_pipeline_routes",
    "register_security_routes",
]
