from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone

from dashboard.app import create_app
from dashboard.query import DashboardQueryService
from lib.domain import (
    Attempt,
    BusinessOutcome,
    Criticality,
    EnvironmentHealthStatus,
    EvidenceState,
    Run,
    RunLifecycle,
    Severity,
    TestResult,
    TestResultStatus,
    WaiverScope,
)
from lib.repositories import (
    SQLiteAttemptRepository,
    SQLiteDatabase,
    SQLiteRunRepository,
    SQLiteTestResultRepository,
)
from lib.security import AuthManager
from lib.services.waiver_service import WaiverService


def _seed_workspace(database: SQLiteDatabase, *, cred_status: str = "ACTIVE", cred_verify: str = "VERIFIED") -> None:
    now = datetime.now(timezone.utc).isoformat()
    with database.transaction(immediate=True) as connection:
        connection.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-1", "org-1", "Org One", "ACTIVE", now, now),
        )
        connection.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            ("proj-1", "org-1", "proj-1", "Project One", "ACTIVE", now, now),
        )
        connection.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-1", "proj-1", "Lab One", "gns3", "ACTIVE", 1, now, now),
        )
        connection.execute(
            """INSERT INTO managed_credentials(
               credential_id,project_id,device_id,label,credential_type,username,
               secret_provider,secret_reference,status,verification_status,
               last_verified_at,verification_summary,rotated_at,created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("cred-1", "proj-1", "dev-1", "Router SSH", "SSH_PASSWORD", "netadmin",
             "posix", "secret://cred-1", "ACTIVE", cred_verify,
             now, "ok", None, now, now, "owner", "owner"),
        )
        connection.execute(
            """INSERT INTO devices(
               device_id,project_id,lab_id,device_key,name,device_type,host,port,vendor,model,
               username,credential_id,capabilities_json,metadata_json,status,created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("dev-1", "proj-1", "lab-1", "rtr-1", "Core Router 1", "ROUTER", "192.0.2.10", 22,
             "Cisco", "IOSv", "netadmin", "cred-1", "{}", "{}", "ACTIVE", now, now, "owner", "owner"),
        )
        if cred_status != "ACTIVE":
            connection.execute(
                "UPDATE managed_credentials SET status = ? WHERE credential_id = 'cred-1'",
                (cred_status,),
            )
        connection.execute(
            """INSERT INTO topology_profiles(
               profile_id,project_id,name,description,scope_type,scope_id,lab_id,status,
               created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("top-1", "proj-1", "Main Lab Topology", "", "LAB", "lab-1", "lab-1",
             "ACTIVE", now, now, "owner", "owner"),
        )
        connection.execute(
            """INSERT INTO topology_revisions(
               revision_id,profile_id,revision_number,definition_json,content_sha256,status,
               created_at,created_by,published_at,published_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("top-rev-1", "top-1", 1, '{"nodes":[],"links":[]}', "a" * 64,
             "PUBLISHED", now, "owner", now, "owner"),
        )
        connection.execute(
            """INSERT INTO topology_revisions(
               revision_id,profile_id,revision_number,definition_json,content_sha256,status,
               created_at,created_by,published_at,published_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("top-rev-2", "top-1", 2, '{"nodes":[{"id":"n1"}],"links":[]}', "c" * 64,
             "PUBLISHED", now, "owner", now, "owner"),
        )
        connection.execute(
            """INSERT INTO configuration_schemas(
               schema_record_id,project_id,schema_id,version,name,definition_json,status,created_at,created_by
               ) VALUES(?,?,?,?,?,?,?,?,?)""",
            ("sch-1", "proj-1", "router-base", 1, "Router Base", '{"type":"object"}', "ACTIVE", now, "owner"),
        )
        connection.execute(
            """INSERT INTO configuration_profiles(
               profile_id,project_id,name,description,scope_type,scope_id,schema_record_id,status,
               created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("cfg-1", "proj-1", "Edge Policy", "", "DEVICE", "dev-1", "sch-1",
             "PUBLISHED", now, now, "owner", "owner"),
        )
        v1 = json.dumps({"ssid": "CorpNet", "channel": 36, "psk_password": "old"})
        v2 = json.dumps({"ssid": "CorpNet", "channel": 48, "psk_password": "new", "tx_power": 20})
        connection.execute(
            """INSERT INTO configuration_revisions(
               revision_id,profile_id,schema_record_id,revision_number,values_json,configuration_hash,
               provenance_json,parent_revision_id,status,created_at,created_by,published_at,published_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("cfg-rev-1", "cfg-1", "sch-1", 1, v1, hashlib.sha256(v1.encode()).hexdigest(),
             "{}", None, "PUBLISHED", now, "owner", now, "owner"),
        )
        connection.execute(
            """INSERT INTO configuration_revisions(
               revision_id,profile_id,schema_record_id,revision_number,values_json,configuration_hash,
               provenance_json,parent_revision_id,status,created_at,created_by,published_at,published_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("cfg-rev-2", "cfg-1", "sch-1", 2, v2, hashlib.sha256(v2.encode()).hexdigest(),
             "{}", "cfg-rev-1", "DRAFT", now, "owner", None, None),
        )
        connection.execute(
            """INSERT INTO configuration_assignments(
               assignment_id,project_id,target_type,target_id,profile_id,revision_id,assigned_at,assigned_by
               ) VALUES(?,?,?,?,?,?,?,?)""",
            ("assign-1", "proj-1", "DEVICE", "dev-1", "cfg-1", "cfg-rev-1", now, "owner"),
        )
        intent_def = json.dumps({"vlans": [10, 20], "bgp": {"asn": 65001}})
        connection.execute(
            """INSERT INTO network_intent_profiles(
               profile_id,project_id,topology_profile_id,name,description,scope_type,scope_id,lab_id,status,
               created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("intent-1", "proj-1", "top-1", "Campus Intent", "", "LAB", "lab-1", "lab-1",
             "ACTIVE", now, now, "owner", "owner"),
        )
        connection.execute(
            """INSERT INTO network_intent_revisions(
               revision_id,profile_id,topology_revision_id,topology_content_sha256,schema_version,
               revision_number,definition_json,intent_sha256,provenance_json,parent_revision_id,status,
               created_at,created_by,published_at,published_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("int-rev-1", "intent-1", "top-rev-1", "a" * 64, "1.0",
             1, intent_def, hashlib.sha256(intent_def.encode()).hexdigest(), "{}", None, "PUBLISHED",
             now, "owner", now, "owner"),
        )
        connection.execute(
            """INSERT INTO pipeline_definitions(
               pipeline_id,project_id,lab_id,name,description,status,created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("pipe-1", "proj-1", "lab-1", "Nightly Smoke", "", "ACTIVE", now, now, "owner", "owner"),
        )
        pdef = json.dumps({"steps": [{"step_key": "apply", "step_type": "CONFIG_DEPLOY", "profile_id": "cfg-1"}]})
        connection.execute(
            """INSERT INTO pipeline_revisions(
               revision_id,pipeline_id,revision_number,definition_json,definition_sha256,status,
               created_at,created_by,published_at,published_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("pipe-rev-1", "pipe-1", 1, pdef, hashlib.sha256(pdef.encode()).hexdigest(),
             "DRAFT", now, "owner", None, None),
        )


def test_preflight_run_endpoints_and_strict_block(tmp_path):
    db_path = tmp_path / "preflight_block.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    _seed_workspace(db, cred_status="REVOKED", cred_verify="FAILED")

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    resp = client.post("/api/v1/preflight/run", json={
        "project_id": "proj-1",
        "lab_id": "lab-1",
        "firmware_version": "v2.0",
        "tests": ["wifi-connect"],
    })
    assert resp.status_code == 200
    report = resp.get_json()["data"]
    assert report["status"] == "BLOCKED"
    assert report["ready"] is False
    assert report["blocking_count"] >= 1
    codes = {item["code"] for item in report["checks"]}
    assert "CREDENTIAL_REVOKED" in codes

    # Strict preflight blocks unsafe launch cleanly with 409
    blocked_launch = client.post("/api/v1/runs", json={
        "project_id": "proj-1",
        "lab_id": "lab-1",
        "firmware_version": "v2.0",
        "tests": ["wifi-connect"],
        "strict_preflight": True,
    })
    assert blocked_launch.status_code == 409
    assert blocked_launch.get_json()["error"]["code"] == "PREFLIGHT_BLOCKED"


def test_preflight_config_intent_and_pipeline_impact_reports(tmp_path):
    db_path = tmp_path / "preflight_impact.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    _seed_workspace(db)

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    # Configuration publish vs deploy impact
    cfg_pub = client.post("/api/v1/preflight/configuration/cfg-1/impact", json={
        "revision_id": "cfg-rev-2",
        "action": "publish",
    })
    assert cfg_pub.status_code == 200
    cfg_data = cfg_pub.get_json()["data"]
    assert cfg_data["ready"] is True
    assert cfg_data["status"] == "WARNING"  # Existing assignment in scope
    assert len(cfg_data["impact"]["affected_devices"]) == 1
    assert cfg_data["impact"]["diff"]["changed_count"] == 2
    assert cfg_data["impact"]["diff"]["added_count"] == 1
    # Redacted secret values in diff preview
    redacted = {item["path"]: item["after"] for item in cfg_data["impact"]["diff"]["changes"]}
    assert redacted["psk_password"] == "[REDACTED]"

    cfg_deploy_draft = client.post("/api/v1/preflight/configuration/cfg-1/impact", json={
        "revision_id": "cfg-rev-2",
        "action": "deploy",
    })
    assert cfg_deploy_draft.status_code == 200
    assert cfg_deploy_draft.get_json()["data"]["status"] == "BLOCKED"

    # Network Intent impact sees newer topology revision drift (top-rev-2 > top-rev-1)
    intent_resp = client.post("/api/v1/preflight/network-intent/intent-1/impact", json={
        "revision_id": "int-rev-1",
    })
    assert intent_resp.status_code == 200
    intent_data = intent_resp.get_json()["data"]
    assert intent_data["status"] == "WARNING"
    assert "TOPOLOGY_REVISION_DRIFT" in {c["code"] for c in intent_data["checks"]}

    # Pipeline with only a DRAFT revision is blocked
    pipe_resp = client.post("/api/v1/preflight/pipelines/pipe-1", json={})
    assert pipe_resp.status_code == 200
    pipe_data = pipe_resp.get_json()["data"]
    assert pipe_data["status"] == "BLOCKED"
    assert "NO_PUBLISHED_PIPELINE_REVISION" in {c["code"] for c in pipe_data["checks"]}


def test_release_gate_enriches_flakiness_waiver_expiry_and_baseline_age(tmp_path):
    db_path = tmp_path / "gate_enriched.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    _seed_workspace(db)

    run_repo = SQLiteRunRepository(db)
    attempt_repo = SQLiteAttemptRepository(db)
    result_repo = SQLiteTestResultRepository(db)
    waiver_svc = WaiverService.from_sqlite(db)

    now = datetime.now(timezone.utc)
    older = now - timedelta(days=20)
    mid = now - timedelta(days=2)

    runs_spec = [
        ("run-base", "RUN-BASE", older, TestResultStatus.PASS),
        ("run-mid", "RUN-MID", mid, TestResultStatus.FAIL),
        ("run-curr", "RUN-CURR", now, TestResultStatus.PASS),
    ]
    for idx, (rid, did, ts, tstatus) in enumerate(runs_spec, start=1):
        run_repo.save(Run(
            run_id=rid,
            display_id=did,
            firmware_version="v1.0",
            lab_id="lab-1",
            validation_profile="smoke",
            selected_tests=("wifi.latency.threshold",),
            test_definition_versions={"wifi.latency.threshold": "1.0"},
            resolved_config={},
            configuration_hash=hashlib.sha256(rid.encode()).hexdigest(),
            repository_commit="abc123",
            lifecycle=RunLifecycle.COMPLETED,
            outcome=BusinessOutcome.VALIDATED if tstatus is TestResultStatus.PASS else BusinessOutcome.REJECTED,
            environment_health=EnvironmentHealthStatus.HEALTHY,
            created_at=ts,
            started_at=ts,
            completed_at=ts,
            provenance="NATIVE",
        ))
        aid = f"att-{idx}"
        attempt_repo.save(Attempt(attempt_id=aid, run_id=rid, number=1, started_at=ts, completed_at=ts))
        result_repo.save(TestResult(
            test_result_id=f"tr-{idx}",
            run_id=rid,
            attempt_id=aid,
            test_id="wifi.latency.threshold",
            node_id="wifi.latency.threshold",
            test_version="1.0",
            status=tstatus,
            criticality=Criticality.BLOCKING,
            severity=Severity.HIGH,
            evidence_state=EvidenceState.COMPLETE,
            started_at=ts,
            completed_at=ts,
        ))

    waiver_svc.create(
        scope=WaiverScope.RUN,
        target_id="run-curr",
        issue_code="TEST_FAILED",
        reason="Temporary lab noise bypass",
        created_by="qa-lead",
        expires_at=now + timedelta(hours=12),
        audit_reference="CHG-42",
    )

    query = DashboardQueryService(db)
    gate = query.release_gate("run-curr", "run-base")
    assert gate["baseline_age_days"] == 20.0
    assert len(gate["flaky_tests"]) == 1
    assert gate["flaky_tests"][0]["test_id"] == "wifi.latency.threshold"
    assert len(gate["expiring_waivers"]) == 1
    assert gate["expiring_waivers"][0]["audit_reference"] == "CHG-42"
    warning_codes = {item["code"] for item in gate["preflight_warnings"]}
    assert {"STALE_BASELINE", "FLAKY_TESTS_DETECTED", "WAIVER_EXPIRING_SOON"} <= warning_codes
