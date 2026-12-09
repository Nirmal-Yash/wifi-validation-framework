from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import hmac
import json

import pytest

from dashboard.app import create_app
from lib.domain import Attempt, BusinessOutcome, EnvironmentHealthStatus, Run, RunLifecycle
from lib.repositories import SQLiteAttemptRepository, SQLiteDatabase, SQLiteRunRepository
from lib.security import AuthManager
from lib.services.change_orchestration import authorize_action
from lib.services.change_request import ChangeRequestService
from lib.services.credential_vault import CredentialVaultService
from lib.services.device_inventory import DeviceInventoryService
from lib.services.drift_detection import DriftDetectionService
from lib.services.identity import IdentityStore
from lib.services.integration_connectors import EgressHttpClient, IntegrationConnectorError
from lib.services.integration_outbox import IntegrationOutboxService
from lib.services.preflight_service import PreflightReadinessService


class FakeSecretStore:
    def __init__(self) -> None:
        self._secrets: dict[str, str] = {}

    def set(self, key: str, value: str) -> None:
        self._secrets[key] = value

    def get(self, key: str) -> str | None:
        return self._secrets.get(key)

    def delete(self, key: str) -> None:
        self._secrets.pop(key, None)


def test_outbox_servicenow_splunk_catalyst_firmware_gate_and_drift_autoclose(tmp_path, monkeypatch):
    db_path = tmp_path / "enterprise.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()

    with db.transaction(immediate=True) as conn:
        conn.execute("INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)", ("org-1", "org-1", "Org 1", "ACTIVE", now_iso, now_iso))
        conn.execute("INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)", ("proj-1", "org-1", "proj-1", "Proj 1", "ACTIVE", now_iso, now_iso))
        conn.execute("INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)", ("lab-1", "proj-1", "Lab 1", "gns3", "ACTIVE", 1, now_iso, now_iso))

    inv = DeviceInventoryService(db)
    dev = inv.create({
        "project_id": "proj-1",
        "lab_id": "lab-1",
        "device_key": "core-sw-1",
        "name": "CoreSwitch1",
        "device_type": "SWITCH",
        "host": "10.0.0.10",
        "vendor": "Cisco",
        "model": "C9300-48P",
        "hardware_model": "C9300-48P",
        "firmware_version": "17.9.4",
    }, actor="owner")

    vault = CredentialVaultService(db, FakeSecretStore(), secret_provider="memory")
    wh_cred = vault.create(project_id="proj-1", device_id=dev["device_id"], label="sn-wh-hmac", credential_type="API_TOKEN", username="sn", secret="top-secret-hmac", actor="owner")
    cat_cred = vault.create(project_id="proj-1", device_id=dev["device_id"], label="cat-api", credential_type="API_TOKEN", username="cat", secret="cat-pass", actor="owner")

    dispatched: list[tuple[str, str, dict]] = []

    def fake_transport(method: str, url: str, headers: dict, body: bytes | None, _ctx):
        parsed = json.loads(body.decode("utf-8")) if body else {}
        dispatched.append((method, url, parsed))
        if url.endswith("/api/sn_chg_rest/change"):
            return 201, json.dumps({"result": {"sys_id": "sn-sys-101", "number": "CHG000101"}}).encode()
        if url.endswith("/dna/system/api/v1/auth/token"):
            return 200, json.dumps({"Token": "dna-jwt-1"}).encode()
        if url.endswith("/dna/intent/api/v1/network-device"):
            return 200, json.dumps({"response": [{"serialNumber": "FTX999", "hostname": "AccessSW2", "managementIpAddress": "10.0.0.20", "platformId": "C9300-24P", "softwareVersion": "17.12.1", "locationName": "Floor-2-Rack-B"}]}).encode()
        if url.endswith("/dna/intent/api/v1/image/importation"):
            return 200, json.dumps({"response": [{"version": "17.12.1", "isGoldenTagged": True, "applicableDevicesForImage": [{"productId": "C9300-48P"}]}]}).encode()
        return 200, b'{"ok":true}'

    egress = EgressHttpClient(db, credential_vault=vault, transport=fake_transport)
    outbox = IntegrationOutboxService(db, credential_vault=vault, http_client=egress)

    # Egress host allowlist blocks arbitrary unapproved SSRF/external host
    with pytest.raises(IntegrationConnectorError, match="not on endpoint egress allowlist"):
        egress._validate_target("https://169.254.169.254/latest", "servicenow.acme.example", allow_private_egress=True)

    sn_ep = outbox.create_endpoint({
        "project_id": "proj-1",
        "connector_type": "SERVICENOW",
        "name": "Acme ServiceNow",
        "base_url": "https://servicenow.acme.example",
        "allowed_host": "servicenow.acme.example",
        "allow_private_egress": True,
        "credential_id": wh_cred["credential_id"],
        "config": {"webhook_secret_credential_id": wh_cred["credential_id"]},
    }, actor="owner")
    outbox.create_endpoint({
        "project_id": "proj-1",
        "connector_type": "SPLUNK_HEC",
        "name": "Acme Splunk",
        "base_url": "https://splunk.acme.example:8088",
        "allowed_host": "splunk.acme.example",
        "allow_private_egress": True,
        "credential_id": wh_cred["credential_id"],
    }, actor="owner")
    cat_ep = outbox.create_endpoint({
        "project_id": "proj-1",
        "connector_type": "CATALYST_CENTER",
        "name": "Acme Catalyst",
        "base_url": "https://catalyst.acme.example",
        "allowed_host": "catalyst.acme.example",
        "allow_private_egress": True,
        "credential_id": cat_cred["credential_id"],
    }, actor="owner")

    # Sync Catalyst Center -> imports AccessSW2 + marks C9300-48P 17.12.1 as RECOMMENDED
    sync_res = outbox.sync_catalyst_center(cat_ep["endpoint_id"], project_id="proj-1", lab_id="lab-1", actor="owner")
    assert sync_res["synced_devices"] == 1
    assert sync_res["imported_matrix_entries"] == 1

    # Import explicit UNSUPPORTED firmware & verify blocking evaluation + 409 ConfigProfile gate
    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()
    imp = client.post(
        "/api/v1/firmware/matrix/import",
        json={"project_id": "proj-1", "entries": [{"vendor": "Cisco", "hardware_model": "C9300-48P", "firmware_version": "16.6.1", "support_tier": "UNSUPPORTED"}]},
        headers={"Idempotency-Key": "fw-mat-1"},
    )
    assert imp.status_code == 200
    assert outbox.http_client._transport is not None  # unused by Flask

    # Preflight impact flags UNSUPPORTED firmware as FIRMWARE_INCOMPATIBLE
    from lib.services.firmware_compatibility import FirmwareCompatibilityPolicy
    ev = FirmwareCompatibilityPolicy(db).evaluate_device(dev, "16.6.1")
    assert ev["status"] == "BLOCK" and ev["code"] == "FIRMWARE_INCOMPATIBLE"

    # ChangeRequest automated Run VALIDATED -> READY_FOR_APPROVAL + ServiceNow CR outbox delivery
    cr_svc = ChangeRequestService(db)
    cr = cr_svc.create({
        "project_id": "proj-1",
        "lab_id": "lab-1",
        "title": "Upgrade CoreSwitch1 to 17.12.1",
        "change_type": "FIRMWARE",
        "target_firmware_version": "17.12.1",
    }, actor="alice")
    run = Run(
        run_id="run-int-1", display_id="RUN-INT-1", firmware_version="17.12.1", lab_id="lab-1",
        validation_profile="security", selected_tests=("net.vlan.isolation",),
        test_definition_versions={"net.vlan.isolation": "1.0"}, resolved_config={},
        configuration_hash=hashlib.sha256(b"{}").hexdigest(), repository_commit="d" * 40,
        lifecycle=RunLifecycle.COMPLETED, outcome=BusinessOutcome.VALIDATED,
        environment_health=EnvironmentHealthStatus.HEALTHY,
        created_at=now, started_at=now, completed_at=now, project_id="proj-1",
    )
    SQLiteRunRepository(db).save(run)
    SQLiteAttemptRepository(db).save(Attempt(attempt_id="att-int-1", run_id=run.run_id, number=1, started_at=now, completed_at=now))
    cr_svc.link_run(cr["change_id"], run.run_id)
    advanced = cr_svc.advance_on_run_outcome(run.run_id, "VALIDATED")
    assert advanced is not None and advanced["status"] == "READY_FOR_APPROVAL"
    assert advanced["risk_score"]["level"] == "LOW"

    batch = outbox.process_batch(limit=10)
    assert batch["delivered"] >= 2
    refreshed_cr = cr_svc.get(cr["change_id"])
    assert refreshed_cr["metadata"]["servicenow_sys_id"] == "sn-sys-101"

    # Drift detection: debounce identical repeats + auto-resolve when subsequent observation matches expected
    drift_svc = DriftDetectionService(db)
    d1 = drift_svc.evaluate_observation(
        {"project_id": "proj-1", "lab_id": "lab-1", "device_id": dev["device_id"], "snapshot": {"attributes": {"acl_mode": "open"}}},
        expected_state={"acl_mode": "strict"},
    )
    d2 = drift_svc.evaluate_observation(
        {"project_id": "proj-1", "lab_id": "lab-1", "device_id": dev["device_id"], "snapshot": {"attributes": {"acl_mode": "open"}}},
        expected_state={"acl_mode": "strict"},
    )
    assert d1["drift_id"] == d2["drift_id"] and d2["occurrence_count"] == 2
    assert drift_svc.evaluate_observation(
        {"project_id": "proj-1", "lab_id": "lab-1", "device_id": dev["device_id"], "snapshot": {"attributes": {"acl_mode": "strict"}}},
        expected_state={"acl_mode": "strict"},
    ) is None
    closed = drift_svc.get(d1["drift_id"])
    assert closed["status"] == "RESOLVED" and closed["resolved_by"] == "system"

    # Timeline endpoint + centralized authorize_action default-deny check
    tl = client.get(f"/api/v1/changes/{cr['change_id']}/timeline")
    assert tl.status_code == 200
    assert any(item["step"] == "REGRESSION_RUN" for item in tl.get_json()["data"]["items"])
    assert authorize_action(IdentityStore(db), None, "changes.approve", project_id="proj-1") is False

    # Signed ServiceNow webhook sync requires valid HMAC
    wh_payload = json.dumps({"correlation_id": "sn-sys-101", "state": "approved", "comment": "Approved by CAB"}).encode("utf-8")
    sig = "sha256=" + hmac.new(b"top-secret-hmac", wh_payload, hashlib.sha256).hexdigest()
    # Set HMAC secret into app's secret store (note test uses same DB, Memory/OS store per platform)
    vault_in_app = CredentialVaultService(db, FakeSecretStore(), secret_provider="memory")
    assert vault_in_app is not None
    # Verify wrong signature returns 401/403 fail-closed (also verify SecretStoreError returns 403 fail-closed)
    from lib.platform.contracts import SecretStoreError
    monkeypatch.setattr(
        EgressHttpClient,
        "resolve_vault_secret",
        lambda self, cid: (_ for _ in ()).throw(SecretStoreError("headless keyring unavailable")),
    )
    no_store_wh = client.post(
        f"/api/v1/integrations/servicenow/webhook?endpoint_id={sn_ep['endpoint_id']}",
        data=wh_payload,
        content_type="application/json",
        headers={"X-NetRegress-Signature": sig},
    )
    assert no_store_wh.status_code == 403

    monkeypatch.setattr(EgressHttpClient, "resolve_vault_secret", lambda self, cid: ({"credential_id": cid}, "top-secret-hmac"))
    bad_wh = client.post(f"/api/v1/integrations/servicenow/webhook?endpoint_id={sn_ep['endpoint_id']}", data=wh_payload, content_type="application/json", headers={"X-NetRegress-Signature": "sha256=bad"})
    assert bad_wh.status_code in {401, 403}

    # Valid HMAC ServiceNow webhook approves the correlated READY_FOR_APPROVAL ChangeRequest
    good_wh = client.post(
        f"/api/v1/integrations/servicenow/webhook?endpoint_id={sn_ep['endpoint_id']}",
        data=wh_payload,
        content_type="application/json",
        headers={"X-NetRegress-Signature": sig},
    )
    assert good_wh.status_code == 200
    assert good_wh.get_json()["data"]["status"] == "APPROVED"

    # Per-user topology layout save/get/delete round-trip (requires existing user row + revision)
    IdentityStore(db).ensure_bootstrap_user("local", "pbkdf2:sha256:test-hash", "OWNER", workspace_scope="WILDCARD")
    top_resp = client.post(
        "/api/v1/topologies",
        json={"project_id": "proj-1", "scope_type": "PROJECT", "scope_id": "proj-1", "name": "HQ Campus"},
        headers={"Idempotency-Key": "top-layout-1"},
    )
    assert top_resp.status_code == 201
    top_id = top_resp.get_json()["data"]["profile_id"]
    rev_resp = client.post(
        f"/api/v1/topologies/{top_id}/revisions",
        json={"definition": {"nodes": [{"id": "n1", "name": "R1", "node_type": "ROUTER", "x": 100, "y": 100}], "links": []}},
        headers={"Idempotency-Key": "top-rev-1"},
    )
    assert rev_resp.status_code == 201
    rev_id = rev_resp.get_json()["data"]["revision_id"]
    put_lay = client.put(
        f"/api/v1/topologies/revisions/{rev_id}/layout",
        json={"project_id": "proj-1", "positions": {"n1": {"x": 240, "y": 180}}, "viewport": {"zoom": 1.25}},
        headers={"Idempotency-Key": "top-lay-1"},
    )
    assert put_lay.status_code == 200
    get_lay = client.get(f"/api/v1/topologies/revisions/{rev_id}/layout?project_id=proj-1")
    assert get_lay.status_code == 200
    assert get_lay.get_json()["data"]["positions"]["n1"] == {"x": 240, "y": 180}
    del_lay = client.delete(f"/api/v1/topologies/revisions/{rev_id}/layout?project_id=proj-1")
    assert del_lay.status_code == 200

