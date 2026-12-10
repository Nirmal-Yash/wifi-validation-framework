from __future__ import annotations

from datetime import datetime, timezone

from dashboard.app import create_app
from lib.domain import Attempt, BusinessOutcome, EnvironmentHealthStatus, Run, RunLifecycle
from lib.repositories import SQLiteAttemptRepository, SQLiteDatabase, SQLiteRunRepository
from lib.security import AuthManager
from lib.services.change_request import ChangeRequestService
from lib.services.deploy_readiness import DeployReadinessService
from lib.services.feature_flags import FeatureFlagService
from lib.services.topology_studio import TopologyStudioService


def test_p0_peer_approval_cannot_be_bypassed_and_controlled_project_enforces_gates(tmp_path):
    db_path = tmp_path / "p0_policy.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()

    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-p0", "org-p0", "P0 Org", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at,governance_mode) VALUES(?,?,?,?,?,?,?,?)",
            ("proj-ctrl", "org-p0", "proj-ctrl", "Controlled Project", "ACTIVE", now_iso, now_iso, "CONTROLLED"),
        )
        conn.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-ctrl", "proj-ctrl", "Controlled Lab", "gns3", "ACTIVE", 1, now_iso, now_iso),
        )

    # 1. CONTROLLED project enables regression_gate_enforce & firmware_compat_strict automatically
    flags = FeatureFlagService(db)
    assert flags.is_enabled("regression_gate_enforce", project_id="proj-ctrl") is True
    assert flags.is_enabled("firmware_compat_strict", project_id="proj-ctrl") is True

    # 2. Peer-approval bypass via caller JSON payload is rejected (local actor created the CR)
    cr_svc = ChangeRequestService(db)
    cr = cr_svc.create({"project_id": "proj-ctrl", "lab_id": "lab-ctrl", "title": "Core ACL", "change_type": "CONFIGURATION"}, actor="local")
    cr_svc.transition(cr["change_id"], status="READY_FOR_APPROVAL", actor="local")

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()
    bypass_resp = client.post(
        f"/api/v1/changes/{cr['change_id']}/transition",
        json={"status": "APPROVED", "require_peer_approval": False, "comment": "Self approval bypass attempt"},
        headers={"Idempotency-Key": "p0-bypass-1"},
    )
    assert bypass_resp.status_code == 409
    assert bypass_resp.get_json()["error"]["code"] == "INVALID_TRANSITION"

    # Independent reviewer approves cleanly and records PEER_ENFORCED audit provenance
    approved = cr_svc.transition(cr["change_id"], status="APPROVED", actor="peer-reviewer", comment="Verified by peer")
    assert approved["status"] == "APPROVED"

    # 3. DeployReadiness in CONTROLLED project treats WARNING as deploy_ready=False until waived
    studio = TopologyStudioService(db)
    prof = studio.create_profile(project_id="proj-ctrl", name="Core", scope_type="PROJECT", actor="local")
    rev = studio.create_revision(prof["profile_id"], definition={"nodes": [{"id": "n1", "name": "R1", "node_type": "ROUTER", "x": 100, "y": 100}], "links": []}, actor="local")
    studio.publish(prof["profile_id"], rev["revision_id"], actor="local")

    run = Run(
        run_id="run-ctrl-1", display_id="RUN-CTRL-1", firmware_version="1.0.0", lab_id="lab-ctrl",
        validation_profile="security", selected_tests=("net.vlan.isolation",),
        test_definition_versions={"net.vlan.isolation": "1.0"}, resolved_config={},
        configuration_hash="0" * 64, repository_commit="a" * 40,
        lifecycle=RunLifecycle.COMPLETED, outcome=BusinessOutcome.VALIDATED,
        environment_health=EnvironmentHealthStatus.HEALTHY,
        created_at=now, started_at=now, completed_at=now, project_id="proj-ctrl",
    )
    SQLiteRunRepository(db).save(run)
    SQLiteAttemptRepository(db).save(Attempt(attempt_id="att-ctrl-1", run_id=run.run_id, number=1, started_at=now, completed_at=now))

    dr = DeployReadinessService(db)
    verdict = dr.evaluate("proj-ctrl", "lab-ctrl", topology_revision_id=rev["revision_id"])
    assert verdict["status"] == "WARNING"
    assert verdict["policy_mode"] == "CONTROLLED"
    assert verdict["deploy_ready"] is False
    assert verdict["can_waive_warnings"] is True

    with db.transaction(immediate=True) as conn:
        conn.execute(
            """INSERT INTO release_waivers(waiver_id,scope,target_id,issue_code,reason,created_by,created_at,expires_at,audit_reference,active)
               VALUES(?,?,?,?,?,?,?,?,?,1)""",
            ("wv-1", "PROJECT", "proj-ctrl", "DEPLOY_READINESS_WARNINGS", "Lab devices staged offline", "owner", now_iso, None, "aud-1"),
        )
    waived_verdict = dr.evaluate("proj-ctrl", "lab-ctrl", topology_revision_id=rev["revision_id"])
    assert waived_verdict["status"] == "WARNING"
    assert waived_verdict["deploy_ready"] is True


def test_controlled_governance_blocks_env_and_db_flag_overrides(tmp_path, monkeypatch):
    import pytest
    from lib.services.feature_flags import FeatureFlagPolicyError

    db_path = tmp_path / "p0_flag_lock.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-lk", "org-lk", "Lock Org", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at,governance_mode) VALUES(?,?,?,?,?,?,?,?)",
            ("proj-lk", "org-lk", "proj-lk", "Locked Project", "ACTIVE", now_iso, now_iso, "CONTROLLED"),
        )
        # Even a direct DB project override row cannot turn off CONTROLLED gates
        conn.execute(
            "INSERT INTO feature_flags(flag_key,scope_type,scope_id,enabled,config_json,updated_by,updated_at) VALUES(?,?,?,?,?,?,?)",
            ("regression_gate_enforce", "PROJECT", "proj-lk", 0, "{}", "attacker", now_iso),
        )

    monkeypatch.setenv("NETREGRESS_FEATURE_REGRESSION_GATE", "0")
    monkeypatch.setenv("NETREGRESS_FEATURE_FIRMWARE_COMPAT_STRICT", "false")

    ff = FeatureFlagService(db)
    assert ff.is_enabled("regression_gate_enforce", project_id="proj-lk") is True
    assert ff.is_enabled("firmware_compat_strict", project_id="proj-lk") is True

    with pytest.raises(FeatureFlagPolicyError):
        ff.set_flag("regression_gate_enforce", enabled=False, actor="owner", project_id="proj-lk")

    # Also verify HTTP API rejects disabling via 409 CONTROLLED_POLICY_LOCKED
    app = create_app(database_path=db_path)
    app.config["TESTING"] = True
    client = app.test_client()
    csrf = client.get("/api/v1/auth/csrf").get_json()["data"]["csrf_token"]
    resp = client.put(
        "/api/v1/feature-flags/regression_gate_enforce",
        json={"project_id": "proj-lk", "enabled": False},
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": "p0-lock-flag-1"},
    )
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "CONTROLLED_POLICY_LOCKED"

