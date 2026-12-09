"""Add OIDC IdP providers/identities, per-user topology layouts, CR comments, and composite indexes.

Revision ID: 20261209_31
Revises: 20261202_30
"""
from alembic import op
import sqlalchemy as sa

revision = "20261209_31"
down_revision = "20261202_30"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "oidc_providers",
        sa.Column("provider_id", sa.String(64), primary_key=True),
        sa.Column("provider_type", sa.String(24), nullable=False),
        sa.Column("display_name", sa.String(120), nullable=False),
        sa.Column("issuer_url", sa.String(500), nullable=False),
        sa.Column("client_id", sa.String(256), nullable=False),
        sa.Column("client_secret_credential_id", sa.String(128), nullable=True),
        sa.Column("tenant_id", sa.String(128), nullable=True),
        sa.Column("allowed_domains_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("default_role_id", sa.String(64), nullable=False, server_default="global_viewer"),
        sa.Column("scopes", sa.String(256), nullable=False, server_default="openid email profile"),
        sa.Column("enabled", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.Column("created_by", sa.String(128), nullable=False),
        sa.CheckConstraint(
            "provider_type IN ('ENTRA_ID','GOOGLE','GENERIC_OIDC')",
            name="ck_oidc_providers_type",
        ),
        sa.CheckConstraint("enabled IN (0,1)", name="ck_oidc_providers_enabled"),
    )

    op.create_table(
        "oidc_auth_states",
        sa.Column("state_id", sa.String(96), primary_key=True),
        sa.Column("provider_id", sa.String(64), nullable=False),
        sa.Column("code_verifier", sa.String(256), nullable=False),
        sa.Column("nonce", sa.String(128), nullable=False),
        sa.Column("redirect_uri", sa.String(512), nullable=False),
        sa.Column("expires_at", sa.String(), nullable=False),
        sa.Column("consumed_at", sa.String(), nullable=True),
        sa.ForeignKeyConstraint(["provider_id"], ["oidc_providers.provider_id"], ondelete="CASCADE"),
    )
    op.create_index("idx_oidc_auth_states_provider", "oidc_auth_states", ["provider_id", "expires_at"])

    op.create_table(
        "user_identities",
        sa.Column("identity_id", sa.String(32), primary_key=True),
        sa.Column("username", sa.String(64), nullable=False),
        sa.Column("provider_id", sa.String(64), nullable=False),
        sa.Column("issuer", sa.String(500), nullable=False),
        sa.Column("subject", sa.String(256), nullable=False),
        sa.Column("email", sa.String(256), nullable=True),
        sa.Column("last_login_at", sa.String(), nullable=True),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.ForeignKeyConstraint(["username"], ["users.username"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["provider_id"], ["oidc_providers.provider_id"], ondelete="CASCADE"),
        sa.UniqueConstraint("issuer", "subject", name="uq_user_identities_issuer_subject"),
    )
    op.create_index("idx_user_identities_username", "user_identities", ["username"])

    op.create_table(
        "user_topology_layouts",
        sa.Column("layout_id", sa.String(32), primary_key=True),
        sa.Column("username", sa.String(64), nullable=False),
        sa.Column("topology_revision_id", sa.String(128), nullable=False),
        sa.Column("positions_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("viewport_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.ForeignKeyConstraint(["username"], ["users.username"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["topology_revision_id"], ["topology_revisions.revision_id"], ondelete="CASCADE"),
        sa.UniqueConstraint("username", "topology_revision_id", name="uq_user_topology_layout"),
    )
    op.create_index("idx_user_topology_layouts_rev", "user_topology_layouts", ["topology_revision_id", "username"])

    op.add_column("change_requests", sa.Column("approval_comment", sa.Text(), nullable=True))
    op.add_column("change_requests", sa.Column("metadata_json", sa.Text(), nullable=False, server_default="{}"))
    op.add_column("drift_records", sa.Column("occurrence_count", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("drift_records", sa.Column("ignored", sa.Integer(), nullable=False, server_default="0"))

    op.create_index("idx_drift_records_device_detected_status", "drift_records", ["device_id", "detected_at", "status"])
    op.create_index("idx_change_requests_scope_status", "change_requests", ["project_id", "status", "updated_at"])

    bind = op.get_bind()
    permissions = (
        ("audit.export", "audit", "export", "Export tamper-evident audit trails as CSV or JSON"),
    )
    for code, resource, action, description in permissions:
        bind.execute(
            sa.text("INSERT OR IGNORE INTO permissions(code,resource,action,description) VALUES(:code,:resource,:action,:description)"),
            {"code": code, "resource": resource, "action": action, "description": description},
        )
    for scope in ("GLOBAL", "PROJECT"):
        for role_name in ("ADMIN", "OWNER"):
            bind.execute(
                sa.text("INSERT OR IGNORE INTO role_permissions(role_id,permission_code) VALUES(:role,:permission)"),
                {"role": f"{scope.lower()}_{role_name.lower()}", "permission": "audit.export"},
            )

    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','41') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261209_31') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "Enterprise identity and layout schema revisions are not destructively reversible. "
        "Restore a verified pre-migration SQLite backup instead."
    )
