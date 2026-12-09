"""Add firmware compatibility metadata on devices and event-driven drift_records.

Revision ID: 20261202_29
Revises: 20261202_28
"""
from alembic import op
import sqlalchemy as sa

revision = "20261202_29"
down_revision = "20261202_28"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("devices", sa.Column("firmware_version", sa.String(80), nullable=True))
    op.add_column("devices", sa.Column("hardware_model", sa.String(120), nullable=True))
    op.add_column(
        "devices",
        sa.Column("compatible_firmware_versions_json", sa.Text(), nullable=False, server_default="[]"),
    )
    op.add_column("devices", sa.Column("location", sa.String(120), nullable=True))
    op.add_column("devices", sa.Column("zone", sa.String(80), nullable=True))
    op.add_column("devices", sa.Column("logical_node_id", sa.String(64), nullable=True))

    op.create_table(
        "drift_records",
        sa.Column("drift_id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(128), nullable=False),
        sa.Column("lab_id", sa.String(128), nullable=False),
        sa.Column("device_id", sa.String(128), nullable=False),
        sa.Column("observation_id", sa.String(32), nullable=True),
        sa.Column("config_revision_id", sa.String(128), nullable=True),
        sa.Column("intent_revision_id", sa.String(128), nullable=True),
        sa.Column("expected_hash", sa.String(64), nullable=False),
        sa.Column("observed_hash", sa.String(64), nullable=False),
        sa.Column("drift_fields_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="OPEN"),
        sa.Column("detected_at", sa.String(), nullable=False),
        sa.Column("resolved_at", sa.String(), nullable=True),
        sa.Column("resolved_by", sa.String(128), nullable=True),
        sa.Column("resolution_note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(
            ["project_id", "lab_id"], ["labs.project_id", "labs.lab_id"],
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(["device_id"], ["devices.device_id"], ondelete="RESTRICT"),
        sa.CheckConstraint("severity IN ('COSMETIC','FUNCTIONAL','SECURITY')", name="ck_drift_records_severity"),
        sa.CheckConstraint("status IN ('OPEN','ACKNOWLEDGED','RESOLVED')", name="ck_drift_records_status"),
    )
    op.create_index("idx_drift_records_project_status", "drift_records", ["project_id", "lab_id", "status", "severity"])
    op.create_index("idx_drift_records_device", "drift_records", ["device_id", "detected_at"])

    bind = op.get_bind()
    bind.execute(
        sa.text("INSERT OR IGNORE INTO permissions(code,resource,action,description) VALUES(:code,:resource,:action,:description)"),
        {"code": "drift.manage", "resource": "drift", "action": "manage", "description": "Acknowledge and resolve configuration/observation drift records"},
    )
    for scope in ("GLOBAL", "PROJECT"):
        for role_name in ("OPERATOR", "ADMIN", "OWNER"):
            bind.execute(
                sa.text("INSERT OR IGNORE INTO role_permissions(role_id,permission_code) VALUES(:role,:permission)"),
                {"role": f"{scope.lower()}_{role_name.lower()}", "permission": "drift.manage"},
            )

    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','39') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261202_29') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "Device firmware compatibility and drift audit records are not destructively reversible. "
        "Restore a verified pre-migration SQLite backup instead."
    )
