"""Persist auth rate limits, tamper-evident audit checkpoints and query indexes.

Revision ID: 20261130_26
Revises: 20261126_25
"""
from alembic import op
import sqlalchemy as sa

revision = "20261130_26"
down_revision = "20261126_25"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "auth_rate_limits",
        sa.Column("rate_key", sa.String(256), primary_key=True),
        sa.Column("attempts_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("blocked_until", sa.String(), nullable=True),
        sa.Column("block_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.CheckConstraint(
            "block_count >= 0",
            name="ck_auth_rate_limits_block_count",
        ),
    )
    op.create_index(
        "idx_auth_rate_limits_updated",
        "auth_rate_limits",
        ["updated_at"],
    )

    op.create_table(
        "security_audit_checkpoints",
        sa.Column("checkpoint_id", sa.String(32), primary_key=True),
        sa.Column("prev_checkpoint_id", sa.String(32), nullable=True),
        sa.Column("prev_chain_sha256", sa.String(64), nullable=False),
        sa.Column("last_audit_id", sa.String(128), nullable=False),
        sa.Column("event_count", sa.Integer(), nullable=False),
        sa.Column("chain_sha256", sa.String(64), nullable=False),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.Column("created_by", sa.String(128), nullable=False),
        sa.CheckConstraint(
            "event_count >= 0",
            name="ck_security_audit_checkpoints_count",
        ),
        sa.CheckConstraint(
            "length(prev_chain_sha256)=64 AND prev_chain_sha256 NOT GLOB '*[^0-9a-f]*'",
            name="ck_security_audit_checkpoints_prev_hash",
        ),
        sa.CheckConstraint(
            "length(chain_sha256)=64 AND chain_sha256 NOT GLOB '*[^0-9a-f]*'",
            name="ck_security_audit_checkpoints_hash",
        ),
        sa.CheckConstraint(
            "length(trim(created_by)) BETWEEN 1 AND 128",
            name="ck_security_audit_checkpoints_actor",
        ),
    )
    op.create_index(
        "idx_security_audit_checkpoints_created",
        "security_audit_checkpoints",
        ["created_at", "checkpoint_id"],
    )
    op.execute(
        """CREATE TRIGGER trg_security_audit_checkpoints_no_update
        BEFORE UPDATE ON security_audit_checkpoints
        BEGIN SELECT RAISE(ABORT, 'security audit checkpoints are immutable'); END"""
    )
    op.execute(
        """CREATE TRIGGER trg_security_audit_checkpoints_no_delete
        BEFORE DELETE ON security_audit_checkpoints
        BEGIN SELECT RAISE(ABORT, 'security audit checkpoints cannot be deleted'); END"""
    )

    op.create_index(
        "idx_runs_lab_created",
        "runs",
        ["lab_id", "created_at"],
    )
    op.create_index(
        "idx_artifacts_run_type",
        "artifacts",
        ["run_id", "artifact_type"],
    )

    bind = op.get_bind()
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','36') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261130_26') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "Security audit checkpoints and schema version 36 cannot be downgraded automatically; "
        "restore a verified pre-migration backup instead."
    )
