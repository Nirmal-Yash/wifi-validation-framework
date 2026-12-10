"""Tests for P1 Unified Lab Lifecycle & Provider Discovery."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest

from dashboard.app import create_app
from lib.domain import Lab, Organization, Project, ResourceStatus
from lib.repositories import (
    SQLiteDatabase,
    SQLiteLabRepository,
    SQLiteOrganizationRepository,
    SQLiteProjectRepository,
)
from lib.services.lab_lifecycle import LabLifecycleService, LabLifecycleTransitionError


def _seed_workspace(db: SQLiteDatabase, *, provider_id: str = "gns3") -> None:
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-lab", "org-lab", "Lab Org", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at,governance_mode) VALUES(?,?,?,?,?,?,?,?)",
            ("proj-lab", "org-lab", "proj-lab", "Lab Project", "ACTIVE", now_iso, now_iso, "STANDARD"),
        )
        conn.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-1", "proj-lab", "GNS3 Lab", provider_id, "ACTIVE", 1, now_iso, now_iso),
        )


def test_lab_lifecycle_service_discovery_and_transitions(tmp_path):
    db = SQLiteDatabase(tmp_path / "lab-life.sqlite")
    db.initialize()
    _seed_workspace(db, provider_id="gns3")

    svc = LabLifecycleService(db)
    initial = svc.get_lifecycle("lab-1")
    assert initial["runtime_state"] == "DRAFT"
    assert initial["can_run_tests"] is False

    # Without a GNS3 binding, discovery moves cleanly to CONFIGURING instead of crashing
    no_bind = svc.probe_and_discover("lab-1", actor="tester")
    assert no_bind["discovered"] is False
    assert no_bind["lifecycle"]["runtime_state"] == "CONFIGURING"

    # Invalid transition must raise
    with pytest.raises(LabLifecycleTransitionError):
        svc.transition_runtime("lab-1", "STOPPING", actor="tester")

    # Mock GNS3 controller discovery
    class FakeGNS3:
        def get_controller_info(self):
            return {
                "controller": {"version": "2.2.49", "local": True},
                "projects": [{"project_id": "g-1", "name": "HQ", "status": "opened"}],
                "templates": [{"template_id": "t-1", "name": "FRR", "category": "router"}],
                "computes": [{"compute_id": "local", "name": "Main", "connected": True}],
                "observed_at": datetime.now(timezone.utc).isoformat(),
            }

    discovered = svc.probe_and_discover("lab-1", actor="tester", gns3_client=FakeGNS3())
    assert discovered["discovered"] is True
    assert discovered["lifecycle"]["runtime_state"] == "READY"
    assert discovered["lifecycle"]["controller_version"] == "2.2.49"
    assert discovered["lifecycle"]["can_run_tests"] is True


def test_lab_lifecycle_and_governance_policy_api(tmp_path):
    db_path = tmp_path / "lab-api.sqlite"
    app = create_app(database_path=db_path)
    app.config["TESTING"] = True
    db = SQLiteDatabase(db_path)
    _seed_workspace(db, provider_id="mock")

    client = app.test_client()
    sess_res = client.get("/api/v1/auth/csrf")
    assert sess_res.status_code == 200
    csrf = sess_res.get_json()["data"]["csrf_token"]

    # In desktop local-admin test mode, verify endpoints + serialized fields
    res_gov = client.put(
        "/api/v1/projects/proj-lab/governance-policy",
        json={"governance_mode": "CONTROLLED"},
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": "gov-policy-1"},
    )
    assert res_gov.status_code == 200, res_gov.get_json()
    assert res_gov.get_json()["data"]["governance_mode"] == "CONTROLLED"

    res_disc = client.post(
        "/api/v1/labs/lab-1/discover",
        json={},
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": "lab-discover-1"},
    )
    assert res_disc.status_code == 200
    assert res_disc.get_json()["data"]["lifecycle"]["runtime_state"] == "READY"

    res_life = client.get("/api/v1/labs/lab-1/lifecycle")
    assert res_life.status_code == 200
    assert res_life.get_json()["data"]["runtime_state"] == "READY"

    res_rt = client.post(
        "/api/v1/labs/lab-1/runtime",
        json={"runtime_state": "RUNNING", "summary": {"runner": "active"}},
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": "lab-runtime-1"},
    )
    assert res_rt.status_code == 200
    assert res_rt.get_json()["data"]["runtime_state"] == "RUNNING"

    res_list = client.get("/api/v1/workspace/projects/proj-lab/labs")
    assert res_list.status_code == 200
    lab_item = res_list.get_json()["data"]["items"][0]
    assert lab_item["runtime_state"] == "RUNNING"


def test_lab_readiness_requires_provider_evidence_and_rejects_unverified_providers(tmp_path):
    db_path = tmp_path / "lab-evidence.sqlite"
    app = create_app(database_path=db_path)
    app.config["TESTING"] = True
    db = SQLiteDatabase(db_path)
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-ev", "org-ev", "Ev Org", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at,governance_mode) VALUES(?,?,?,?,?,?,?,?)",
            ("proj-ev", "org-ev", "proj-ev", "Ev Project", "ACTIVE", now_iso, now_iso, "STANDARD"),
        )
        conn.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-pkt", "proj-ev", "PKT Lab", "packet_tracer", "ACTIVE", 1, now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-gns-bad", "proj-ev", "GNS3 Missing Proj", "gns3", "ACTIVE", 1, now_iso, now_iso),
        )
        conn.execute(
            """INSERT INTO devices(device_id,project_id,lab_id,device_key,name,device_type,host,port,vendor,model,username,capabilities_json,metadata_json,status,created_at,updated_at,created_by,updated_by)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("dev-ev", "proj-ev", "lab-gns-bad", "gns3-ctrl", "GNS3 Ctrl", "ROUTER", "127.0.0.1", 3080, "gns3", "controller", "admin", "{}", "{}", "ACTIVE", now_iso, now_iso, "admin", "admin"),
        )
        conn.execute(
            """INSERT INTO managed_credentials(credential_id,project_id,device_id,label,credential_type,username,secret_provider,secret_reference,status,verification_status,created_at,updated_at,created_by,updated_by)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("cred-ev", "proj-ev", "dev-ev", "GNS3 Cred", "API_TOKEN", "admin", "LOCAL", "ref-ev", "ACTIVE", "VERIFIED", now_iso, now_iso, "admin", "admin"),
        )
        conn.execute(
            """INSERT INTO gns3_lab_bindings(binding_id,project_id,lab_id,endpoint_url,gns3_project_id,controller_device_id,credential_id,provider_id,provider_workspace_id,status,created_at,updated_at,created_by,updated_by)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("bind-bad", "proj-ev", "lab-gns-bad", "http://127.0.0.1:3080", "missing-gns3-id", "dev-ev", "cred-ev", "gns3", "missing-gns3-id", "ACTIVE", now_iso, now_iso, "admin", "admin"),
        )

    svc = LabLifecycleService(db)
    # 1. Packet Tracer stays CONFIGURING, never READY
    pkt_res = svc.probe_and_discover("lab-pkt", actor="tester")
    assert pkt_res["discovered"] is False
    assert pkt_res["lifecycle"]["runtime_state"] == "CONFIGURING"

    # 2. GNS3 with missing bound project moves to DEGRADED, never READY
    class FakeGNS3Missing:
        def get_controller_info(self):
            return {
                "controller": {"version": "2.2.49", "local": True},
                "projects": [{"project_id": "other-proj", "name": "Other", "status": "opened"}],
                "templates": [],
                "computes": [],
                "observed_at": now_iso,
            }

    gns_res = svc.probe_and_discover("lab-gns-bad", actor="tester", gns3_client=FakeGNS3Missing())
    assert gns_res["discovered"] is False
    assert gns_res["lifecycle"]["runtime_state"] == "DEGRADED"

    # 3. Direct /runtime API transition to READY without evidence is rejected with 409 EVIDENCE_REQUIRED
    client = app.test_client()
    csrf = client.get("/api/v1/auth/csrf").get_json()["data"]["csrf_token"]
    resp = client.post(
        "/api/v1/labs/lab-pkt/runtime",
        json={"runtime_state": "READY"},
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": "ev-req-1234"},
    )
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "EVIDENCE_REQUIRED"


