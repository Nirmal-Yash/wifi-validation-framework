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


def test_governed_run_enforces_preflight_without_client_flag(tmp_path):
    db_path = tmp_path / "governed_preflight.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    _seed_workspace(db, cred_status="REVOKED", cred_verify="FAILED")

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    resp = client.post("/api/v1/runs", json={
        "project_id": "proj-1",
        "lab_id": "lab-1",
        "firmware_version": "v2.0",
        "tests": ["wifi-connect"],
    })
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PREFLIGHT_BLOCKED"


def test_pipeline_preflight_and_enqueue_block_recovery_required_and_invalid_tests(tmp_path):
    db_path = tmp_path / "pipeline_preflight.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    _seed_workspace(db)
    now = datetime.now(timezone.utc).isoformat()
    invalid_def = json.dumps({
        "steps": [
            {"step_key": "cfg", "step_type": "CONFIG_DEPLOY", "input": {"profile_id": "cfg-1"}},
            {"step_key": "val", "step_type": "VALIDATION_RUN", "input": {"tests": ["nonexistent.test.selector"]}},
        ]
    })
    with db.transaction(immediate=True) as connection:
        connection.execute(
            """INSERT INTO pipeline_revisions(
               revision_id,pipeline_id,revision_number,definition_json,definition_sha256,status,
               created_at,created_by,published_at,published_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("pipe-rev-2", "pipe-1", 2, invalid_def, hashlib.sha256(invalid_def.encode()).hexdigest(),
             "PUBLISHED", now, "owner", now, "owner"),
        )
        connection.execute(
            """INSERT INTO pipeline_executions(
               execution_id,project_id,lab_id,pipeline_id,revision_id,definition_sha256,status,
               inputs_json,result_json,linked_run_id,idempotency_key,created_at,started_at,completed_at,
               created_by,worker_id,lease_expires_at,heartbeat_at,attempt_count,last_error
               ) VALUES(?,?,?,?,?,?,'RECOVERY_REQUIRED','{}','{}',NULL,?,?,NULL,NULL,?,NULL,NULL,NULL,0,NULL)""",
            ("exec-rec-1", "proj-1", "lab-1", "pipe-1", "pipe-rev-2",
             hashlib.sha256(invalid_def.encode()).hexdigest(), "idem-rec-1", now, "owner"),
        )

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    report = client.post("/api/v1/preflight/pipelines/pipe-1", json={"revision_id": "pipe-rev-2"})
    assert report.status_code == 200
    data = report.get_json()["data"]
    assert data["status"] == "BLOCKED"
    codes = {item["code"] for item in data["checks"]}
    assert "INVALID_PIPELINE_TEST_SELECTOR" in codes
    assert "UNRESOLVED_PIPELINE_RECOVERY" in codes

    enqueue = client.post("/api/v1/pipelines/pipe-1/executions", json={"revision_id": "pipe-rev-2"})
    assert enqueue.status_code == 409
    assert enqueue.get_json()["error"]["code"] == "PREFLIGHT_BLOCKED"


def test_run_process_manager_filters_secret_environment_variables(tmp_path, monkeypatch):
    from lib.services.run_process import RunProcessManager

    monkeypatch.setenv("NETREGRESS_SESSION_SECRET", "top-secret-session")
    monkeypatch.setenv("WIFI_AP_PASS", "ok-test-var")
    captured: dict[str, object] = {}

    class FakePopen:
        pid = 4242

        def poll(self):
            return 0

        def wait(self, timeout=None):
            return 0

    def fake_popen(args, **kwargs):
        captured["env"] = kwargs["env"]
        return FakePopen()

    manager = RunProcessManager(tmp_path)
    monkeypatch.setattr("subprocess.Popen", fake_popen)
    monkeypatch.setattr(manager, "_read_proc_stat", lambda pid: {"pid": pid, "pgrp": pid, "session": pid, "start_ticks": 1})
    monkeypatch.setattr(manager, "_wait_for_group_exit", lambda pid, manifest, timeout: True)
    manager._start_command(["pytest", "-q"], env={"NETREGRESS_PROJECT_ID": "proj-1"})
    manager._process_guard  # attribute exists
    child_env = captured["env"]
    assert "NETREGRESS_SESSION_SECRET" not in child_env
    assert child_env["WIFI_AP_PASS"] == "ok-test-var"
    assert child_env["NETREGRESS_PROJECT_ID"] == "proj-1"


def test_inventory_referential_integrity_for_configs_and_credentials(tmp_path):
    from lib.services.configuration_profile_service import (
        ConfigurationProfileError,
        ConfigurationProfileNotFound,
        ConfigurationProfileService,
    )

    db_path = tmp_path / "inventory_ref.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    _seed_workspace(db)
    svc = ConfigurationProfileService(db)

    try:
        svc.apply("cfg-1", "cfg-rev-1", target_type="DEVICE", target_id="nonexistent-dev", actor="owner")
        raise AssertionError("Expected nonexistent DEVICE assignment to be rejected")
    except (ConfigurationProfileError, ConfigurationProfileNotFound):
        pass

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    cfg_resp = client.post("/api/v1/configuration/profiles", json={
        "project_id": "proj-1",
        "name": "Device Scoped Policy",
        "scope_type": "DEVICE",
        "scope_id": "dev-1",
        "schema_record_id": "sch-1",
    }, headers={"Idempotency-Key": "idem-cfg-1"})
    assert cfg_resp.status_code == 201

    bad_cred = client.post("/api/v1/credentials", json={
        "project_id": "proj-1",
        "device_id": "nonexistent-dev",
        "label": "Orphan Secret",
        "credential_type": "SSH_PASSWORD",
        "username": "admin",
        "secret": "secret-pass",
    }, headers={"Idempotency-Key": "idem-cred-1"})
    assert bad_cred.status_code == 404


def test_release_gate_rejects_mismatched_promoted_baseline_scope(tmp_path):
    from lib.domain import Baseline
    from lib.repositories import SQLiteBaselineRepository

    db_path = tmp_path / "baseline_scope.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    _seed_workspace(db)
    run_repo = SQLiteRunRepository(db)
    attempt_repo = SQLiteAttemptRepository(db)
    result_repo = SQLiteTestResultRepository(db)
    baseline_repo = SQLiteBaselineRepository(db)
    now = datetime.now(timezone.utc)

    for idx, (rid, did, fw, dev) in enumerate((("run-b", "RUN-B", "v1.0", "dev-1"), ("run-c", "RUN-C", "v2.0", "dev-2")), start=1):
        run_repo.save(Run(
            run_id=rid,
            display_id=did,
            firmware_version=fw,
            lab_id="lab-1",
            validation_profile="smoke",
            selected_tests=("wifi.latency.threshold",),
            test_definition_versions={"wifi.latency.threshold": "1.0"},
            resolved_config={"device_id": dev},
            configuration_hash=hashlib.sha256(rid.encode()).hexdigest(),
            repository_commit="abc123",
            lifecycle=RunLifecycle.COMPLETED,
            outcome=BusinessOutcome.VALIDATED,
            environment_health=EnvironmentHealthStatus.HEALTHY,
            created_at=now,
            started_at=now,
            completed_at=now,
            provenance="NATIVE",
        ))
        aid = f"att-s-{idx}"
        attempt_repo.save(Attempt(attempt_id=aid, run_id=rid, number=1, started_at=now, completed_at=now))
        result_repo.save(TestResult(
            test_result_id=f"tr-s-{idx}",
            run_id=rid,
            attempt_id=aid,
            test_id="wifi.latency.threshold",
            node_id="wifi.latency.threshold",
            test_version="1.0",
            status=TestResultStatus.PASS,
            criticality=Criticality.BLOCKING,
            severity=Severity.HIGH,
            evidence_state=EvidenceState.COMPLETE,
            started_at=now,
            completed_at=now,
        ))

    baseline_repo.save(Baseline(
        baseline_id="base-scope-1",
        name="Golden V1",
        baseline_run_id="run-b",
        status="ACTIVE",
        promoted_by="owner",
        promoted_at=now,
        device_scope="dev-1",
        firmware_major_scope="v1",
        test_suite_version="",
        lab_class="lab-1",
    ))

    gate = DashboardQueryService(db).release_gate("run-c", "run-b")
    assert gate["accepted"] is False
    assert gate["status"] == "REJECT"
    assert "BASELINE_SCOPE_MISMATCH" in {item["code"] for item in gate["issues"]}
