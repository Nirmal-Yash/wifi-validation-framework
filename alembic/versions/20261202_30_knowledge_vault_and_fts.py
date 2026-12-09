"""Add Project/Topology Knowledge Vault and SQLite FTS5 evidence search index.

Revision ID: 20261202_30
Revises: 20261202_29
"""
from alembic import op
import sqlalchemy as sa

revision = "20261202_30"
down_revision = "20261202_29"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "project_documents",
        sa.Column("doc_id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(128), nullable=False),
        sa.Column("topology_profile_id", sa.String(128), nullable=True),
        sa.Column("device_id", sa.String(128), nullable=True),
        sa.Column("doc_type", sa.String(32), nullable=False),
        sa.Column("slug", sa.String(80), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="ACTIVE"),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.Column("created_by", sa.String(128), nullable=False),
        sa.Column("updated_at", sa.String(), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.project_id"], ondelete="RESTRICT"),
        sa.CheckConstraint(
            "doc_type IN ('ARCHITECTURE_OVERVIEW','ADR','RUNBOOK','NEW_JOINER_PLAYBOOK','INCIDENT_POSTMORTEM')",
            name="ck_project_documents_type",
        ),
        sa.CheckConstraint("status IN ('ACTIVE','ARCHIVED')", name="ck_project_documents_status"),
        sa.UniqueConstraint("project_id", "slug", name="uq_project_documents_slug"),
    )
    op.create_index("idx_project_documents_scope", "project_documents", ["project_id", "topology_profile_id", "doc_type"])

    op.create_table(
        "project_document_revisions",
        sa.Column("revision_id", sa.String(32), primary_key=True),
        sa.Column("doc_id", sa.String(32), nullable=False),
        sa.Column("revision_number", sa.Integer(), nullable=False),
        sa.Column("content_md", sa.Text(), nullable=False),
        sa.Column("content_sha256", sa.String(64), nullable=False),
        sa.Column("adr_status", sa.String(24), nullable=True),
        sa.Column("linked_topology_sha256", sa.String(64), nullable=True),
        sa.Column("linked_intent_sha256", sa.String(64), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="DRAFT"),
        sa.Column("created_at", sa.String(), nullable=False),
        sa.Column("created_by", sa.String(128), nullable=False),
        sa.Column("published_at", sa.String(), nullable=True),
        sa.Column("published_by", sa.String(128), nullable=True),
        sa.ForeignKeyConstraint(["doc_id"], ["project_documents.doc_id"], ondelete="RESTRICT"),
        sa.CheckConstraint("status IN ('DRAFT','PUBLISHED')", name="ck_project_doc_revisions_status"),
        sa.CheckConstraint(
            "adr_status IS NULL OR adr_status IN ('PROPOSED','ACCEPTED','DEPRECATED','SUPERSEDED')",
            name="ck_project_doc_revisions_adr_status",
        ),
        sa.UniqueConstraint("doc_id", "revision_number", name="uq_project_doc_revision_number"),
    )
    op.create_index("idx_project_doc_revisions_doc", "project_document_revisions", ["doc_id", "revision_number"])

    op.execute(
        """CREATE TRIGGER trg_project_doc_revisions_published_immutable
        BEFORE UPDATE ON project_document_revisions
        WHEN OLD.status = 'PUBLISHED'
        BEGIN
          SELECT RAISE(ABORT, 'published knowledge document revisions are immutable');
        END"""
    )
    op.execute(
        """CREATE TRIGGER trg_project_doc_revisions_no_delete
        BEFORE DELETE ON project_document_revisions
        BEGIN
          SELECT RAISE(ABORT, 'knowledge document revisions cannot be deleted');
        END"""
    )

    op.execute(
        """CREATE VIRTUAL TABLE IF NOT EXISTS evidence_fts USING fts5(
            entity_type,
            entity_id UNINDEXED,
            project_id UNINDEXED,
            run_id UNINDEXED,
            device_id UNINDEXED,
            title,
            body
        )"""
    )

    bind = op.get_bind()
    permissions = (
        ("knowledge.read", "knowledge", "read", "View Project/Topology knowledge vault and onboarding playbooks"),
        ("knowledge.manage", "knowledge", "manage", "Create and edit draft knowledge documents"),
        ("knowledge.publish", "knowledge", "publish", "Publish immutable knowledge document revisions"),
    )
    for code, resource, action, description in permissions:
        bind.execute(
            sa.text("INSERT OR IGNORE INTO permissions(code,resource,action,description) VALUES(:code,:resource,:action,:description)"),
            {"code": code, "resource": resource, "action": action, "description": description},
        )
    grants = {
        "VIEWER": ("knowledge.read",),
        "OPERATOR": ("knowledge.read", "knowledge.manage"),
        "ADMIN": ("knowledge.read", "knowledge.manage", "knowledge.publish"),
        "OWNER": ("knowledge.read", "knowledge.manage", "knowledge.publish"),
    }
    for scope in ("GLOBAL", "PROJECT"):
        for role_name, codes in grants.items():
            for permission in codes:
                bind.execute(
                    sa.text("INSERT OR IGNORE INTO role_permissions(role_id,permission_code) VALUES(:role,:permission)"),
                    {"role": f"{scope.lower()}_{role_name.lower()}", "permission": permission},
                )

    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','40') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261202_30') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "Knowledge Vault revisions are audit-bearing and not destructively reversible. "
        "Restore a verified pre-migration SQLite backup instead."
    )
