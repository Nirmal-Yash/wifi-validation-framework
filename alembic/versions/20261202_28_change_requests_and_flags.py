"""Add ChangeRequest engineering traceability aggregate and feature_flags table.

Revision ID: 20261202_28
Revises: 20261201_27
"""
from alembic import op
import sqlalchemy as sa

revision = "20261202_28"
down_revision = "20261201_27"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "change_requests",
        sa.Column("change_id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(128), nullable=False),
        sa.Column("lab_id", sa.String(128), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("change_type", sa.String(32), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="DRAFT"),
        sa.Column("topology_profile_id", sa.String(128), nullable=True),
        sa.Column("topology_revision_id", sa.String(128), nullable=True),
        sa.Column("topology_content_sha256", sa.String(64), nullable=True),
        sa.Column("intent_profile_id", sa.String(128), nullable=True),
        sa.Column("intent_revision_id", sa.String(128), nullable=True),
        sa.Column("configuration_profile_id", sa.String(128), nullable=True),
        sa.Column("configuration_revision_id", sa.String(128), nullable=True),
        sa.Column("target_firmware_version", sa.String(80), nullable=True),
        sa.Column("created_by", sa.String(128), nullable=False),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.Column("approved_by", sa.String(128), nullable=True),
        sa.Column("approved_at", sa.String(), nullable=True),
        sa.Column("deployed_at", sa.String(), nullable=True),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.ForeignKeyConstraint(
            ["project_id", "lab_id"], ["labs.project_id", "labs.lab_id"],
            ondelete="RESTRICT",
        ),
        sa.CheckConstraint(
            "change_type IN ('TOPOLOGY','CONFIGURATION','NETWORK_INTENT','FIRMWARE','INFRASTRUCTURE')",
            name="ck_change_requests_type",
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT','VALIDATING','READY_FOR_APPROVAL','APPROVED','DEPLOYED','REJECTED','CANCELLED')",
            name="ck_change_requests_status",
        ),
    )
    op.create_index("idx_change_requests_project_status", "change_requests", ["project_id", "lab_id", "status"])

    for table, idx in (
        ("runs", "idx_runs_change_request"),
        ("device_configuration_deployments", "idx_deployments_change_request"),
        ("pipeline_executions", "idx_pipeline_executions_change_request"),
        ("ansible_automation_plans", "idx_ansible_plans_change_request"),
    ):
        op.add_column(table, sa.Column("change_request_id", sa.String(32), nullable=True))
        op.create_index(idx, table, ["change_request_id"])

    op.create_table(
        "feature_flags",
        sa.Column("flag_key", sa.String(64), nullable=False),
        sa.Column("scope_type", sa.String(16), nullable=False),
        sa.Column("scope_id", sa.String(128), nullable=False),
        sa.Column("enabled", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("config_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("updated_by", sa.String(128), nullable=False),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.PrimaryKeyConstraint("flag_key", "scope_type", "scope_id"),
        sa.CheckConstraint("scope_type IN ('GLOBAL','PROJECT')", name="ck_feature_flags_scope"),
        sa.CheckConstraint("enabled IN (0,1)", name="ck_feature_flags_enabled"),
    )

    bind = op.get_bind()
    permissions = (
        ("changes.read", "changes", "read", "View Project/Lab change requests and readiness"),
        ("changes.manage", "changes", "manage", "Create and submit change requests"),
        ("changes.approve", "changes", "approve", "Approve change requests and feature-flag policies"),
    )
    for code, resource, action, description in permissions:
        bind.execute(
            sa.text("INSERT OR IGNORE INTO permissions(code,resource,action,description) VALUES(:code,:resource,:action,:description)"),
            {"code": code, "resource": resource, "action": action, "description": description},
        )
    grants = {
        "VIEWER": ("changes.read",),
        "OPERATOR": ("changes.read", "changes.manage"),
        "ADMIN": ("changes.read", "changes.manage", "changes.approve"),
        "OWNER": ("changes.read", "changes.manage", "changes.approve"),
    }
    for scope in ("GLOBAL", "PROJECT"):
        for role_name, codes in grants.items():
            for permission in codes:
                bind.execute(
                    sa.text("INSERT OR IGNORE INTO role_permissions(role_id,permission_code) VALUES(:role,:permission)"),
                    {"role": f"{scope.lower()}_{role_name.lower()}", "permission": permission},
                )

    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','38') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261202_28') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "ChangeRequest traceability records are audit-bearing and not destructively reversible. "
        "Restore a verified pre-migration SQLite backup instead."
    )
