"""End-to-end Digital Twin Lifecycle Integration Test (Phase 1 + Phase 2)."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from types import SimpleNamespace

from dashboard.app import create_app
from dashboard.query import DashboardQueryService
from lib.domain import (
    Attempt,
    BusinessOutcome,
    EnvironmentHealthStatus,
    Run,
    RunLifecycle,
)
from lib.repositories import (
    SQLiteAttemptRepository,
    SQLiteDatabase,
    SQLiteRunRepository,
)
from lib.security import AuthManager
from lib.services.device_inventory import DeviceInventoryService
from lib.services.device_observation import DeviceObservationService
from lib.services.firmware_compatibility import FirmwareCompatibilityPolicy
from lib.services.pipeline_service import PipelineService
from lib.services.security_posture import SecurityPostureService

GNS3_FIXTURE = json.dumps({
    "name": "DigitalTwin Branch",
    "project_id": "gns3-twin-1",
    "type": "topology",
    "revision": 9,
    "version": "2.2.49",
    "scene_width": 2000,
    "scene_height": 1000,
    "topology": {
        "nodes": [
            {
                "node_id": "node-r1",
                "name": "CoreRouter",
                "node_type": "dynamips",
                "template_id": "tmpl-ios",
                "x": 150,
                "y": 240,
                "width": 66,
                "height": 45,
                "properties": {"firmware_version": "17.9.4", "zone": "core", "location": "rack-a"},
                "ports": [{"adapter_number": 0, "port_number": 0, "name": "Gi0/0"}],
            },
            {
                "node_id": "node-ap1",
                "name": "BranchAP",
                "node_type": "qemu",
                "template_id": "tmpl-openwrt",
                "x": 420,
                "y": 240,
                "width": 66,
                "height": 45,
                "properties": {"firmware_version": "23.05.2", "zone": "edge", "location": "rack-a"},
                "ports": [{"adapter_number": 0, "port_number": 0, "name": "eth0"}],
            },
        ],
        "links": [
            {
                "link_id": "link-core-ap",
                "nodes": [
                    {"node_id": "node-r1", "adapter_number": 0, "port_number": 0},
                    {"node_id": "node-ap1", "adapter_number": 0, "port_number": 0},
                ],
            }
        ],
    },
}).encode("utf-8")


def test_full_digital_twin_closed_loop_lifecycle(tmp_path):
    db_path = tmp_path / "e2e_twin.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()

    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-e2e", "org-e2e", "E2E Org", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            ("proj-e2e", "org-e2e", "proj-e2e", "E2E Project", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-e2e", "proj-e2e", "E2E Lab", "gns3", "ACTIVE", 1, now_iso, now_iso),
        )

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    # 1. Import GNS3 topology with exact coordinates and publish it
    from io import BytesIO
    imported = client.post(
        "/api/v1/topologies/import/native",
        data={
            "project_id": "proj-e2e",
            "lab_id": "lab-e2e",
            "scope_type": "LAB",
            "scope_id": "lab-e2e",
            "name": "Branch Twin",
            "file": (BytesIO(GNS3_FIXTURE), "branch.gns3"),
        },
        content_type="multipart/form-data",
        headers={"Idempotency-Key": "e2e-import-1"},
    )
    assert imported.status_code == 201, imported.get_json()
    imp_data = imported.get_json()["data"]
    profile_id = imp_data["profile"]["profile_id"]
    topo_rev_id = imp_data["revision"]["revision_id"]
    topo_sha = imp_data["revision"]["content_sha256"]
    assert [(n["x"], n["y"]) for n in imp_data["presentation"]["presentation"]["nodes"]] == [(150.0, 240.0), (420.0, 240.0)]

    pub_topo = client.post(
        f"/api/v1/topologies/{profile_id}/publish",
        json={"revision_id": topo_rev_id},
        headers={"Idempotency-Key": "e2e-topo-pub-1"},
    )
    assert pub_topo.status_code == 200

    # 2. Sync GNS3 logical nodes into Device Inventory
    synced = client.post(
        f"/api/v1/topologies/{profile_id}/revisions/{topo_rev_id}/sync-devices",
        json={"lab_id": "lab-e2e", "default_host": "192.0.2.10"},
        headers={"Idempotency-Key": "e2e-sync-dev-1"},
    )
    assert synced.status_code == 200, synced.get_json()
    created_devices = synced.get_json()["data"]["created"]
    assert len(created_devices) == 2
    ap_device_id = next(d["device_id"] for d in created_devices if d.get("name") == "BranchAP")

    # Populate firmware compatibility matrix and verify incompatible target blocks
    inv = DeviceInventoryService(db)
    inv.update(
        ap_device_id,
        {
            "hardware_model": "GL-MT3000",
            "firmware_version": "23.05.2",
            "compatible_firmware_versions": ["23.05.2", "23.05.3"],
        },
        actor="owner",
    )
    ap_device = inv.get(ap_device_id)
    compat = FirmwareCompatibilityPolicy(db)
    assert compat.evaluate_device(ap_device, "23.05.3")["compatible"] is True
    assert compat.evaluate_device(ap_device, "19.07.0")["status"] == "BLOCK"

    # Seed fresh capability report for all synced devices
    with db.transaction(immediate=True) as conn:
        for item in created_devices:
            cap_json = json.dumps({"supports_wpa2": True, "ssh": True})
            conn.execute(
                """INSERT INTO device_capability_reports(
                    report_id, project_id, device_id, provider_id, platform, software_version,
                    adapter_name, adapter_version, source_type, capabilities_json, capability_sha256,
                    observed_at, recorded_at, recorded_by
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    f"cap_{item['device_id']}",
                    "proj-e2e",
                    item["device_id"],
                    "gns3",
                    "linux_frr",
                    "8.5",
                    "linux_frr",
                    "1.0",
                    "DEVICE_DISCOVERY",
                    cap_json,
                    hashlib.sha256(cap_json.encode()).hexdigest(),
                    now_iso,
                    now_iso,
                    "owner",
                ),
            )

    # 3. Create ChangeRequest & Knowledge Vault doc pinned to topology SHA-256
    chg = client.post(
        "/api/v1/changes",
        json={
            "project_id": "proj-e2e",
            "lab_id": "lab-e2e",
            "title": "Upgrade BranchAP to 23.05.3 and verify VLAN isolation",
            "change_type": "FIRMWARE",
            "topology_profile_id": profile_id,
            "topology_revision_id": topo_rev_id,
            "topology_content_sha256": topo_sha,
            "target_firmware_version": "23.05.3",
        },
        headers={"Idempotency-Key": "e2e-chg-1"},
    )
    assert chg.status_code == 201
    change_id = chg.get_json()["data"]["change_id"]

    doc = client.post(
        "/api/v1/knowledge/documents",
        json={
            "project_id": "proj-e2e",
            "topology_profile_id": profile_id,
            "doc_type": "ARCHITECTURE_OVERVIEW",
            "slug": "branch-twin-overview",
            "title": "Branch Twin Architecture",
        },
        headers={"Idempotency-Key": "e2e-doc-1"},
    )
    assert doc.status_code == 201
    doc_id = doc.get_json()["data"]["doc_id"]
    drev = client.post(
        f"/api/v1/knowledge/documents/{doc_id}/revisions",
        json={
            "content_md": "# Branch Twin\n- CoreRouter links to BranchAP over Gi0/0.\n- VLAN isolation enforced.",
            "linked_topology_sha256": topo_sha,
        },
        headers={"Idempotency-Key": "e2e-drev-1"},
    )
    assert drev.status_code == 201
    drev_id = drev.get_json()["data"]["revision_id"]
    pub_doc = client.post(
        f"/api/v1/knowledge/documents/{doc_id}/publish",
        json={"revision_id": drev_id},
        headers={"Idempotency-Key": "e2e-dpub-1"},
    )
    assert pub_doc.status_code == 200
    assert client.get(f"/api/v1/knowledge/documents/{doc_id}").get_json()["data"]["stale"] is False

    # 4. Validate closed-loop PipelineService accepts FIRMWARE_UPDATE + DEVICE_OBSERVE_SYNC + RELEASE_GATE_EVALUATE
    pipe_svc = PipelineService(db)
    created_pipe = pipe_svc.create_pipeline(
        project_id="proj-e2e",
        lab_id="lab-e2e",
        name="Closed Loop FW Pipeline",
        description="E2E",
        definition={"steps": [{"key": "obs_init", "type": "DEVICE_OBSERVE_SYNC", "name": "Init", "input": {"device_id": ap_device_id}}]},
        actor="owner",
    )
    prev = pipe_svc.create_revision(
        created_pipe["pipeline"]["pipeline_id"],
        definition={
            "steps": [
                {
                    "key": "fw",
                    "type": "FIRMWARE_UPDATE",
                    "name": "Upgrade AP FW",
                    "input": {
                        "device_id": ap_device_id,
                        "target_firmware_version": "23.05.3",
                        "image_path": "firmware/ap-23.05.3.bin",
                        "expected_sha256": "b" * 64,
                        "confirmed": True,
                    },
                },
                {
                    "key": "obs",
                    "type": "DEVICE_OBSERVE_SYNC",
                    "name": "Verify post-upgrade observation",
                    "input": {"device_id": ap_device_id},
                },
                {
                    "key": "gate",
                    "type": "RELEASE_GATE_EVALUATE",
                    "name": "Evaluate Release Gate",
                    "input": {},
                },
            ],
        },
        actor="owner",
    )
    assert prev["revision_id"]

    # 5. Persist a COMPLETED + VALIDATED + HEALTHY Run linked to ChangeRequest
    run = Run(
        run_id="run-e2e-1",
        display_id="RUN-E2E-1",
        firmware_version="23.05.3",
        lab_id="lab-e2e",
        validation_profile="security",
        selected_tests=("net.vlan.isolation",),
        test_definition_versions={"net.vlan.isolation": "1.0"},
        resolved_config={},
        configuration_hash=hashlib.sha256(b"{}").hexdigest(),
        repository_commit="c" * 40,
        lifecycle=RunLifecycle.COMPLETED,
        outcome=BusinessOutcome.VALIDATED,
        environment_health=EnvironmentHealthStatus.HEALTHY,
        created_at=now,
        started_at=now,
        completed_at=now,
        project_id="proj-e2e",
    )
    SQLiteRunRepository(db).save(run)
    SQLiteAttemptRepository(db).save(Attempt(attempt_id="att-e2e-1", run_id=run.run_id, number=1, started_at=now, completed_at=now))
    with db.transaction(immediate=True) as conn:
        conn.execute("UPDATE runs SET change_request_id = ? WHERE run_id = ?", (change_id, run.run_id))

    chg_detail = client.get(f"/api/v1/changes/{change_id}").get_json()["data"]
    assert len(chg_detail["linked_runs"]) == 1

    # 6. Simulate observation with SECURITY drift -> assert DriftRecord + AuditEvent + BLOCKED DeployReadiness
    class FakeCmdRunner:
        def execute(self, device_id, command, **_kwargs):
            return SimpleNamespace(
                transport_succeeded=True,
                exit_code=0,
                stdout=json.dumps([{
                    "ifname": "wlan0",
                    "ifindex": 3,
                    "mtu": 1500,
                    "flags": ["UP", "BROADCAST"],
                    "stats64": {"rx": {"bytes": 1024, "packets": 10}, "tx": {"bytes": 2048, "packets": 20}},
                }]),
            )

    obs_svc = DeviceObservationService(db)
    obs = obs_svc.capture(
        ap_device,
        FakeCmdRunner(),
        actor="owner",
        expected_state={"encryption_policy": "wpa3-only"},
    )
    assert obs["drift_record"]["severity"] == "SECURITY"
    drift_id = obs["drift_record"]["drift_id"]

    blocked_ready = client.get(
        f"/api/v1/deploy-readiness?project_id=proj-e2e&lab_id=lab-e2e&topology_revision_id={topo_rev_id}"
    ).get_json()["data"]
    assert blocked_ready["status"] == "BLOCKED"
    assert blocked_ready["deploy_ready"] is False

    # 7. Resolve drift -> DeployReadiness becomes DEPLOY_READY -> SOC MTTD/MTTR + Evidence Search + Audit Chain
    resolved = client.post(
        f"/api/v1/drift/{drift_id}/resolve",
        json={"status": "RESOLVED", "note": "Re-applied wpa3-only policy"},
        headers={"Idempotency-Key": "e2e-drift-resolve-1"},
    )
    assert resolved.status_code == 200
    assert resolved.get_json()["data"]["status"] == "RESOLVED"

    ready_after = client.get(
        f"/api/v1/deploy-readiness?project_id=proj-e2e&lab_id=lab-e2e&topology_revision_id={topo_rev_id}"
    ).get_json()["data"]
    assert ready_after["status"] == "DEPLOY_READY"
    assert ready_after["deploy_ready"] is True

    overview = DashboardQueryService(db).operations_overview("proj-e2e", lab_id="lab-e2e")
    assert overview["soc_metrics"]["drift_by_severity"]["SECURITY"] == 1
    assert overview["soc_metrics"]["open_drift_count"] == 0
    assert overview["soc_metrics"]["mttr_seconds"] is not None
    assert overview["soc_metrics"]["regression_pass_rate_7d"] == 100.0

    fts_hits = client.get("/api/v1/search/evidence?project_id=proj-e2e&q=CoreRouter").get_json()["data"]["items"]
    assert any(hit["entity_type"] == "KNOWLEDGE_DOC" for hit in fts_hits)

    onboarding = client.get("/api/v1/knowledge/onboarding/proj-e2e").get_json()["data"]
    assert onboarding["completed_steps"] == 5
    assert SecurityPostureService(db).verify_audit_chain()["status"] in {"NO_CHECKPOINTS", "VERIFIED"}


