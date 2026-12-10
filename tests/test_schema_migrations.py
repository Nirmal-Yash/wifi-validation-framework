from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pytest

from lib.repositories import SQLiteDatabase
from lib.repositories.database_migrations import (
    DatabaseMigrationError,
    DatabaseMigrationManager,
    DatabaseSchemaDriftError,
    MultipleMigrationHeadsError,
)
from lib.services.operational_recovery import SQLiteBackupService


def test_fresh_database_is_created_only_through_single_alembic_head(tmp_path):
    path = tmp_path / "fresh.sqlite"
    database = SQLiteDatabase(path)

    database.initialize()
    status = DatabaseMigrationManager(path).check()

    assert status.current_revision == status.head_revision
    assert status.current_revision == "20261210_33"
    assert status.is_up_to_date
    assert status.schema.is_clean

    with sqlite3.connect(path) as connection:
        version = connection.execute(
            "SELECT value FROM schema_meta WHERE key='version'"
        ).fetchone()[0]
        authority = connection.execute(
            "SELECT value FROM schema_meta WHERE key='migration_authority'"
        ).fetchone()[0]
        assert version == "43"
        assert authority == "alembic"


def _create_pre_alembic_database(path: Path) -> None:
    connection = sqlite3.connect(path)
    try:
        connection.execute("PRAGMA foreign_keys=ON")
        connection.executescript(
            """
            CREATE TABLE schema_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO schema_meta(key,value) VALUES ('version','11');

            CREATE TABLE environment_snapshots(
                snapshot_id TEXT PRIMARY KEY, host_os TEXT NOT NULL, kernel TEXT NOT NULL,
                python_version TEXT NOT NULL, repository_commit TEXT NOT NULL,
                configuration_hash TEXT NOT NULL, tools_json TEXT NOT NULL
            );
            CREATE TABLE config_snapshots(
                snapshot_id TEXT PRIMARY KEY, resolved_config_json TEXT NOT NULL,
                configuration_hash TEXT NOT NULL
            );
            CREATE TABLE runs(
                run_id TEXT PRIMARY KEY, display_id TEXT NOT NULL UNIQUE,
                firmware_version TEXT NOT NULL, lab_id TEXT NOT NULL,
                validation_profile TEXT NOT NULL, selected_tests_json TEXT NOT NULL,
                test_definition_versions_json TEXT NOT NULL, resolved_config_json TEXT NOT NULL,
                configuration_hash TEXT NOT NULL, repository_commit TEXT NOT NULL,
                lifecycle TEXT NOT NULL, outcome TEXT,
                environment_health TEXT,
                environment_snapshot_id TEXT REFERENCES environment_snapshots(snapshot_id),
                config_snapshot_id TEXT REFERENCES config_snapshots(snapshot_id),
                created_at TEXT, started_at TEXT, completed_at TEXT
            );
            CREATE TABLE attempts(
                attempt_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(run_id),
                number INTEGER NOT NULL, started_at TEXT, completed_at TEXT,
                UNIQUE(run_id, number)
            );
            CREATE TABLE test_results(
                test_result_id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL REFERENCES runs(run_id),
                attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
                test_id TEXT NOT NULL, node_id TEXT NOT NULL, test_version TEXT NOT NULL,
                status TEXT NOT NULL, criticality TEXT NOT NULL, severity TEXT NOT NULL,
                evidence_state TEXT NOT NULL, error_reason TEXT, started_at TEXT, completed_at TEXT
            );
            CREATE TABLE artifacts(
                artifact_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(run_id),
                test_result_id TEXT REFERENCES test_results(test_result_id),
                artifact_type TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL,
                size_bytes INTEGER NOT NULL, evidence_state TEXT NOT NULL, created_at TEXT
            );
            CREATE TABLE baselines(
                baseline_id TEXT PRIMARY KEY, name TEXT NOT NULL,
                baseline_run_id TEXT NOT NULL REFERENCES runs(run_id), status TEXT NOT NULL,
                device_scope TEXT NOT NULL, firmware_major_scope TEXT NOT NULL,
                test_suite_version TEXT NOT NULL, lab_class TEXT NOT NULL,
                promoted_by TEXT NOT NULL, promoted_at TEXT NOT NULL, superseded_by TEXT
            );
            """
        )
        connection.execute(
            """INSERT INTO runs(
                run_id,display_id,firmware_version,lab_id,validation_profile,
                selected_tests_json,test_definition_versions_json,resolved_config_json,
                configuration_hash,repository_commit,lifecycle,outcome,environment_health,
                created_at,started_at,completed_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                "pre-alembic-run", "RUN-PRE-ALEMBIC", "v1.0", "lab",
                "Full", '{"tests":["test_ping"]}', '{"test_ping":"1"}', "{}",
                "a" * 64, "old-commit", "COMPLETED", "UNVALIDATED", "UNKNOWN",
                "2026-09-24T10:00:00+00:00", None, None,
            ),
        )
        connection.execute(
            """INSERT INTO baselines(
                baseline_id,name,baseline_run_id,status,device_scope,
                firmware_major_scope,test_suite_version,lab_class,promoted_by,
                promoted_at,superseded_by
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (
                "legacy-baseline-1", "old-golden", "pre-alembic-run",
                "IMPORTED", "", "v1", "suite-1", "lab",
                "historical-operator", "2026-09-24T10:00:00+00:00", None,
            ),
        )
        connection.commit()
    finally:
        connection.close()


def test_pre_alembic_v11_database_is_backed_up_upgraded_and_preserved(tmp_path):
    path = tmp_path / "pre-alembic.sqlite"
    _create_pre_alembic_database(path)
    manager = DatabaseMigrationManager(path)

    result = manager.upgrade()

    assert result.current_revision == result.head_revision == "20261210_33"
    assert result.is_up_to_date
    assert result.last_backup is not None
    assert result.last_backup.is_file()
    with sqlite3.connect(result.last_backup) as backup:
        assert backup.execute(
            "SELECT value FROM schema_meta WHERE key='version'"
        ).fetchone()[0] == "11"
        assert backup.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='alembic_version'"
        ).fetchone() is None

    with sqlite3.connect(path) as connection:
        assert connection.execute(
            "SELECT run_id FROM runs WHERE run_id='pre-alembic-run'"
        ).fetchone()[0] == "pre-alembic-run"
        assert connection.execute(
            "SELECT baseline_id FROM run_baselines WHERE baseline_id='legacy-baseline-1'"
        ).fetchone()[0] == "legacy-baseline-1"
        assert connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='legacy_baselines_archive'"
        ).fetchone() is not None
        assert connection.execute(
            "SELECT value FROM schema_meta WHERE key='version'"
        ).fetchone()[0] == "43"


