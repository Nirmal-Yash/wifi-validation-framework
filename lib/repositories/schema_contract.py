"""Runtime contract for the Alembic-managed SQLite schema.

The migration scripts define how this contract evolves. This module verifies
that the physical database matches the required head; it never repairs drift.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass


EXPECTED_TABLE_COLUMNS = {
    "schema_meta": ("key", "value"),
    "environment_snapshots": (
        "snapshot_id", "host_os", "kernel", "python_version",
        "repository_commit", "configuration_hash", "tools_json",
    ),
    "config_snapshots": (
        "snapshot_id", "resolved_config_json", "configuration_hash",
    ),
    "runs": (
        "run_id", "display_id", "firmware_version", "lab_id",
        "validation_profile", "selected_tests_json",
        "test_definition_versions_json", "resolved_config_json",
        "configuration_hash", "repository_commit", "lifecycle", "outcome",
        "environment_health", "environment_snapshot_id", "config_snapshot_id",
        "created_at", "started_at", "completed_at", "provenance",
        "failure_class", "failure_reason", "execution_pid", "source_run_id", "project_id", "change_request_id",
    ),
    "attempts": (
        "attempt_id", "run_id", "number", "started_at", "completed_at",
    ),
    "test_results": (
        "test_result_id", "run_id", "attempt_id", "test_id", "node_id",
        "test_version", "status", "criticality", "severity", "evidence_state",
        "error_reason", "started_at", "completed_at", "provenance",
        "failure_class", "failure_reason", "execution_pid",
        "execution_metadata_json",
    ),
    "metrics": (
        "metric_id", "test_result_id", "name", "unit", "authoritative",
    ),
    "samples": (
        "sample_id", "metric_id", "sequence", "value", "status", "warmup",
        "retried", "captured_at", "metadata_json",
    ),
    "artifacts": (
        "artifact_id", "run_id", "test_result_id", "test_node_id", "attempt_id",
        "artifact_type", "path", "sha256", "size_bytes", "evidence_state",
        "display_name", "created_at", "sensitivity_class", "retain_until",
        "soft_deleted_at", "provenance", "failure_class", "failure_reason",
        "execution_pid",
    ),
    "lifecycle_events": (
        "event_id", "run_id", "attempt_id", "test_result_id", "event_type",
        "occurred_at", "details_json",
    ),
    "run_baselines": (
        "baseline_id", "name", "baseline_run_id", "status", "device_scope",
        "firmware_major_scope", "test_suite_version", "lab_class",
        "promoted_by", "promoted_at", "superseded_by", "provenance",
    ),
    "legacy_migration_records": (
        "source_table", "source_row_id", "target_run_id", "target_result_id",
        "imported_at",
    ),
    "sync_queue": (
        "envelope_id", "runner_id", "run_id", "kind", "schema_version",
        "idempotency_key", "payload_json", "payload_sha256", "state",
        "attempt_count", "next_attempt_at", "leased_at", "last_error",
        "created_at", "updated_at",
    ),
    "release_waivers": (
        "waiver_id", "scope", "target_id", "issue_code", "reason",
        "created_by", "created_at", "expires_at", "audit_reference", "active",
    ),
    "organizations": ("organization_id", "slug", "name", "status", "created_at", "updated_at"),
    "projects": ("project_id", "organization_id", "slug", "name", "status", "created_at", "updated_at", "governance_mode"),
    "labs": (
        "lab_id", "project_id", "name", "provider_id", "topology_version", "status",
        "created_at", "updated_at", "runtime_state", "last_health_checked_at",
        "last_health_summary", "provision_profile", "controller_version",
    ),
    "project_memberships": ("username", "project_id", "role", "created_at", "created_by"),
    "users": ("username", "email", "display_name", "password_hash", "status", "workspace_scope", "created_at", "updated_at", "created_by", "activated_at", "password_changed_at"),
    "roles": ("role_id", "name", "scope_type", "description", "is_system", "created_at", "updated_at", "created_by"),
    "permissions": ("code", "resource", "action", "description"),
    "role_permissions": ("role_id", "permission_code"),
    "role_assignments": ("username", "role_id", "scope_type", "scope_id", "created_at", "created_by"),
    "user_sessions": ("session_hash", "username", "created_at", "last_seen_at", "expires_at", "revoked_at"),
    "invitation_tokens": ("token_hash", "username", "created_at", "expires_at", "created_by", "consumed_at"),
    "password_reset_tokens": ("token_hash", "username", "created_at", "expires_at", "created_by", "consumed_at"),
    "audit_events": ("audit_id", "actor_username", "action", "resource_type", "resource_id", "details_json", "occurred_at"),
    "managed_credentials": ("credential_id", "project_id", "device_id", "label", "credential_type", "username", "secret_provider", "secret_reference", "status", "verification_status", "last_verified_at", "verification_summary", "rotated_at", "created_at", "updated_at", "created_by", "updated_by"),
    "configuration_schemas": ("schema_record_id", "project_id", "schema_id", "version", "name", "definition_json", "status", "created_at", "created_by"),
    "configuration_profiles": ("profile_id", "project_id", "name", "description", "scope_type", "scope_id", "schema_record_id", "status", "created_at", "updated_at", "created_by", "updated_by"),
    "configuration_revisions": ("revision_id", "profile_id", "schema_record_id", "revision_number", "values_json", "configuration_hash", "provenance_json", "parent_revision_id", "status", "created_at", "created_by", "published_at", "published_by"),
    "configuration_assignments": ("assignment_id", "project_id", "target_type", "target_id", "profile_id", "revision_id", "assigned_at", "assigned_by"),
    "devices": ("device_id", "project_id", "lab_id", "device_key", "name", "device_type", "host", "port", "vendor", "model", "username", "credential_id", "capabilities_json", "metadata_json", "status", "created_at", "updated_at", "created_by", "updated_by", "firmware_version", "hardware_model", "compatible_firmware_versions_json", "location", "zone", "logical_node_id"),
    "device_observation_snapshots": ("observation_id", "project_id", "lab_id", "device_id", "source", "captured_at", "payload_json", "payload_sha256", "observed_by", "created_at"),
    "provider_observation_snapshots": ("observation_id", "project_id", "lab_id", "binding_id", "provider_id", "observed_at", "payload_json", "payload_sha256", "observed_by", "created_at"),
    "topology_profiles": ("profile_id", "project_id", "name", "description", "scope_type", "scope_id", "lab_id", "status", "created_at", "updated_at", "created_by", "updated_by"),
    "topology_revisions": ("revision_id", "profile_id", "revision_number", "definition_json", "content_sha256", "status", "created_at", "created_by", "published_at", "published_by"),
    "topology_native_sources": ("source_id", "project_id", "profile_id", "revision_id", "format", "format_version", "filename", "sha256", "size_bytes", "source_bytes", "codec_name", "codec_version", "mapping_json", "compatibility_report_json", "imported_at", "imported_by"),
    "topology_source_artifacts": ("source_id", "project_id", "profile_id", "topology_revision_id", "topology_content_sha256", "format_id", "format_version", "filename", "sha256", "size_bytes", "source_bytes", "codec_name", "codec_version", "metadata_json", "imported_at", "imported_by"),
    "topology_source_assets": ("asset_id", "source_id", "relative_path", "media_type", "sha256", "size_bytes", "content_bytes", "created_at"),
    "topology_presentation_revisions": ("presentation_id", "project_id", "profile_id", "topology_revision_id", "revision_number", "schema_version", "topology_content_sha256", "presentation_json", "presentation_sha256", "source_artifact_id", "status", "created_at", "created_by", "published_at", "published_by"),
    "network_intent_profiles": ("profile_id", "project_id", "topology_profile_id", "name", "description", "scope_type", "scope_id", "lab_id", "status", "created_at", "updated_at", "created_by", "updated_by"),
    "network_intent_revisions": ("revision_id", "profile_id", "topology_revision_id", "topology_content_sha256", "schema_version", "revision_number", "definition_json", "intent_sha256", "provenance_json", "parent_revision_id", "status", "created_at", "created_by", "published_at", "published_by"),
    "device_capability_reports": ("report_id", "project_id", "device_id", "provider_id", "platform", "software_version", "adapter_name", "adapter_version", "source_type", "capabilities_json", "capability_sha256", "observed_at", "recorded_at", "recorded_by"),
    "native_topology_reconciliations": (
        "reconciliation_id", "project_id", "profile_id", "topology_revision_id",
        "presentation_id", "source_id", "status", "reconciliation_sha256",
        "details_json", "created_at", "created_by",
    ),
    "native_configuration_snapshots": (
        "snapshot_id", "project_id", "profile_id", "topology_revision_id",
        "topology_content_sha256", "logical_node_id", "device_id",
        "capability_report_id", "capability_sha256", "adapter_id", "adapter_version",
        "platform", "software_version", "configuration_kind", "format_id", "filename",
        "content_bytes", "sha256", "size_bytes", "metadata_json", "created_at", "created_by",
    ),
    "ansible_automation_plans": ("plan_id", "project_id", "lab_id", "profile_id", "revision_id", "plan_sha256", "plan_json", "validation_json", "status", "created_at", "updated_at", "created_by", "approved_at", "approved_by", "change_request_id"),
    "ansible_automation_approvals": ("approval_id", "plan_id", "plan_sha256", "approved_by", "confirmed_at"),
    "ansible_automation_executions": ("execution_id", "plan_id", "approval_id", "plan_sha256", "status", "result_json", "started_at", "completed_at", "executed_by"),
    "gns3_lab_bindings": ("binding_id", "project_id", "lab_id", "endpoint_url", "gns3_project_id", "controller_device_id", "credential_id", "status", "created_at", "updated_at", "created_by", "updated_by", "provider_id", "provider_workspace_id"),
    "topology_provider_mappings": ("mapping_id", "project_id", "lab_id", "profile_id", "resource_type", "logical_id", "provider_resource_id", "template_id", "created_at", "updated_at"),
    "topology_apply_records": ("apply_id", "project_id", "lab_id", "profile_id", "revision_id", "content_sha256", "status", "plan_json", "observed_before_json", "observed_after_json", "result_json", "created_at", "started_at", "completed_at", "created_by"),
    "device_configuration_deployments": ("deployment_id", "project_id", "lab_id", "device_id", "profile_id", "revision_id", "schema_record_id", "configuration_hash", "status", "plan_json", "result_json", "created_at", "started_at", "completed_at", "created_by", "change_request_id"),
    "performance_policy_profiles": ("policy_profile_id", "project_id", "name", "description", "scope_type", "scope_id", "status", "created_at", "updated_at", "created_by", "updated_by"),
    "performance_policy_revisions": ("revision_id", "policy_profile_id", "revision_number", "policy_json", "policy_hash", "status", "created_at", "created_by", "published_at", "published_by"),
    "performance_policy_assignments": ("assignment_id", "project_id", "lab_id", "policy_profile_id", "revision_id", "assigned_at", "assigned_by"),
    "pipeline_definitions": ("pipeline_id", "project_id", "lab_id", "name", "description", "status", "created_at", "updated_at", "created_by", "updated_by"),
    "pipeline_revisions": ("revision_id", "pipeline_id", "revision_number", "definition_json", "definition_sha256", "status", "created_at", "created_by", "published_at", "published_by"),
    "pipeline_executions": ("execution_id", "project_id", "lab_id", "pipeline_id", "revision_id", "definition_sha256", "status", "inputs_json", "result_json", "linked_run_id", "idempotency_key", "created_at", "started_at", "completed_at", "created_by", "worker_id", "lease_expires_at", "heartbeat_at", "attempt_count", "last_error", "change_request_id"),
    "pipeline_steps": ("execution_id", "step_key", "ordinal", "step_type", "status", "definition_json", "result_json", "max_attempts", "attempt_count", "timeout_seconds", "next_attempt_at", "worker_id", "lease_expires_at", "created_at", "started_at", "completed_at", "last_error"),
    "pipeline_step_attempts": ("step_attempt_id", "execution_id", "step_key", "attempt_number", "status", "worker_id", "started_at", "completed_at", "result_json", "error_summary"),
    "opentofu_workspaces": (
        "workspace_id", "project_id", "lab_id", "name", "module_key", "module_sha256",
        "variables_json", "status", "created_at", "updated_at", "created_by",
    ),
    "opentofu_plans": (
        "plan_id", "workspace_id", "project_id", "lab_id", "kind", "plan_sha256",
        "plan_file", "summary_json", "status", "created_at", "created_by",
        "approved_at", "approved_by", "reconciliation_id",
    ),
    "opentofu_approvals": (
        "approval_id", "plan_id", "plan_sha256", "approved_by", "confirmed_at",
    ),
    "opentofu_executions": (
        "execution_id", "plan_id", "plan_sha256", "status", "result_json",
        "started_at", "completed_at", "executed_by",
    ),
    "infrastructure_resource_bindings": (
        "binding_id", "workspace_id", "project_id", "lab_id", "resource_address",
        "resource_type", "topology_profile_id", "topology_revision_id", "topology_node_id",
        "status", "superseded_by", "created_at", "created_by",
    ),
    "infrastructure_reconciliations": (
        "reconciliation_id", "workspace_id", "project_id", "lab_id", "status",
        "state_sha256", "refresh_plan_sha256", "resource_count", "drift_count",
        "orphan_count", "missing_count", "details_json", "created_at", "created_by",
    ),
    "auth_rate_limits": (
        "rate_key", "attempts_json", "blocked_until", "block_count", "updated_at",
    ),
    "security_audit_checkpoints": (
        "checkpoint_id", "prev_checkpoint_id", "prev_chain_sha256",
        "last_audit_id", "event_count", "chain_sha256", "created_at", "created_by",
    ),
    "change_requests": (
        "change_id", "project_id", "lab_id", "title", "description", "change_type",
        "status", "topology_profile_id", "topology_revision_id", "topology_content_sha256",
        "intent_profile_id", "intent_revision_id", "configuration_profile_id",
        "configuration_revision_id", "target_firmware_version", "created_by", "created_at",
        "approved_by", "approved_at", "deployed_at", "updated_at", "approval_comment", "metadata_json",
    ),
    "feature_flags": (
        "flag_key", "scope_type", "scope_id", "enabled", "config_json", "updated_by", "updated_at",
    ),
    "drift_records": (
        "drift_id", "project_id", "lab_id", "device_id", "observation_id",
        "config_revision_id", "intent_revision_id", "expected_hash", "observed_hash",
        "drift_fields_json", "severity", "status", "detected_at",
        "resolved_at", "resolved_by", "resolution_note", "occurrence_count", "ignored",
    ),
    "project_documents": (
        "doc_id", "project_id", "topology_profile_id", "device_id", "doc_type",
        "slug", "title", "status", "created_at", "created_by", "updated_at",
    ),
    "project_document_revisions": (
        "revision_id", "doc_id", "revision_number", "content_md", "content_sha256",
        "adr_status", "linked_topology_sha256", "linked_intent_sha256", "status",
        "created_at", "created_by", "published_at", "published_by",
    ),
    "evidence_fts": (
        "entity_type", "entity_id", "project_id", "run_id", "device_id", "title", "body",
    ),
    "oidc_providers": (
        "provider_id", "provider_type", "display_name", "issuer_url", "client_id",
        "client_secret_credential_id", "tenant_id", "allowed_domains_json",
        "default_role_id", "scopes", "enabled", "created_at", "updated_at", "created_by",
    ),
    "oidc_auth_states": (
        "state_id", "provider_id", "code_verifier", "nonce", "redirect_uri", "expires_at", "consumed_at",
    ),
    "user_identities": (
        "identity_id", "username", "provider_id", "issuer", "subject", "email", "last_login_at", "created_at",
    ),
    "user_topology_layouts": (
        "layout_id", "username", "topology_revision_id", "positions_json", "viewport_json", "updated_at",
    ),
    "integration_endpoints": (
        "endpoint_id", "project_id", "connector_type", "name", "base_url", "allowed_host",
        "credential_id", "mtls_cert_credential_id", "allow_private_egress", "config_json",
        "enabled", "created_by", "created_at", "updated_at",
    ),
    "integration_outbox": (
        "outbox_id", "endpoint_id", "project_id", "event_type", "entity_type", "entity_id",
        "idempotency_key", "payload_json", "status", "attempt_count", "next_attempt_at",
        "delivered_at", "last_error", "created_at",
    ),
    "firmware_compatibility_matrix": (
        "matrix_id", "project_id", "vendor", "hardware_model", "firmware_version",
        "support_tier", "notes", "source", "created_by", "created_at", "updated_at",
    ),
    "worker_heartbeats": (
        "worker_id", "worker_type", "status", "poll_interval_seconds", "last_heartbeat_at",
        "last_cycle_at", "processed_steps_total", "processed_outbox_total",
        "reconciled_drifts_total", "last_error", "updated_at",
    ),
}

EXPECTED_TRIGGERS = (
    "trg_runs_project_scope_insert",
    "trg_runs_project_scope_update",
    "trg_projects_prevent_delete_with_runs",
    "trg_audit_events_no_update",
    "trg_audit_events_no_delete",
    "trg_managed_credentials_no_delete",
    "trg_configuration_schemas_no_delete",
    "trg_configuration_revisions_immutable",
    "trg_configuration_revisions_no_delete",
    "trg_configuration_assignments_no_delete",
    "trg_devices_credential_scope_insert",
    "trg_devices_credential_scope_update",
    "trg_devices_no_delete",
    "trg_performance_policy_revisions_immutable",
    "trg_performance_policy_revisions_no_delete",
    "trg_performance_policy_assignments_no_delete",
    "trg_topology_profiles_no_delete",
    "trg_topology_revisions_immutable",
    "trg_topology_revisions_no_delete",
    "trg_topology_native_sources_scope_insert",
    "trg_topology_native_sources_immutable",
    "trg_topology_native_sources_no_delete",
    "trg_network_intent_profiles_scope_insert",
    "trg_network_intent_profiles_no_delete",
    "trg_network_intent_profiles_identity_immutable",
    "trg_network_intent_revisions_scope_insert",
    "trg_network_intent_revisions_immutable",
    "trg_network_intent_revisions_published_immutable",
    "trg_network_intent_revisions_no_delete",
    "trg_device_capability_reports_scope_insert",
    "trg_device_capability_reports_immutable",
    "trg_device_capability_reports_no_delete",
    "trg_native_topology_reconciliations_scope_insert",
    "trg_native_topology_reconciliations_immutable",
    "trg_native_topology_reconciliations_no_delete",
    "trg_native_config_scope_insert",
    "trg_native_config_immutable",
    "trg_native_config_no_delete",
    "trg_ansible_automation_plans_scope_insert",
    "trg_ansible_automation_plans_identity_immutable",
    "trg_ansible_automation_plans_state_transition",
    "trg_ansible_automation_plans_no_delete",
    "trg_ansible_automation_plans_approval_immutable",
    "trg_ansible_automation_approvals_scope_insert",
    "trg_ansible_automation_approvals_immutable",
    "trg_ansible_automation_approvals_no_delete",
    "trg_ansible_automation_executions_scope_insert",
    "trg_ansible_automation_executions_identity_immutable",
    "trg_ansible_automation_executions_state_transition",
    "trg_ansible_automation_executions_no_delete",
    "trg_ansible_automation_executions_final_immutable",
    "trg_gns3_bindings_credential_scope_insert",
    "trg_gns3_bindings_credential_scope_update",
    "trg_gns3_bindings_no_delete",
    "trg_provider_bindings_workspace_insert",
    "trg_provider_bindings_workspace_update",
    "trg_topology_provider_mappings_scope_insert",
    "trg_topology_provider_mappings_scope_update",
    "trg_topology_provider_mappings_no_delete",
    "trg_topology_apply_scope_insert",
    "trg_topology_apply_identity_immutable",
    "trg_topology_apply_no_delete",
    "trg_device_config_deployments_scope_insert",
    "trg_device_config_deployments_identity_immutable",
    "trg_device_config_deployments_final_immutable",
    "trg_device_config_deployments_no_delete",
    "trg_pipeline_definitions_no_delete",
    "trg_pipeline_revisions_published_immutable",
    "trg_pipeline_revisions_no_delete",
    "trg_pipeline_execution_scope_insert",
    "trg_pipeline_execution_run_scope_insert",
    "trg_pipeline_execution_run_scope_update",
    "trg_pipeline_execution_identity_immutable",
    "trg_pipeline_executions_no_delete",
    "trg_pipeline_steps_identity_immutable",
    "trg_pipeline_steps_no_delete",
    "trg_pipeline_step_attempts_final_immutable",
    "trg_pipeline_step_attempts_no_delete",
    "trg_topology_source_artifacts_scope_insert",
    "trg_topology_source_artifacts_immutable",
    "trg_topology_source_artifacts_no_delete",
    "trg_topology_source_assets_immutable",
    "trg_topology_source_assets_no_delete",
    "trg_topology_presentation_scope_insert",
    "trg_topology_presentation_identity_immutable",
    "trg_topology_presentation_state_transition",
    "trg_topology_presentation_publish_scope",
    "trg_topology_presentation_publish_metadata",
    "trg_topology_presentation_published_immutable",
    "trg_topology_presentation_no_delete",
    "trg_opentofu_workspace_scope_insert",
    "trg_opentofu_workspace_identity_immutable",
    "trg_opentofu_workspace_state_transition",
    "trg_opentofu_workspace_no_delete",
    "trg_opentofu_plan_scope_insert",
    "trg_opentofu_plan_identity_immutable",
    "trg_opentofu_plan_state_transition",
    "trg_opentofu_plan_approval_immutable",
    "trg_opentofu_plan_no_delete",
    "trg_opentofu_approval_scope_insert",
    "trg_opentofu_approvals_immutable",
    "trg_opentofu_approvals_no_delete",
    "trg_opentofu_execution_scope_insert",
    "trg_opentofu_execution_identity_immutable",
    "trg_opentofu_execution_state_transition",
    "trg_opentofu_execution_final_immutable",
    "trg_opentofu_executions_no_delete",
    "trg_infra_binding_scope_insert",
    "trg_infra_binding_identity_immutable",
    "trg_infra_binding_state_transition",
    "trg_infra_binding_no_delete",
    "trg_infra_reconciliation_scope_insert",
    "trg_infra_reconciliations_immutable",
    "trg_infra_reconciliations_no_delete",
    "trg_opentofu_recovery_plan_scope_insert",
    "trg_opentofu_recovery_plan_reference_immutable",
    "trg_device_observations_scope_insert",
    "trg_device_observations_immutable",
    "trg_device_observations_no_delete",
    "trg_provider_observations_scope_insert",
    "trg_provider_observations_immutable",
    "trg_provider_observations_no_delete",
    "trg_security_audit_checkpoints_no_update",
    "trg_security_audit_checkpoints_no_delete",
    "trg_projects_require_active_org_insert",
    "trg_projects_require_active_org_update",
    "trg_labs_require_active_project_insert",
    "trg_labs_require_active_project_update",
    "trg_topology_profiles_require_active_parent_insert",
    "trg_topology_profiles_require_active_parent_update",
    "trg_devices_require_active_parent_insert",
    "trg_devices_require_active_parent_update",
    "trg_project_doc_revisions_published_immutable",
    "trg_project_doc_revisions_no_delete",
)

EXPECTED_INDEXES = (
    "idx_attempts_run",
    "idx_results_attempt",
    "idx_artifacts_run",
    "idx_events_run",
    "idx_active_baseline_name",
    "idx_sync_queue_ready",
    "idx_sync_queue_run",
    "idx_waivers_target",
    "idx_projects_organization",
    "idx_labs_project",
    "idx_runs_project_created",
    "idx_project_memberships_project",
    "idx_users_status",
    "uq_users_email",
    "idx_role_assignments_role",
    "idx_role_assignments_scope",
    "idx_user_sessions_user",
    "idx_invitation_user",
    "idx_password_reset_user",
    "idx_audit_events_time",
    "idx_audit_events_resource",
    "idx_credentials_project_device_status",
    "idx_configuration_schemas_project_schema",
    "idx_configuration_profiles_project_scope",
    "idx_configuration_revisions_profile_number",
    "idx_configuration_assignments_target",
    "idx_devices_project_lab_status",
    "idx_devices_credential",
    "uq_labs_project_lab",
    "idx_performance_policy_profiles_project_scope",
    "idx_performance_policy_revisions_profile_number",
    "idx_performance_policy_assignments_lab",
    "idx_topology_profiles_project_scope",
    "idx_topology_revisions_profile_number",
    "idx_topology_native_sources_profile_imported",
    "idx_topology_native_sources_revision",
    "idx_network_intent_profiles_project_scope",
    "idx_network_intent_profiles_topology",
    "idx_network_intent_revisions_profile_number",
    "idx_network_intent_revisions_topology",
    "idx_device_capability_reports_device_observed",
    "idx_device_capability_reports_project_observed",
    "idx_native_topology_reconciliations_profile_created",
    "idx_native_topology_reconciliations_revision_created",
    "idx_native_topology_reconciliations_project_created",
    "idx_native_config_profile_revision",
    "idx_native_config_device_created",
    "idx_native_config_capability_report",
    "idx_ansible_automation_plans_project_created",
    "idx_ansible_automation_plans_revision",
    "idx_ansible_automation_approvals_plan",
    "idx_ansible_automation_executions_plan",
    "idx_gns3_bindings_project_lab",
    "idx_topology_provider_mappings_lab",
    "idx_topology_apply_lab_created",
    "idx_topology_apply_profile_revision",
    "idx_device_config_deployments_target",
    "idx_device_config_deployments_revision",
    "idx_pipeline_definitions_project_lab",
    "idx_pipeline_revisions_pipeline_number",
    "idx_pipeline_executions_queue",
    "idx_pipeline_executions_project_lab",
    "idx_pipeline_executions_pipeline",
    "idx_pipeline_executions_linked_run",
    "idx_pipeline_steps_ready",
    "idx_pipeline_step_attempts_step",
    "idx_topology_source_artifacts_profile_imported",
    "idx_topology_source_artifacts_revision",
    "idx_topology_source_assets_source",
    "idx_topology_presentation_profile_revision",
    "idx_topology_presentation_topology_revision",
    "idx_topology_presentation_source",
    "idx_opentofu_workspaces_project_created",
    "idx_opentofu_workspaces_lab",
    "idx_opentofu_plans_project_created",
    "idx_opentofu_plans_workspace",
    "idx_opentofu_approvals_plan",
    "idx_opentofu_executions_plan",
    "uq_topology_revision_profile_revision",
    "uq_infra_resource_binding_active",
    "idx_infra_resource_bindings_workspace",
    "idx_infra_resource_bindings_topology",
    "idx_infra_reconciliations_workspace_created",
    "idx_infra_reconciliations_project_created",
    "idx_opentofu_plans_reconciliation",
    "idx_device_observations_device_captured",
    "idx_device_observations_project_lab_captured",
    "idx_provider_observations_lab_observed",
    "idx_provider_observations_project_observed",
    "idx_auth_rate_limits_updated",
    "idx_security_audit_checkpoints_created",
    "idx_runs_lab_created",
    "idx_artifacts_run_type",
    "idx_change_requests_project_status",
    "idx_runs_change_request",
    "idx_deployments_change_request",
    "idx_pipeline_executions_change_request",
    "idx_ansible_plans_change_request",
    "idx_drift_records_project_status",
    "idx_drift_records_device",
    "idx_project_documents_scope",
    "idx_project_doc_revisions_doc",
    "idx_oidc_auth_states_provider",
    "idx_user_identities_username",
    "idx_user_topology_layouts_rev",
    "idx_drift_records_device_detected_status",
    "idx_change_requests_scope_status",
    "idx_integration_endpoints_scope",
    "idx_integration_outbox_pending",
    "idx_firmware_compat_matrix_scope",
)

EXPECTED_FOREIGN_KEYS = {
    ("runs", "environment_snapshot_id", "environment_snapshots", "snapshot_id"),
    ("runs", "config_snapshot_id", "config_snapshots", "snapshot_id"),
    ("runs", "source_run_id", "runs", "run_id"),
    ("attempts", "run_id", "runs", "run_id"),
    ("test_results", "run_id", "runs", "run_id"),
    ("test_results", "attempt_id", "attempts", "attempt_id"),
    ("metrics", "test_result_id", "test_results", "test_result_id"),
    ("samples", "metric_id", "metrics", "metric_id"),
    ("artifacts", "run_id", "runs", "run_id"),
    ("artifacts", "test_result_id", "test_results", "test_result_id"),
    ("artifacts", "attempt_id", "attempts", "attempt_id"),
    ("lifecycle_events", "run_id", "runs", "run_id"),
    ("lifecycle_events", "attempt_id", "attempts", "attempt_id"),
    ("lifecycle_events", "test_result_id", "test_results", "test_result_id"),
    ("run_baselines", "baseline_run_id", "runs", "run_id"),
    ("sync_queue", "run_id", "runs", "run_id"),
    ("projects", "organization_id", "organizations", "organization_id"),
    ("managed_credentials", "project_id", "projects", "project_id"),
    ("configuration_schemas", "project_id", "projects", "project_id"),
    ("configuration_profiles", "project_id", "projects", "project_id"),
    ("configuration_profiles", "schema_record_id", "configuration_schemas", "schema_record_id"),
    ("configuration_revisions", "profile_id", "configuration_profiles", "profile_id"),
    ("configuration_revisions", "schema_record_id", "configuration_schemas", "schema_record_id"),
    ("configuration_revisions", "parent_revision_id", "configuration_revisions", "revision_id"),
    ("configuration_assignments", "project_id", "projects", "project_id"),
    ("configuration_assignments", "profile_id", "configuration_profiles", "profile_id"),
    ("configuration_assignments", "revision_id", "configuration_revisions", "revision_id"),
    ("devices", "credential_id", "managed_credentials", "credential_id"),
    ("devices", "project_id", "labs", "project_id"),
    ("devices", "lab_id", "labs", "lab_id"),
    ("topology_profiles", "project_id", "projects", "project_id"),
    ("topology_profiles", "lab_id", "labs", "lab_id"),
    ("topology_revisions", "profile_id", "topology_profiles", "profile_id"),
    ("topology_native_sources", "project_id", "projects", "project_id"),
    ("topology_native_sources", "profile_id", "topology_profiles", "profile_id"),
    ("topology_native_sources", "revision_id", "topology_revisions", "revision_id"),
    ("topology_source_artifacts", "project_id", "projects", "project_id"),
    ("topology_source_artifacts", "profile_id", "topology_profiles", "profile_id"),
    ("topology_source_artifacts", "topology_revision_id", "topology_revisions", "revision_id"),
    ("topology_source_assets", "source_id", "topology_source_artifacts", "source_id"),
    ("topology_presentation_revisions", "project_id", "projects", "project_id"),
    ("topology_presentation_revisions", "profile_id", "topology_profiles", "profile_id"),
    ("topology_presentation_revisions", "topology_revision_id", "topology_revisions", "revision_id"),
    ("topology_presentation_revisions", "source_artifact_id", "topology_source_artifacts", "source_id"),
    ("network_intent_profiles", "project_id", "projects", "project_id"),
    ("network_intent_profiles", "topology_profile_id", "topology_profiles", "profile_id"),
    ("network_intent_profiles", "project_id", "labs", "project_id"),
    ("network_intent_profiles", "lab_id", "labs", "lab_id"),
    ("network_intent_revisions", "profile_id", "network_intent_profiles", "profile_id"),
    ("network_intent_revisions", "topology_revision_id", "topology_revisions", "revision_id"),
    ("network_intent_revisions", "parent_revision_id", "network_intent_revisions", "revision_id"),
    ("device_capability_reports", "project_id", "projects", "project_id"),
    ("device_capability_reports", "device_id", "devices", "device_id"),
    ("native_topology_reconciliations", "project_id", "projects", "project_id"),
    ("native_topology_reconciliations", "profile_id", "topology_profiles", "profile_id"),
    ("native_topology_reconciliations", "topology_revision_id", "topology_revisions", "revision_id"),
    ("native_topology_reconciliations", "presentation_id", "topology_presentation_revisions", "presentation_id"),
    ("native_topology_reconciliations", "source_id", "topology_source_artifacts", "source_id"),
    ("native_configuration_snapshots", "project_id", "projects", "project_id"),
    ("native_configuration_snapshots", "profile_id", "topology_profiles", "profile_id"),
    ("native_configuration_snapshots", "topology_revision_id", "topology_revisions", "revision_id"),
    ("native_configuration_snapshots", "device_id", "devices", "device_id"),
    ("native_configuration_snapshots", "capability_report_id", "device_capability_reports", "report_id"),
    ("ansible_automation_plans", "project_id", "projects", "project_id"),
    ("ansible_automation_plans", "project_id", "labs", "project_id"),
    ("ansible_automation_plans", "lab_id", "labs", "lab_id"),
    ("ansible_automation_plans", "lab_id", "labs", "lab_id"),
    ("ansible_automation_plans", "profile_id", "network_intent_profiles", "profile_id"),
    ("ansible_automation_plans", "revision_id", "network_intent_revisions", "revision_id"),
    ("ansible_automation_approvals", "plan_id", "ansible_automation_plans", "plan_id"),
    ("ansible_automation_executions", "plan_id", "ansible_automation_plans", "plan_id"),
    ("ansible_automation_executions", "approval_id", "ansible_automation_approvals", "approval_id"),
    ("gns3_lab_bindings", "project_id", "projects", "project_id"),
    ("gns3_lab_bindings", "project_id", "labs", "project_id"),
    ("gns3_lab_bindings", "lab_id", "labs", "lab_id"),
    ("gns3_lab_bindings", "controller_device_id", "devices", "device_id"),
    ("gns3_lab_bindings", "credential_id", "managed_credentials", "credential_id"),
    ("topology_provider_mappings", "profile_id", "topology_profiles", "profile_id"),
    ("topology_provider_mappings", "project_id", "labs", "project_id"),
    ("topology_provider_mappings", "lab_id", "labs", "lab_id"),
    ("topology_apply_records", "profile_id", "topology_profiles", "profile_id"),
    ("topology_apply_records", "revision_id", "topology_revisions", "revision_id"),
    ("topology_apply_records", "project_id", "projects", "project_id"),
    ("topology_apply_records", "project_id", "labs", "project_id"),
    ("topology_apply_records", "lab_id", "labs", "lab_id"),
    ("device_configuration_deployments", "device_id", "devices", "device_id"),
    ("device_configuration_deployments", "profile_id", "configuration_profiles", "profile_id"),
    ("device_configuration_deployments", "revision_id", "configuration_revisions", "revision_id"),
    ("device_configuration_deployments", "schema_record_id", "configuration_schemas", "schema_record_id"),
    ("device_configuration_deployments", "project_id", "projects", "project_id"),
    ("device_configuration_deployments", "project_id", "labs", "project_id"),
    ("device_configuration_deployments", "lab_id", "labs", "lab_id"),
    ("performance_policy_profiles", "project_id", "projects", "project_id"),
    ("performance_policy_revisions", "policy_profile_id", "performance_policy_profiles", "policy_profile_id"),
    ("performance_policy_assignments", "project_id", "projects", "project_id"),
    ("performance_policy_assignments", "policy_profile_id", "performance_policy_profiles", "policy_profile_id"),
    ("performance_policy_assignments", "revision_id", "performance_policy_revisions", "revision_id"),
    ("labs", "project_id", "projects", "project_id"),
    ("project_memberships", "project_id", "projects", "project_id"),
    ("role_permissions", "role_id", "roles", "role_id"),
    ("role_permissions", "permission_code", "permissions", "code"),
    ("role_assignments", "role_id", "roles", "role_id"),
    ("user_sessions", "username", "users", "username"),
    ("invitation_tokens", "username", "users", "username"),
    ("password_reset_tokens", "username", "users", "username"),
    ("pipeline_definitions", "project_id", "projects", "project_id"),
    ("pipeline_definitions", "project_id", "labs", "project_id"),
    ("pipeline_definitions", "lab_id", "labs", "lab_id"),
    ("pipeline_revisions", "pipeline_id", "pipeline_definitions", "pipeline_id"),
    ("pipeline_executions", "pipeline_id", "pipeline_definitions", "pipeline_id"),
    ("pipeline_executions", "revision_id", "pipeline_revisions", "revision_id"),
    ("pipeline_executions", "project_id", "projects", "project_id"),
    ("pipeline_executions", "project_id", "labs", "project_id"),
    ("pipeline_executions", "lab_id", "labs", "lab_id"),
    ("pipeline_executions", "linked_run_id", "runs", "run_id"),
    ("pipeline_steps", "execution_id", "pipeline_executions", "execution_id"),
    ("pipeline_step_attempts", "execution_id", "pipeline_steps", "execution_id"),
    ("pipeline_step_attempts", "step_key", "pipeline_steps", "step_key"),
    ("opentofu_workspaces", "project_id", "projects", "project_id"),
    ("opentofu_workspaces", "project_id", "labs", "project_id"),
    ("opentofu_workspaces", "lab_id", "labs", "lab_id"),
    ("opentofu_plans", "workspace_id", "opentofu_workspaces", "workspace_id"),
    ("opentofu_plans", "project_id", "opentofu_workspaces", "project_id"),
    ("opentofu_plans", "lab_id", "opentofu_workspaces", "lab_id"),
    ("opentofu_approvals", "plan_id", "opentofu_plans", "plan_id"),
    ("opentofu_executions", "plan_id", "opentofu_plans", "plan_id"),
    ("infrastructure_resource_bindings", "workspace_id", "opentofu_workspaces", "workspace_id"),
    ("infrastructure_resource_bindings", "project_id", "opentofu_workspaces", "project_id"),
    ("infrastructure_resource_bindings", "lab_id", "opentofu_workspaces", "lab_id"),
    ("infrastructure_resource_bindings", "topology_profile_id", "topology_revisions", "profile_id"),
    ("infrastructure_resource_bindings", "topology_revision_id", "topology_revisions", "revision_id"),
    ("infrastructure_resource_bindings", "superseded_by", "infrastructure_resource_bindings", "binding_id"),
    ("infrastructure_reconciliations", "workspace_id", "opentofu_workspaces", "workspace_id"),
    ("infrastructure_reconciliations", "project_id", "opentofu_workspaces", "project_id"),
    ("infrastructure_reconciliations", "lab_id", "opentofu_workspaces", "lab_id"),
    ("device_observation_snapshots", "project_id", "labs", "project_id"),
    ("device_observation_snapshots", "lab_id", "labs", "lab_id"),
    ("device_observation_snapshots", "device_id", "devices", "device_id"),
    ("provider_observation_snapshots", "project_id", "labs", "project_id"),
    ("provider_observation_snapshots", "lab_id", "labs", "lab_id"),
    ("provider_observation_snapshots", "binding_id", "gns3_lab_bindings", "binding_id"),
    ("change_requests", "project_id", "labs", "project_id"),
    ("change_requests", "lab_id", "labs", "lab_id"),
    ("drift_records", "project_id", "labs", "project_id"),
    ("drift_records", "lab_id", "labs", "lab_id"),
    ("drift_records", "device_id", "devices", "device_id"),
    ("project_documents", "project_id", "projects", "project_id"),
    ("project_document_revisions", "doc_id", "project_documents", "doc_id"),
    ("oidc_auth_states", "provider_id", "oidc_providers", "provider_id"),
    ("user_identities", "username", "users", "username"),
    ("user_identities", "provider_id", "oidc_providers", "provider_id"),
    ("user_topology_layouts", "username", "users", "username"),
    ("user_topology_layouts", "topology_revision_id", "topology_revisions", "revision_id"),
    ("integration_outbox", "endpoint_id", "integration_endpoints", "endpoint_id"),
    ("firmware_compatibility_matrix", "project_id", "projects", "project_id"),
}


@dataclass(frozen=True, slots=True)
class SchemaDriftReport:
    missing_tables: tuple[str, ...] = ()
    missing_columns: tuple[str, ...] = ()
    missing_indexes: tuple[str, ...] = ()
    missing_foreign_keys: tuple[str, ...] = ()
    foreign_key_violations: tuple[str, ...] = ()
    metadata_errors: tuple[str, ...] = ()
    missing_triggers: tuple[str, ...] = ()

    @property
    def is_clean(self) -> bool:
        return not any((
            self.missing_tables,
            self.missing_columns,
            self.missing_indexes,
            self.missing_foreign_keys,
            self.foreign_key_violations,
            self.metadata_errors,
            self.missing_triggers,
        ))

    def as_dict(self) -> dict:
        return {
            "clean": self.is_clean,
            "missing_tables": list(self.missing_tables),
            "missing_columns": list(self.missing_columns),
            "missing_indexes": list(self.missing_indexes),
            "missing_foreign_keys": list(self.missing_foreign_keys),
            "foreign_key_violations": list(self.foreign_key_violations),
            "metadata_errors": list(self.metadata_errors),
            "missing_triggers": list(self.missing_triggers),
        }


def inspect_sqlite_schema(
    connection: sqlite3.Connection,
    *,
    current_revision: str | None,
    head_revision: str,
) -> SchemaDriftReport:
    connection.row_factory = sqlite3.Row
    tables = {
        row["name"]
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()
    }
    missing_tables = []
    missing_columns = []
    for table, required in EXPECTED_TABLE_COLUMNS.items():
        if table not in tables:
            missing_tables.append(table)
            continue
        actual = {
            row["name"]
            for row in connection.execute(f'PRAGMA table_info("{table}")').fetchall()
        }
        missing_columns.extend(
            f"{table}.{column}" for column in required if column not in actual
        )

    actual_indexes = {
        row["name"]
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='index'"
        ).fetchall()
    }
    missing_indexes = [name for name in EXPECTED_INDEXES if name not in actual_indexes]

    actual_foreign_keys = set()
    for table in EXPECTED_TABLE_COLUMNS:
        if table not in tables:
            continue
        for row in connection.execute(f'PRAGMA foreign_key_list("{table}")').fetchall():
            actual_foreign_keys.add(
                (table, row["from"], row["table"], row["to"])
            )
    missing_foreign_keys = [
        f"{table}.{column} -> {parent}.{parent_column}"
        for table, column, parent, parent_column in sorted(EXPECTED_FOREIGN_KEYS)
        if (table, column, parent, parent_column) not in actual_foreign_keys
    ]

    violations = tuple(
        f"{row[0]}:{row[1]} -> {row[2]} (rowid={row[3]})"
        for row in connection.execute("PRAGMA foreign_key_check").fetchall()
    ) if tables else ()

    actual_triggers = {
        row["name"]
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='trigger'"
        ).fetchall()
    }
    missing_triggers = [
        name for name in EXPECTED_TRIGGERS if name not in actual_triggers
    ]

    metadata_errors = []
    if current_revision != head_revision:
        metadata_errors.append(
            f"Alembic revision is {current_revision or 'unversioned'}; expected {head_revision}"
        )
    if "schema_meta" in tables:
        metadata = {
            row["key"]: row["value"]
            for row in connection.execute(
                "SELECT key, value FROM schema_meta"
            ).fetchall()
        }
        if metadata.get("migration_authority") != "alembic":
            metadata_errors.append("schema_meta.migration_authority is not 'alembic'")
        if metadata.get("alembic_revision") != head_revision:
            metadata_errors.append(
                f"schema_meta.alembic_revision is {metadata.get('alembic_revision')!r}; "
                f"expected {head_revision!r}"
            )
        if metadata.get("version") != "43":
            metadata_errors.append(
                f"schema_meta.version is {metadata.get('version')!r}; expected '43'"
            )
    else:
        metadata_errors.append("schema_meta table is missing")

    return SchemaDriftReport(
        missing_tables=tuple(sorted(missing_tables)),
        missing_columns=tuple(sorted(missing_columns)),
        missing_indexes=tuple(sorted(missing_indexes)),
        missing_foreign_keys=tuple(sorted(missing_foreign_keys)),
        foreign_key_violations=violations,
        metadata_errors=tuple(metadata_errors),
        missing_triggers=tuple(sorted(missing_triggers)),
    )
