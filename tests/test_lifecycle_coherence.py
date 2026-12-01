from __future__ import annotations

import sqlite3
import pytest

from dashboard.app import create_app
from lib.repositories import SQLiteDatabase
from lib.security import AuthManager
from lib.services.device_inventory import DeviceInventoryError, DeviceInventoryService
from lib.services.topology_studio import TopologyStudioError, TopologyStudioService


def _bootstrap_workspace(db: SQLiteDatabase) -> None:
    now = "2026-12-01T00:00:00+00:00"
    with db.transaction(immediate=True) as connection:
        connection.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-1", "org-one", "Org One", "ACTIVE", now, now),
        )
        connection.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            ("proj-1", "org-1", "proj-one", "Project One", "ACTIVE", now, now),
        )
        connection.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,topology_version,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-1", "proj-1", "Lab One", "gns3", 1, "ACTIVE", now, now),
        )


def test_workspace_hierarchy_and_cascade_archival_lifecycle(tmp_path):
    db = SQLiteDatabase(tmp_path / "lifecycle.sqlite")
    db.initialize()
    _bootstrap_workspace(db)
    app = create_app(db.path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    # Create topology profile & device in active scope
    topo_svc = TopologyStudioService(db)
    profile = topo_svc.create_profile(project_id="proj-1", name="Lab Topo", scope_type="LAB", scope_id="lab-1", actor="owner")
    dev_svc = DeviceInventoryService(db)
    device = dev_svc.create(
        {"project_id": "proj-1", "lab_id": "lab-1", "device_key": "r1", "name": "R1", "device_type": "ROUTER", "host": "10.0.0.1"},
        actor="owner",
    )

    # Archiving Organization without cascade is blocked while active children exist
    blocked = client.patch("/api/v1/workspace/organizations/org-1", json={"status": "ARCHIVED"})
    assert blocked.status_code == 409

    # Archiving Organization with cascade=true atomically archives Project, Lab, Topology Profile & Device
    cascaded = client.patch("/api/v1/workspace/organizations/org-1", json={"status": "ARCHIVED", "cascade": True})
    assert cascaded.status_code == 200
    assert cascaded.get_json()["data"]["status"] == "ARCHIVED"

    with db.connection() as conn:
        assert conn.execute("SELECT status FROM projects WHERE project_id='proj-1'").fetchone()["status"] == "ARCHIVED"
        assert conn.execute("SELECT status FROM labs WHERE lab_id='lab-1'").fetchone()["status"] == "ARCHIVED"
        assert conn.execute("SELECT status FROM topology_profiles WHERE profile_id=?", (profile["profile_id"],)).fetchone()["status"] == "ARCHIVED"
        assert conn.execute("SELECT status FROM devices WHERE device_id=?", (device["device_id"],)).fetchone()["status"] == "ARCHIVED"

    # Creating or reactivating child resources while parent Organization is ARCHIVED is rejected
    new_proj = client.post("/api/v1/workspace/projects", json={"organization_id": "org-1", "slug": "sub", "name": "Sub"})
    assert new_proj.status_code == 409
    react_proj = client.patch("/api/v1/workspace/projects/proj-1", json={"status": "ACTIVE"})
    assert react_proj.status_code == 409
    with pytest.raises(DeviceInventoryError, match="active Lab|active Organization"):
        dev_svc.update(device["device_id"], {"status": "ACTIVE"}, actor="owner")

    # SQLite trigger prevents direct SQL child activation under an archived parent
    with pytest.raises(sqlite3.IntegrityError, match="active parent"):
        with db.transaction(immediate=True) as conn:
            conn.execute("UPDATE projects SET status='ACTIVE' WHERE project_id='proj-1'")


def test_topology_profile_archive_reactivate_and_device_reactivation(tmp_path):
    db = SQLiteDatabase(tmp_path / "topo-lifecycle.sqlite")
    db.initialize()
    _bootstrap_workspace(db)
    app = create_app(db.path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    topo_svc = TopologyStudioService(db)
    profile = topo_svc.create_profile(project_id="proj-1", name="Core", actor="owner")
    rev = topo_svc.create_revision(profile["profile_id"], definition={"nodes": [], "links": []}, actor="owner")

    archived = client.patch(f"/api/v1/topologies/{profile['profile_id']}", json={"status": "ARCHIVED"})
    assert archived.status_code == 200
    assert archived.get_json()["data"]["status"] == "ARCHIVED"

    # Cannot publish or add revision while profile is archived
    with pytest.raises(TopologyStudioError, match="archived"):
        topo_svc.publish(profile["profile_id"], rev["revision_id"], actor="owner")

    reactivated = client.patch(f"/api/v1/topologies/{profile['profile_id']}", json={"status": "ACTIVE"})
    assert reactivated.status_code == 200
    assert reactivated.get_json()["data"]["status"] == "ACTIVE"

    published = topo_svc.publish(profile["profile_id"], rev["revision_id"], actor="owner")
    assert published["status"] == "PUBLISHED"

    # Device reactivation works cleanly via explicit {"status": "ACTIVE"} while edits remain blocked
    dev_svc = DeviceInventoryService(db)
    device = dev_svc.create(
        {"project_id": "proj-1", "lab_id": "lab-1", "device_key": "ap1", "name": "AP1", "device_type": "ACCESS_POINT", "host": "10.0.0.2"},
        actor="owner",
    )
    dev_svc.update(device["device_id"], {"status": "ARCHIVED"}, actor="owner")
    with pytest.raises(DeviceInventoryError, match="archived"):
        dev_svc.update(device["device_id"], {"name": "Blocked"}, actor="owner")
    restored = dev_svc.update(device["device_id"], {"status": "ACTIVE"}, actor="owner")
    assert restored["status"] == "ACTIVE"