def test_api_gns3_import_export_reimport_preserves_coordinates_and_links(tmp_path):
    """Phase A.1: Dry-run preview -> GNS3 import -> publish -> export -> re-import preserves node coordinates and links."""
    from io import BytesIO

    db_path = tmp_path / "e2e_gns3_roundtrip.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-rt", "org-rt", "RT Org", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            ("proj-rt", "org-rt", "proj-rt", "RT Project", "ACTIVE", now_iso, now_iso),
        )

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    # 1. Dry-run compatibility preview
    prev = client.post(
        "/api/v1/topologies/native/preview",
        data={"project_id": "proj-rt", "file": (BytesIO(GNS3_FIXTURE), "branch.gns3")},
        content_type="multipart/form-data",
    )
    assert prev.status_code == 200, prev.get_json()
    report = prev.get_json()["data"]["report"]
    assert report["format_id"] == "GNS3_PROJECT"
    assert report["counts"]["nodes"] == 2
    assert report["counts"]["links"] == 1

    # 2. Import -> publish canonical & presentation -> export .gns3
    imp1 = client.post(
        "/api/v1/topologies/import/native",
        data={"project_id": "proj-rt", "name": "RT Original", "file": (BytesIO(GNS3_FIXTURE), "branch.gns3")},
        content_type="multipart/form-data",
        headers={"Idempotency-Key": "rt-import-1"},
    )
    assert imp1.status_code == 201, imp1.get_json()
    d1 = imp1.get_json()["data"]
    p_id = d1["profile"]["profile_id"]
    r_id = d1["revision"]["revision_id"]
    s_id = d1["source"]["source_id"]
    pres_id = d1["presentation"]["presentation_id"]

    pub_r = client.post(f"/api/v1/topologies/{p_id}/publish", json={"revision_id": r_id}, headers={"Idempotency-Key": "rt-pub-r-1"})
    assert pub_r.status_code == 200
    pub_p = client.post(f"/api/v1/topologies/{p_id}/presentation-revisions/{pres_id}/publish", json={}, headers={"Idempotency-Key": "rt-pub-p-1"})
    assert pub_p.status_code == 200

    exp = client.get(f"/api/v1/topologies/{p_id}/native-artifacts/{s_id}/export?revision_id={r_id}&presentation_id={pres_id}")
    assert exp.status_code == 200
    exported_bytes = exp.data

    # 3. Re-import exported .gns3 bytes and assert exact coordinate + link preservation
    imp2 = client.post(
        "/api/v1/topologies/import/native",
        data={"project_id": "proj-rt", "name": "RT Reimported", "file": (BytesIO(exported_bytes), "branch-reimport.gns3")},
        content_type="multipart/form-data",
        headers={"Idempotency-Key": "rt-import-2"},
    )
    assert imp2.status_code == 201, imp2.get_json()
    d2 = imp2.get_json()["data"]
    nodes1 = {n["name"]: (n["x"], n["y"]) for n in d1["presentation"]["presentation"]["nodes"] if "name" in n} or {
        n["id"]: (n["x"], n["y"]) for n in d1["revision"]["definition"]["nodes"]
    }
    nodes2 = {n["name"]: (n["x"], n["y"]) for n in d2["presentation"]["presentation"]["nodes"] if "name" in n} or {
        n["id"]: (n["x"], n["y"]) for n in d2["revision"]["definition"]["nodes"]
    }
    assert nodes1 == nodes2
    links1 = {(l["source_node_id"], l["target_node_id"]) for l in d1["revision"]["definition"]["links"]}
    links2 = {(l["source_node_id"], l["target_node_id"]) for l in d2["revision"]["definition"]["links"]}
    assert links1 == links2
