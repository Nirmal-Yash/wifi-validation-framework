"""Add Project governance_mode, Lab runtime lifecycle state, and worker_heartbeats table.

Revision ID: 20261210_33
Revises: 20261209_32
"""
from alembic import op
import sqlalchemy as sa

revision = "20261210_33"
down_revision = "20261209_32"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "projects",
        sa.Column("governance_mode", sa.String(24), nullable=False, server_default="STANDARD"),
    )
    op.add_column(
        "labs",
        sa.Column("runtime_state", sa.String(24), nullable=False, server_default="DRAFT"),
    )
    op.add_column("labs", sa.Column("last_health_checked_at", sa.String(), nullable=True))
    op.add_column("labs", sa.Column("last_health_summary", sa.Text(), nullable=True))
    op.add_column("labs", sa.Column("provision_profile", sa.String(64), nullable=True))
    op.add_column("labs", sa.Column("controller_version", sa.String(64), nullable=True))

    op.create_table(
        "worker_heartbeats",
        sa.Column("worker_id", sa.String(128), primary_key=True),
        sa.Column("worker_type", sa.String(32), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("poll_interval_seconds", sa.Float(), nullable=False, server_default="0"),
        sa.Column("last_heartbeat_at", sa.String(), nullable=False),
        sa.Column("last_cycle_at", sa.String(), nullable=True),
        sa.Column("processed_steps_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("processed_outbox_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("reconciled_drifts_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.CheckConstraint(
            "worker_type IN ('PIPELINE_AND_OUTBOX','DRIFT_POLLER')",
            name="ck_worker_heartbeats_type",
        ),
        sa.CheckConstraint(
            "status IN ('RUNNING','IDLE','DEGRADED','STOPPED')",
            name="ck_worker_heartbeats_status",
        ),
    )
    op.create_index("idx_worker_heartbeats_heartbeat", "worker_heartbeats", ["last_heartbeat_at"])

    bind = op.get_bind()
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','43') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261210_33') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "Project governance, Lab runtime state, and worker heartbeat revisions are not destructively reversible. "
        "Restore a verified pre-migration SQLite backup instead."
    )
