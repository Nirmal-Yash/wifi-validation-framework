from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from types import SimpleNamespace

import pytest

from dashboard.app import create_app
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
from lib.services.change_orchestration import authorize_resource
from lib.services.configuration_profile_service import ConfigurationProfileService
from lib.services.configuration_schema_registry import ConfigurationSchemaRegistry
from lib.services.credential_vault import CredentialVaultService
from lib.services.feature_flags import FeatureFlagError, FeatureFlagService
from lib.services.identity import IdentityStore


def _seed_deploy_env(tmp_path, monkeypatch):
    from dashboard import api_v1 as api_module
    from lib.services import configuration_deployer as deploy_module

    db_path = tmp_path / "phase0.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    now = datetime.now(timezone.utc).isoformat()
    class FakeStore:
        def __init__(self):
            self.values = {}

        def get(self, key: str):
            return self.values.get(key)

        def set(self, key: str, value: str) -> None:
            self.values[key] = value

        def delete(self, key: str) -> bool:
            return self.values.pop(key, None) is not None

    store = FakeStore()
    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-p0", "org-p0", "Phase 0 Org", "ACTIVE", now, now),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            ("proj-p0", "org-p0", "proj-p0", "Phase 0 Project", "ACTIVE", now, now),
        )
        conn.execute(
            "INSERT INTO labs(lab_id,project_id,name,provider_id,status,topology_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
            ("lab-p0", "proj-p0", "Lab P0", "gns3", "ACTIVE", 1, now, now),
        )
        conn.execute(
            """INSERT INTO devices(
               device_id,project_id,lab_id,device_key,name,device_type,host,port,vendor,model,
               username,credential_id,capabilities_json,metadata_json,status,created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("dev-p0", "proj-p0", "lab-p0", "ap-1", "AP One", "ROUTER", "192.0.2.50", 22,
             "OpenWrt", "OpenWrt AP", "root", None, "{}", "{}", "ACTIVE", now, now, "owner", "owner"),
        )

    vault = CredentialVaultService(db, store, secret_provider="test-os-vault")
    ssh = vault.create(
        project_id="proj-p0", device_id="dev-p0", label="SSH Cred",
        credential_type="SSH_PASSWORD", username="root", secret="ssh-secret-value", actor="owner",
    )
    psk = vault.create(
        project_id="proj-p0", device_id="dev-p0", label="PSK Cred",
        credential_type="WIFI_PSK", username=None, secret="wifi-password-123", actor="owner",
    )

    schemas = ConfigurationSchemaRegistry(db)
    schema = schemas.register(
        project_id="proj-p0",
        schema_id="openwrt.wifi.v1",
        version=1,
        name="OpenWrt Wi-Fi",
        definition={
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "radio_section": {"type": "string", "minLength": 1},
                "interface_section": {"type": "string", "minLength": 1},
                "ssid": {"type": "string", "minLength": 1},
                "encryption": {"type": "string", "minLength": 1},
                "channel": {"type": "integer"},
                "country": {"type": "string", "minLength": 2},
                "enabled": {"type": "boolean"},
            },
            "required": ["radio_section", "interface_section", "ssid", "country", "channel", "encryption", "enabled"],
        },
        actor="owner",
    )
    profiles = ConfigurationProfileService(db, schemas)
    profile = profiles.create_profile(
        project_id="proj-p0",
        schema_record_id=schema["schema_record_id"],
        scope_type="DEVICE",
        scope_id="dev-p0",
        name="AP Radio Policy",
        description="Test AP config",
        actor="owner",
        device_exists=True,
    )
    rev = profiles.create_revision(
        profile["profile_id"],
        values={
            "radio_section": "radio0",
            "interface_section": "@wifi-iface[0]",
            "ssid": "NetRegressP0",
            "encryption": "psk2",
            "channel": 36,
            "country": "US",
            "enabled": True,
        },
        actor="owner",
    )
    rev = profiles.publish(profile["profile_id"], rev["revision_id"], actor="owner")

    class FakeAdapter:
        descriptor = SimpleNamespace(family=SimpleNamespace(value="test-os-vault"))

        def create_secret_store(self):
            return store

    class FakeRunner:
        def __init__(self, spec):
            self.spec = spec
            self.values = {
                "wireless.radio0.country": "US",
                "wireless.radio0.channel": "36",
                "wireless.@wifi-iface[0].ssid": "NetRegressP0",
                "wireless.@wifi-iface[0].encryption": "psk2",
                "wireless.@wifi-iface[0].disabled": "0",
            }

        def execute_script(self, script: str, *, timeout: float):
            import shlex
            for line in script.splitlines():
                try:
                    tokens = shlex.split(line)
                except ValueError:
                    continue
                if len(tokens) == 4 and tokens[:3] == ["uci", "-q", "get"]:
                    return SimpleNamespace(
                        transport_succeeded=True,
                        exit_code=0,
                        stdout=self.values.get(tokens[3], ""),
                        stderr="",
                    )
            return SimpleNamespace(transport_succeeded=True, exit_code=0, stdout="", stderr="")

        def close(self):
            pass

    monkeypatch.setattr(api_module, "platform_adapter_for", lambda: FakeAdapter())
    monkeypatch.setattr(deploy_module, "_ParamikoScriptRunner", FakeRunner)
    return db, profile, rev, ssh["credential_id"], psk["credential_id"]


def test_authorize_resource_default_deny():
    called = []

    def fake_require(perm, *, project_id=None, global_scope=False):
        called.append((perm, project_id, global_scope))
        return None

    with pytest.raises(PermissionError, match="project scope"):
        authorize_resource(fake_require, "configurations.deploy", project_id=None)

    with pytest.raises(PermissionError, match="different Project"):
        authorize_resource(
            fake_require,
            "configurations.deploy",
            project_id="proj-a",
            resource_project_id="proj-b",
        )

    assert authorize_resource(
        fake_require,
        "configurations.deploy",
        project_id="proj-a",
        resource_project_id="proj-a",
    ) is None
    assert called == [("configurations.deploy", "proj-a", False)]


def test_feature_flags_env_override_and_api_endpoint(tmp_path):
    db_path = tmp_path / "flags.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()

    flags = FeatureFlagService(db)
    assert flags.is_enabled("regression_gate_enforce") is False
    with pytest.raises(FeatureFlagError):
        flags.is_enabled("nonexistent_flag")

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()
    resp = client.get("/api/v1/feature-flags")
    assert resp.status_code == 200
    keys = {item["flag_key"] for item in resp.get_json()["data"]["items"]}
    assert {"regression_gate_enforce", "firmware_compat_strict", "drift_auto_alert", "physical_workspace_toggle"} <= keys


def test_regression_gate_blocks_without_covering_run_and_audits_on_pass(tmp_path, monkeypatch):
    monkeypatch.setenv("NETREGRESS_FEATURE_REGRESSION_GATE", "1")
    db, profile, rev, ssh_cred_id, psk_cred_id = _seed_deploy_env(tmp_path, monkeypatch)

    app = create_app(db.path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    deploy_payload = {
        "revision_id": rev["revision_id"],
        "device_id": "dev-p0",
        "ssh_credential_id": ssh_cred_id,
        "wifi_psk_credential_id": psk_cred_id,
        "expected_sha256": rev["configuration_hash"],
        "confirmed": True,
    }
    blocked = client.post(
        f"/api/v1/configuration/profiles/{profile['profile_id']}/deploy",
        json=deploy_payload,
        headers={"Idempotency-Key": "p0-deploy-blocked-1", "X-Request-Id": "trc_phase0_block"},
    )
    assert blocked.status_code == 409
    assert blocked.get_json()["error"]["code"] == "REGRESSION_REQUIRED"
    assert blocked.get_json()["error"]["details"]["target"]["device_id"] == "dev-p0"

    # Persist a COMPLETED + VALIDATED Run covering (proj-p0, lab-p0)
    now = datetime.now(timezone.utc)
    run = Run(
        run_id="run-p0-cover-1",
        display_id="RUN-P0-COVER-1",
        firmware_version="v1.0",
        lab_id="lab-p0",
        validation_profile="regression",
        selected_tests=("wifi.ping.success",),
        test_definition_versions={"wifi.ping.success": "1.0"},
        resolved_config={},
        configuration_hash=hashlib.sha256(b"{}").hexdigest(),
        repository_commit="a" * 40,
        lifecycle=RunLifecycle.COMPLETED,
        outcome=BusinessOutcome.VALIDATED,
        environment_health=EnvironmentHealthStatus.HEALTHY,
        created_at=now,
        started_at=now,
        completed_at=now,
        project_id="proj-p0",
    )
    attempt = Attempt(attempt_id="att-p0-1", run_id=run.run_id, number=1, started_at=now, completed_at=now)
    SQLiteRunRepository(db).save(run)
    SQLiteAttemptRepository(db).save(attempt)

    allowed = client.post(
        f"/api/v1/configuration/profiles/{profile['profile_id']}/deploy",
        json=deploy_payload,
        headers={"Idempotency-Key": "p0-deploy-allowed-1", "X-Request-Id": "trc_phase0_allow"},
    )
    assert allowed.status_code == 200, allowed.get_json()
    assert allowed.get_json()["data"]["status"] in {"VERIFIED", "DEPLOYED", "COMPLETED", "SUCCEEDED"} or "deployment_id" in allowed.get_json()["data"]

    events = IdentityStore(db).list_audit(limit=20)
    deployed_audit = [e for e in events if e["action"] == "CONFIG_DEPLOYED"]
    assert deployed_audit, "expected CONFIG_DEPLOYED audit event"
    assert deployed_audit[0]["details"]["trace_id"] == "trc_phase0_allow"