def test_stale_lab_evidence_blocks_execution_and_runtime_transitions(tmp_path):
    from datetime import timedelta

    db_path = tmp_path / "lab-stale.sqlite"
    app = create_app(database_path=db_path)
    app.config["TESTING"] = True
    db = SQLiteDatabase(db_path)
    _seed_workspace(db, provider_id="gns3")

    class FakeGNS3Ok:
        def get_controller_info(self):
            return {
                "controller": {"version": "2.2.49", "local": True},
                "projects": [{"project_id": "g-1", "name": "HQ", "status": "opened"}],
                "templates": [],
                "computes": [],
                "observed_at": datetime.now(timezone.utc).isoformat(),
            }

    svc = LabLifecycleService(db)
    res = svc.probe_and_discover("lab-1", actor="tester", gns3_client=FakeGNS3Ok())
    assert res["lifecycle"]["runtime_state"] == "READY"
    assert res["lifecycle"]["evidence_fresh"] is True
    assert res["lifecycle"]["can_run_tests"] is True

    # Age last_health_checked_at beyond default 900s TTL
    stale_ts = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    with db.transaction(immediate=True) as conn:
        conn.execute("UPDATE labs SET last_health_checked_at = ? WHERE lab_id = 'lab-1'", (stale_ts,))

    stale_life = svc.get_lifecycle("lab-1")
    assert stale_life["evidence_fresh"] is False
    assert stale_life["can_run_tests"] is False

    client = app.test_client()
    csrf = client.get("/api/v1/auth/csrf").get_json()["data"]["csrf_token"]
    resp = client.post(
        "/api/v1/labs/lab-1/runtime",
        json={"runtime_state": "RUNNING"},
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": "stale-ev-1234"},
    )
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "EVIDENCE_REQUIRED"