def test_schema_drift_is_reported_without_silent_repair(tmp_path):
    path = tmp_path / "drift.sqlite"
    SQLiteDatabase(path).initialize()
    with sqlite3.connect(path) as connection:
        connection.execute("DROP INDEX idx_events_run")
        connection.commit()

    status = DatabaseMigrationManager(path).check()
    assert not status.is_up_to_date
    assert "idx_events_run" in status.schema.missing_indexes

    # A normal application initialization refuses to run against drift. It
    # does not silently recreate the missing index outside a migration.
    with pytest.raises(DatabaseMigrationError, match="Alembic upgrade failed"):
        SQLiteDatabase(path).initialize()
    with sqlite3.connect(path) as connection:
        exists = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_events_run'"
        ).fetchone()
    assert exists is None


def test_failed_upgrade_restores_pre_migration_database_and_keeps_backup(tmp_path):
    path = tmp_path / "rollback.sqlite"
    _create_pre_alembic_database(path)
    manager = DatabaseMigrationManager(path)

    def fail_after_partial_ddl(target="head"):
        with sqlite3.connect(path) as connection:
            connection.execute("CREATE TABLE injected_partial_state(id INTEGER)")
            connection.commit()
        raise RuntimeError("injected Alembic failure")

    manager._run_alembic_upgrade = fail_after_partial_ddl
    with pytest.raises(DatabaseMigrationError, match="restored from"):
        manager.upgrade()

    with sqlite3.connect(path) as connection:
        assert connection.execute(
            "SELECT value FROM schema_meta WHERE key='version'"
        ).fetchone()[0] == "11"
        assert connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='injected_partial_state'"
        ).fetchone() is None
        assert connection.execute(
            "SELECT run_id FROM runs WHERE run_id='pre-alembic-run'"
        ).fetchone()[0] == "pre-alembic-run"

    backups = list((tmp_path / "backups").glob("*.pre-migration-*.sqlite"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as connection:
        assert connection.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_backup_restore_is_verified_and_restore_preserves_current_copy(tmp_path):
    path = tmp_path / "data.sqlite"
    database = SQLiteDatabase(path)
    database.initialize()
    with database.transaction() as connection:
        connection.execute(
            "INSERT INTO schema_meta(key,value) VALUES('restore-probe','before')"
        )

    manager = DatabaseMigrationManager(path)
    backup = manager.backup(tmp_path / "manual-backup.sqlite")
    assert backup.integrity_ok
    assert len(backup.sha256) == 64

    with database.transaction() as connection:
        connection.execute(
            "UPDATE schema_meta SET value='after' WHERE key='restore-probe'"
        )
    restored = manager.restore(backup.destination)

    assert restored["integrity_ok"]
    assert Path(restored["pre_restore_backup"]).is_file()
    with sqlite3.connect(path) as connection:
        assert connection.execute(
            "SELECT value FROM schema_meta WHERE key='restore-probe'"
        ).fetchone()[0] == "before"


def test_backup_refuses_to_overwrite_existing_backup(tmp_path):
    source = tmp_path / "source.sqlite"
    SQLiteDatabase(source).initialize()
    backup = tmp_path / "backup.sqlite"
    service = SQLiteBackupService()
    service.backup(source, backup)
    with pytest.raises(FileExistsError):
        service.backup(source, backup)


def test_repository_with_multiple_alembic_heads_fails_closed(tmp_path, monkeypatch):
    manager = DatabaseMigrationManager(tmp_path / "multi.sqlite")

    class FakeScript:
        def get_heads(self):
            return ["head-a", "head-b"]

    monkeypatch.setattr(
        "lib.repositories.database_migrations.ScriptDirectory.from_config",
        lambda config: FakeScript(),
    )
    with pytest.raises(MultipleMigrationHeadsError, match="expected one Alembic head"):
        manager._script()


def test_unknown_database_revision_fails_closed(tmp_path):
    path = tmp_path / "unknown-revision.sqlite"
    SQLiteDatabase(path).initialize()
    with sqlite3.connect(path) as connection:
        connection.execute(
            "UPDATE alembic_version SET version_num='unknown-revision'"
        )
        connection.commit()

    with pytest.raises(DatabaseMigrationError, match="not present in this repository"):
        DatabaseMigrationManager(path).check()


def test_schema_v33_infrastructure_resource_history_is_versioned_and_auditable(tmp_path):
    path = tmp_path / "infrastructure-schema.sqlite"
    SQLiteDatabase(path).initialize()
    with sqlite3.connect(path) as connection:
        columns = {
            row[1] for row in connection.execute(
                "PRAGMA table_info(infrastructure_resource_bindings)"
            ).fetchall()
        }
        assert {"binding_id", "resource_address", "status", "superseded_by"} <= columns
        indexes = {
            row[1] for row in connection.execute(
                "PRAGMA index_list(infrastructure_resource_bindings)"
            ).fetchall()
        }
        assert "uq_infra_resource_binding_active" in indexes
        triggers = {
            row[0] for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger'"
            ).fetchall()
        }
        assert {
            "trg_infra_binding_identity_immutable",
            "trg_infra_binding_state_transition",
            "trg_infra_reconciliations_immutable",
            "trg_opentofu_recovery_plan_scope_insert",
        } <= triggers
        assert "reconciliation_id" in {
            row[1] for row in connection.execute("PRAGMA table_info(opentofu_plans)").fetchall()
        }


def test_existing_20260924_02_database_gets_forward_schema_reconciliation(tmp_path):
    path = tmp_path / "previous-alembic-head.sqlite"
    SQLiteDatabase(path).initialize()
    with sqlite3.connect(path) as connection:
        # Recreate a genuine pre-Stage-B 20260924_02 database. The helper
        # starts from the current schema so every later table, index and
        # trigger must be removed before rewinding the recorded Alembic head.
        for trigger in (
            "trg_project_doc_revisions_published_immutable",
            "trg_project_doc_revisions_no_delete",
        ):
            connection.execute(f"DROP TRIGGER {trigger}")
        for index in (
            "idx_worker_heartbeats_heartbeat",
            "idx_firmware_compat_matrix_scope",
            "idx_integration_outbox_pending",
            "idx_integration_endpoints_scope",
            "idx_user_topology_layouts_rev",
            "idx_user_identities_username",
            "idx_oidc_auth_states_provider",
            "idx_change_requests_scope_status",
            "idx_drift_records_device_detected_status",
            "idx_project_doc_revisions_doc",
            "idx_project_documents_scope",
            "idx_drift_records_device",
            "idx_drift_records_project_status",
            "idx_change_requests_project_status",
            "idx_runs_change_request",
            "idx_deployments_change_request",
            "idx_pipeline_executions_change_request",
            "idx_ansible_plans_change_request",
        ):
            connection.execute(f"DROP INDEX {index}")
        for table in (
            "worker_heartbeats",
            "firmware_compatibility_matrix",
            "integration_outbox",
            "integration_endpoints",
            "user_topology_layouts",
            "user_identities",
            "oidc_auth_states",
            "oidc_providers",
            "evidence_fts",
            "project_document_revisions",
            "project_documents",
            "drift_records",
            "feature_flags",
            "change_requests",
        ):
            connection.execute(f"DROP TABLE {table}")
        connection.execute("ALTER TABLE projects DROP COLUMN governance_mode")
        for col in ("runtime_state", "last_health_checked_at", "last_health_summary", "provision_profile", "controller_version"):
            connection.execute(f"ALTER TABLE labs DROP COLUMN {col}")
        for tbl in ("runs", "device_configuration_deployments", "pipeline_executions", "ansible_automation_plans"):
            connection.execute(f"ALTER TABLE {tbl} DROP COLUMN change_request_id")
        for col in ("firmware_version", "hardware_model", "compatible_firmware_versions_json", "location", "zone", "logical_node_id"):
            connection.execute(f"ALTER TABLE devices DROP COLUMN {col}")
        for trigger in (
            "trg_security_audit_checkpoints_no_update",
            "trg_security_audit_checkpoints_no_delete",
        ):
            connection.execute(f"DROP TRIGGER {trigger}")
        for index in (
            "idx_security_audit_checkpoints_created",
            "idx_auth_rate_limits_updated",
            "idx_runs_lab_created",
            "idx_artifacts_run_type",
        ):
            connection.execute(f"DROP INDEX {index}")
        connection.execute("DROP TABLE security_audit_checkpoints")
        connection.execute("DROP TABLE auth_rate_limits")
        # Remove the Stage D provider/apply layer before rewinding the Alembic head.
        # Remove P14 immutable observation history before dropping the
        # Lab/Device/provider-binding tables referenced by its scope triggers.
        for trigger in (
            "trg_provider_observations_scope_insert",
            "trg_provider_observations_immutable",
            "trg_provider_observations_no_delete",
            "trg_device_observations_scope_insert",
            "trg_device_observations_immutable",
            "trg_device_observations_no_delete",
        ):
            connection.execute(f"DROP TRIGGER {trigger}")
        for index in (
            "idx_provider_observations_lab_observed",
            "idx_provider_observations_project_observed",
            "idx_device_observations_device_captured",
            "idx_device_observations_project_lab_captured",
        ):
            connection.execute(f"DROP INDEX {index}")
        connection.execute("DROP TABLE provider_observation_snapshots")
        connection.execute("DROP TABLE device_observation_snapshots")
        connection.execute("DROP TRIGGER trg_topology_apply_scope_insert")
        connection.execute("DROP TRIGGER trg_topology_apply_identity_immutable")
        connection.execute("DROP TRIGGER trg_topology_apply_no_delete")
        connection.execute("DROP TRIGGER trg_topology_provider_mappings_scope_insert")
        connection.execute("DROP TRIGGER trg_topology_provider_mappings_scope_update")
        connection.execute("DROP TRIGGER trg_topology_provider_mappings_no_delete")
        connection.execute("DROP TRIGGER trg_gns3_bindings_credential_scope_insert")
        connection.execute("DROP TRIGGER trg_gns3_bindings_credential_scope_update")
        connection.execute("DROP TRIGGER trg_gns3_bindings_no_delete")
        connection.execute("DROP INDEX idx_topology_apply_profile_revision")
        connection.execute("DROP INDEX idx_topology_apply_lab_created")
        connection.execute("DROP INDEX idx_topology_provider_mappings_lab")
        connection.execute("DROP INDEX idx_gns3_bindings_project_lab")
        connection.execute("DROP TABLE topology_apply_records")
        connection.execute("DROP TABLE topology_provider_mappings")
        connection.execute("DROP TABLE gns3_lab_bindings")
        # Remove P24 provider deployment evidence before replaying from the
        # historical pre-topology schema.
        connection.execute("DROP TRIGGER trg_device_config_deployments_scope_insert")
        connection.execute("DROP TRIGGER trg_device_config_deployments_identity_immutable")
        connection.execute("DROP TRIGGER trg_device_config_deployments_final_immutable")
        connection.execute("DROP TRIGGER trg_device_config_deployments_no_delete")
        connection.execute("DROP INDEX idx_device_config_deployments_revision")
        connection.execute("DROP INDEX idx_device_config_deployments_target")
        connection.execute("DROP TABLE device_configuration_deployments")
        # Remove EXP-P08 intent and capability provenance before dropping the
        # topology/device tables they reference.
        connection.execute("DROP TRIGGER trg_network_intent_profiles_scope_insert")
        connection.execute("DROP TRIGGER trg_network_intent_profiles_no_delete")
        connection.execute("DROP TRIGGER trg_network_intent_profiles_identity_immutable")
        connection.execute("DROP TRIGGER trg_network_intent_revisions_scope_insert")
        connection.execute("DROP TRIGGER trg_network_intent_revisions_immutable")
        connection.execute("DROP TRIGGER trg_network_intent_revisions_published_immutable")
        connection.execute("DROP TRIGGER trg_network_intent_revisions_no_delete")
        connection.execute("DROP TRIGGER trg_device_capability_reports_scope_insert")
        connection.execute("DROP TRIGGER trg_device_capability_reports_immutable")
        connection.execute("DROP TRIGGER trg_device_capability_reports_no_delete")
        connection.execute("DROP INDEX idx_network_intent_profiles_project_scope")
        connection.execute("DROP INDEX idx_network_intent_profiles_topology")
        connection.execute("DROP INDEX idx_network_intent_revisions_profile_number")
        connection.execute("DROP INDEX idx_network_intent_revisions_topology")
        connection.execute("DROP INDEX idx_device_capability_reports_device_observed")
        connection.execute("DROP INDEX idx_device_capability_reports_project_observed")
        connection.execute("DROP TABLE device_capability_reports")
        # Remove P10 immutable plan/approval/execution evidence before
        # replaying the historical migration chain.
        connection.execute("DROP TABLE ansible_automation_executions")
        connection.execute("DROP TABLE ansible_automation_approvals")
        connection.execute("DROP TABLE ansible_automation_plans")
        # Remove G02 native presentation and generic source objects before
        # reconstructing the pre-G02 topology schema for the legacy migration test.
        connection.execute("DROP TRIGGER trg_topology_presentation_scope_insert")
        connection.execute("DROP TRIGGER trg_topology_presentation_identity_immutable")
        connection.execute("DROP TRIGGER trg_topology_presentation_state_transition")
        connection.execute("DROP TRIGGER trg_topology_presentation_publish_scope")
        connection.execute("DROP TRIGGER trg_topology_presentation_publish_metadata")
        connection.execute("DROP TRIGGER trg_topology_presentation_published_immutable")
        connection.execute("DROP TRIGGER trg_topology_presentation_no_delete")
        connection.execute("DROP TRIGGER trg_topology_source_assets_immutable")
        connection.execute("DROP TRIGGER trg_topology_source_assets_no_delete")
        connection.execute("DROP TRIGGER trg_topology_source_artifacts_scope_insert")
        connection.execute("DROP TRIGGER trg_topology_source_artifacts_immutable")
        connection.execute("DROP TRIGGER trg_topology_source_artifacts_no_delete")
        connection.execute("DROP INDEX idx_topology_presentation_profile_revision")
        connection.execute("DROP INDEX idx_topology_presentation_topology_revision")
        connection.execute("DROP INDEX idx_topology_presentation_source")
        connection.execute("DROP INDEX idx_topology_source_assets_source")
        connection.execute("DROP INDEX idx_topology_source_artifacts_profile_imported")
        connection.execute("DROP INDEX idx_topology_source_artifacts_revision")
        connection.execute("DROP TABLE topology_presentation_revisions")
        connection.execute("DROP TABLE topology_source_assets")
        connection.execute("DROP TABLE topology_source_artifacts")
        # Remove P12 resource bindings/reconciliation records and recovery
        # references before replaying the older OpenTofu/topology schema.
        for trigger in (
            "trg_infra_binding_scope_insert", "trg_infra_binding_identity_immutable",
            "trg_infra_binding_state_transition", "trg_infra_binding_no_delete", "trg_infra_reconciliation_scope_insert",
            "trg_infra_reconciliations_immutable", "trg_infra_reconciliations_no_delete",
            "trg_opentofu_recovery_plan_scope_insert", "trg_opentofu_recovery_plan_reference_immutable",
        ):
            connection.execute(f"DROP TRIGGER {trigger}")
        for index in (
            "uq_infra_resource_binding_active", "idx_infra_resource_bindings_workspace", "idx_infra_resource_bindings_topology",
            "idx_infra_reconciliations_workspace_created", "idx_infra_reconciliations_project_created",
            "idx_opentofu_plans_reconciliation",
        ):
            connection.execute(f"DROP INDEX {index}")
        connection.execute("DROP TABLE infrastructure_resource_bindings")
        connection.execute("DROP INDEX uq_topology_revision_profile_revision")
        # Remove EXP-P11 OpenTofu objects before rewinding the Alembic revision.
        for trigger in (
            "trg_opentofu_workspace_scope_insert", "trg_opentofu_workspace_identity_immutable",
            "trg_opentofu_workspace_state_transition", "trg_opentofu_workspace_no_delete",
            "trg_opentofu_plan_scope_insert", "trg_opentofu_plan_identity_immutable",
            "trg_opentofu_plan_state_transition", "trg_opentofu_plan_approval_immutable",
            "trg_opentofu_plan_no_delete", "trg_opentofu_approval_scope_insert",
            "trg_opentofu_approvals_immutable", "trg_opentofu_approvals_no_delete",
            "trg_opentofu_execution_scope_insert", "trg_opentofu_execution_identity_immutable",
            "trg_opentofu_execution_state_transition", "trg_opentofu_execution_final_immutable",
            "trg_opentofu_executions_no_delete",
        ):
            connection.execute(f"DROP TRIGGER {trigger}")
        for index in (
            "idx_opentofu_workspaces_project_created", "idx_opentofu_workspaces_lab",
            "idx_opentofu_plans_project_created", "idx_opentofu_plans_workspace",
            "idx_opentofu_approvals_plan", "idx_opentofu_executions_plan",
        ):
            connection.execute(f"DROP INDEX {index}")
        for table in ("opentofu_executions", "opentofu_approvals", "opentofu_plans"):
            connection.execute(f"DROP TABLE {table}")
        connection.execute("DROP TABLE infrastructure_reconciliations")
        connection.execute("DROP TABLE opentofu_workspaces")
        connection.execute("DROP TABLE network_intent_revisions")
        connection.execute("DROP TABLE network_intent_profiles")
        # Remove G12 immutable reconciliation snapshots before rewinding
        # the native-source, presentation and topology tables they reference.
        for trigger in (
            "trg_native_topology_reconciliations_scope_insert",
            "trg_native_topology_reconciliations_immutable",
            "trg_native_topology_reconciliations_no_delete",
        ):
            connection.execute(f"DROP TRIGGER {trigger}")
        for index in (
            "idx_native_topology_reconciliations_profile_created",
            "idx_native_topology_reconciliations_revision_created",
            "idx_native_topology_reconciliations_project_created",
        ):
            connection.execute(f"DROP INDEX {index}")
        connection.execute("DROP TABLE native_topology_reconciliations")
        # Remove G10 immutable vendor-configuration snapshots before rewinding
        # the topology/Device/capability schema to the historical v11 baseline.
        for trigger in (
            "trg_native_config_scope_insert",
            "trg_native_config_immutable",
            "trg_native_config_no_delete",
        ):
            connection.execute(f"DROP TRIGGER {trigger}")
        for index in (
            "idx_native_config_profile_revision",
            "idx_native_config_device_created",
            "idx_native_config_capability_report",
        ):
            connection.execute(f"DROP INDEX {index}")
        connection.execute("DROP TABLE native_configuration_snapshots")
        # Remove P07-B native source provenance before dropping the topology
        # tables it references; this fixture then recreates the historical baseline.
        connection.execute("DROP TRIGGER trg_topology_native_sources_scope_insert")
        connection.execute("DROP TRIGGER trg_topology_native_sources_immutable")
        connection.execute("DROP TRIGGER trg_topology_native_sources_no_delete")
        connection.execute("DROP INDEX idx_topology_native_sources_profile_imported")
        connection.execute("DROP INDEX idx_topology_native_sources_revision")
        connection.execute("DROP TABLE topology_native_sources")
        # Remove the Stage D topology layer too, so this fixture truly represents
        # the historical 20260924_02 baseline before the forward migration chain.
        connection.execute("DROP TRIGGER trg_topology_profiles_no_delete")
        connection.execute("DROP TRIGGER trg_topology_revisions_immutable")
        connection.execute("DROP TRIGGER trg_topology_revisions_no_delete")
        connection.execute("DROP INDEX idx_topology_revisions_profile_number")
        connection.execute("DROP INDEX idx_topology_profiles_project_scope")
        connection.execute("DROP TABLE topology_revisions")
        connection.execute("DROP TABLE topology_profiles")
        connection.execute("DROP TRIGGER trg_devices_no_delete")
        connection.execute("DROP TRIGGER trg_devices_credential_scope_update")
        connection.execute("DROP TRIGGER trg_devices_credential_scope_insert")
        connection.execute("DROP INDEX idx_devices_credential")
        connection.execute("DROP INDEX idx_devices_project_lab_status")
        connection.execute("DROP INDEX uq_labs_project_lab")
        connection.execute("DROP TABLE devices")
        connection.execute("DROP TRIGGER trg_managed_credentials_no_delete")
        connection.execute("DROP TRIGGER trg_performance_policy_revisions_immutable")
        connection.execute("DROP TRIGGER trg_performance_policy_revisions_no_delete")
        connection.execute("DROP TRIGGER trg_performance_policy_assignments_no_delete")
        connection.execute("DROP INDEX idx_performance_policy_assignments_lab")
        connection.execute("DROP INDEX idx_performance_policy_revisions_profile_number")
        connection.execute("DROP INDEX idx_performance_policy_profiles_project_scope")
        connection.execute("DROP TABLE performance_policy_assignments")
        connection.execute("DROP TABLE performance_policy_revisions")
        connection.execute("DROP TABLE performance_policy_profiles")
        connection.execute("DROP TRIGGER trg_configuration_revisions_immutable")
        connection.execute("DROP TRIGGER trg_configuration_revisions_no_delete")
        connection.execute("DROP TRIGGER trg_configuration_assignments_no_delete")
        connection.execute("DROP INDEX idx_configuration_assignments_target")
        connection.execute("DROP INDEX idx_configuration_revisions_profile_number")
        connection.execute("DROP INDEX idx_configuration_profiles_project_scope")
        connection.execute("DROP TABLE configuration_assignments")
        connection.execute("DROP TABLE configuration_revisions")
        connection.execute("DROP TABLE configuration_profiles")
        connection.execute("DROP TRIGGER trg_configuration_schemas_no_delete")
        connection.execute("DROP INDEX idx_configuration_schemas_project_schema")
        connection.execute("DROP TABLE configuration_schemas")
        connection.execute("DROP INDEX idx_credentials_project_device_status")
        connection.execute("DROP TABLE managed_credentials")
        connection.execute("DROP TRIGGER trg_audit_events_no_update")
        connection.execute("DROP TRIGGER trg_audit_events_no_delete")
        connection.execute("DROP TABLE audit_events")
        connection.execute("DROP TABLE password_reset_tokens")
        connection.execute("DROP TABLE invitation_tokens")
        connection.execute("DROP TABLE user_sessions")
        connection.execute("DROP TABLE role_assignments")
        connection.execute("DROP TABLE role_permissions")
        connection.execute("DROP TABLE permissions")
        connection.execute("DROP TABLE roles")
        connection.execute("DROP TABLE users")
        connection.execute("DROP INDEX idx_project_memberships_project")
        connection.execute("DROP TABLE project_memberships")
        connection.execute("DROP INDEX idx_runs_project_created")
        connection.execute("DROP TRIGGER trg_runs_project_scope_insert")
        connection.execute("DROP TRIGGER trg_runs_project_scope_update")
        connection.execute("DROP TRIGGER trg_projects_prevent_delete_with_runs")
        # Remove the newer pipeline objects before simulating the pre-project schema;
        # the P26 scope trigger deliberately references runs.project_id.
        connection.execute("DROP TABLE pipeline_step_attempts")
        connection.execute("DROP TABLE pipeline_steps")
        connection.execute("DROP TABLE pipeline_executions")
        connection.execute("DROP TABLE pipeline_revisions")
        connection.execute("DROP TABLE pipeline_definitions")
        # P14's provider insert trigger references the later provider-binding
        # table. Remove this post-baseline trigger before reconstructing 20260924_02.
        connection.execute("ALTER TABLE runs DROP COLUMN project_id")
        connection.execute("DROP TABLE labs")
        connection.execute("DROP TABLE projects")
        connection.execute("DROP TABLE organizations")
        connection.execute("DROP TABLE legacy_migration_records")
        connection.execute(
            "UPDATE alembic_version SET version_num='20260924_02'"
        )
        connection.execute(
            "UPDATE schema_meta SET value='11' WHERE key='version'"
        )
        connection.execute(
            "DELETE FROM schema_meta WHERE key='migration_authority'"
        )
        connection.execute(
            "DELETE FROM schema_meta WHERE key='alembic_revision'"
        )
        connection.commit()

    status = DatabaseMigrationManager(path).upgrade()
    assert status.current_revision == status.head_revision == "20261210_33"
    assert status.is_up_to_date
    with sqlite3.connect(path) as connection:
        assert connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_migration_records'"
        ).fetchone() is not None
        assert connection.execute(
            "SELECT value FROM schema_meta WHERE key='version'"
        ).fetchone()[0] == "43"


def test_database_operator_cli_commands(tmp_path):
    import subprocess
    import sys

    root = Path(__file__).resolve().parents[1]
    cli = root / "scripts" / "netregress_db.py"
    database = tmp_path / "operator.sqlite"
    backup = tmp_path / "operator-backup.sqlite"

    def invoke(*args):
        return subprocess.run(
            [sys.executable, str(cli), "--database", str(database), *args],
            cwd=root,
            text=True,
            capture_output=True,
            check=True,
        )

    upgraded = invoke("upgrade")
    assert json.loads(upgraded.stdout)["is_up_to_date"] is True
    assert json.loads(invoke("status").stdout)["is_up_to_date"] is True
    assert json.loads(invoke("check").stdout)["is_up_to_date"] is True

    backup_result = invoke("backup", "--output", str(backup))
    assert json.loads(backup_result.stdout)["integrity_ok"] is True
    assert backup.is_file()

    restored = invoke("restore", "--backup", str(backup), "--confirm")
    assert json.loads(restored.stdout)["integrity_ok"] is True
    assert Path(json.loads(restored.stdout)["pre_restore_backup"]).is_file()
    assert json.loads(invoke("check").stdout)["is_up_to_date"] is True
