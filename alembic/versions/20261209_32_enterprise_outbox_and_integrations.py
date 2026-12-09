"""Add integration endpoints, transactional outbox, and firmware compatibility matrix tables.

Revision ID: 20261209_32
Revises: 20261209_31
"""
from alembic import op
import sqlalchemy as sa

revision = "20261209_32"
down_revision = "20261209_31"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "integration_endpoints",
        sa.Column("endpoint_id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(128), nullable=True),
        sa.Column("connector_type", sa.String(32), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("base_url", sa.String(500), nullable=False),
        sa.Column("allowed_host", sa.String(256), nullable=False),
        sa.Column("credential_id", sa.String(128), nullable=True),
        sa.Column("mtls_cert_credential_id", sa.String(128), nullable=True),
        sa.Column("allow_private_egress", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("config_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("enabled", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_by", sa.String(128), nullable=False),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.CheckConstraint(
            "connector_type IN ('SERVICENOW','SPLUNK_HEC','CATALYST_CENTER','PAGERDUTY','SLACK')",
            name="ck_integration_endpoints_type",
        ),
        sa.CheckConstraint("enabled IN (0,1)", name="ck_integration_endpoints_enabled"),
        sa.CheckConstraint("allow_private_egress IN (0,1)", name="ck_integration_endpoints_private"),
    )
    op.create_index("idx_integration_endpoints_scope", "integration_endpoints", ["project_id", "connector_type", "enabled"])

    op.create_table(
        "integration_outbox",
        sa.Column("outbox_id", sa.String(32), primary_key=True),
        sa.Column("endpoint_id", sa.String(32), nullable=False),
        sa.Column("project_id", sa.String(128), nullable=True),
        sa.Column("event_type", sa.String(48), nullable=False),
        sa.Column("entity_type", sa.String(48), nullable=False),
        sa.Column("entity_id", sa.String(128), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("payload_json", sa.Text(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="PENDING"),
        sa.Column("attempt_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.String(), nullable=False),
        sa.Column("delivered_at", sa.String(), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.ForeignKeyConstraint(["endpoint_id"], ["integration_endpoints.endpoint_id"], ondelete="CASCADE"),
        sa.CheckConstraint(
            "status IN ('PENDING','RETRYING','DELIVERED','DEAD_LETTER')",
            name="ck_integration_outbox_status",
        ),
        sa.UniqueConstraint("endpoint_id", "idempotency_key", name="uq_integration_outbox_idem"),
    )
    op.create_index("idx_integration_outbox_pending", "integration_outbox", ["status", "next_attempt_at"])

    op.create_table(
        "firmware_compatibility_matrix",
        sa.Column("matrix_id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(128), nullable=False),
        sa.Column("vendor", sa.String(80), nullable=False),
        sa.Column("hardware_model", sa.String(120), nullable=False),
        sa.Column("firmware_version", sa.String(80), nullable=False),
        sa.Column("support_tier", sa.String(24), nullable=False, server_default="SUPPORTED"),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("source", sa.String(32), nullable=False, server_default="MANUAL"),
        sa.Column("created_by", sa.String(128), nullable=False),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.project_id"], ondelete="RESTRICT"),
        sa.CheckConstraint(
            "support_tier IN ('RECOMMENDED','SUPPORTED','DEPRECATED','UNSUPPORTED')",
            name="ck_firmware_compat_matrix_tier",
        ),
        sa.CheckConstraint(
            "source IN ('MANUAL','CSV_IMPORT','CATALYST_CENTER')",
            name="ck_firmware_compat_matrix_source",
        ),
        sa.UniqueConstraint("project_id", "vendor", "hardware_model", "firmware_version", name="uq_firmware_matrix_entry"),
    )
    op.create_index("idx_firmware_compat_matrix_scope", "firmware_compatibility_matrix", ["project_id", "hardware_model"])

    bind = op.get_bind()
    permissions = (
        ("integrations.read", "integrations", "read", "View configured ServiceNow, Splunk, Catalyst Center, and alert endpoints and outbox status"),
        ("integrations.manage", "integrations", "manage", "Configure integration endpoints, retry outbox deliveries, and trigger inventory sync"),
    )
    for code, resource, action, description in permissions:
        bind.execute(
            sa.text("INSERT OR IGNORE INTO permissions(code,resource,action,description) VALUES(:code,:resource,:action,:description)"),
            {"code": code, "resource": resource, "action": action, "description": description},
        )
    grants = {
        "VIEWER": ("integrations.read",),
        "OPERATOR": ("integrations.read",),
        "ADMIN": ("integrations.read", "integrations.manage"),
        "OWNER": ("integrations.read", "integrations.manage"),
    }
    for scope in ("GLOBAL", "PROJECT"):
        for role_name, codes in grants.items():
            for permission in codes:
                bind.execute(
                    sa.text("INSERT OR IGNORE INTO role_permissions(role_id,permission_code) VALUES(:role,:permission)"),
                    {"role": f"{scope.lower()}_{role_name.lower()}", "permission": permission},
                )

    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','42') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261209_32') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "Enterprise integration outbox and compatibility matrix revisions are not destructively reversible. "
        "Restore a verified pre-migration SQLite backup instead."
    )
