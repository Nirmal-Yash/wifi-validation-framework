"""Enforce workspace, device and topology active-parent lifecycle invariants in SQLite.

Revision ID: 20261201_27
Revises: 20261130_26
"""
from alembic import op

revision = "20261201_27"
down_revision = "20261130_26"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_projects_require_active_org_insert
        BEFORE INSERT ON projects
        WHEN NEW.status = 'ACTIVE'
          AND NOT EXISTS (
            SELECT 1 FROM organizations WHERE organization_id = NEW.organization_id AND status = 'ACTIVE'
          )
        BEGIN
          SELECT RAISE(ABORT, 'projects require an active parent organization');
        END"""
    )
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_projects_require_active_org_update
        BEFORE UPDATE OF status, organization_id ON projects
        WHEN NEW.status = 'ACTIVE'
          AND NOT EXISTS (
            SELECT 1 FROM organizations WHERE organization_id = NEW.organization_id AND status = 'ACTIVE'
          )
        BEGIN
          SELECT RAISE(ABORT, 'projects require an active parent organization');
        END"""
    )
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_labs_require_active_project_insert
        BEFORE INSERT ON labs
        WHEN NEW.status = 'ACTIVE'
          AND NOT EXISTS (
            SELECT 1 FROM projects WHERE project_id = NEW.project_id AND status = 'ACTIVE'
          )
        BEGIN
          SELECT RAISE(ABORT, 'labs require an active parent project');
        END"""
    )
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_labs_require_active_project_update
        BEFORE UPDATE OF status, project_id ON labs
        WHEN NEW.status = 'ACTIVE'
          AND NOT EXISTS (
            SELECT 1 FROM projects WHERE project_id = NEW.project_id AND status = 'ACTIVE'
          )
        BEGIN
          SELECT RAISE(ABORT, 'labs require an active parent project');
        END"""
    )
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_topology_profiles_require_active_parent_insert
        BEFORE INSERT ON topology_profiles
        WHEN NEW.status = 'ACTIVE'
          AND (
            NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND status = 'ACTIVE')
            OR (NEW.lab_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM labs WHERE lab_id = NEW.lab_id AND status = 'ACTIVE'))
          )
        BEGIN
          SELECT RAISE(ABORT, 'topology profiles require an active parent project and lab');
        END"""
    )
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_topology_profiles_require_active_parent_update
        BEFORE UPDATE OF status, project_id, lab_id ON topology_profiles
        WHEN NEW.status = 'ACTIVE'
          AND (
            NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND status = 'ACTIVE')
            OR (NEW.lab_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM labs WHERE lab_id = NEW.lab_id AND status = 'ACTIVE'))
          )
        BEGIN
          SELECT RAISE(ABORT, 'topology profiles require an active parent project and lab');
        END"""
    )
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_devices_require_active_parent_insert
        BEFORE INSERT ON devices
        WHEN NEW.status = 'ACTIVE'
          AND (
            NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND status = 'ACTIVE')
            OR NOT EXISTS (SELECT 1 FROM labs WHERE lab_id = NEW.lab_id AND status = 'ACTIVE')
          )
        BEGIN
          SELECT RAISE(ABORT, 'devices require an active parent project and lab');
        END"""
    )
    op.execute(
        """CREATE TRIGGER IF NOT EXISTS trg_devices_require_active_parent_update
        BEFORE UPDATE OF status, project_id, lab_id ON devices
        WHEN NEW.status = 'ACTIVE'
          AND (
            NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND status = 'ACTIVE')
            OR NOT EXISTS (SELECT 1 FROM labs WHERE lab_id = NEW.lab_id AND status = 'ACTIVE')
          )
        BEGIN
          SELECT RAISE(ABORT, 'devices require an active parent project and lab');
        END"""
    )

    bind = op.get_bind()
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('version','37') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )
    bind.exec_driver_sql(
        "INSERT INTO schema_meta(key,value) VALUES('alembic_revision','20261201_27') "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    )


def downgrade() -> None:
    raise RuntimeError(
        "Workspace and topology lifecycle integrity constraints are not destructively reversible. "
        "Restore a verified pre-migration SQLite backup instead."
    )
