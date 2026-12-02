from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone

from dashboard.app import create_app
from dashboard.query import DashboardQueryService
from lib.repositories import SQLiteDatabase
from lib.security import AuthManager
from lib.services.configuration_deployer import ConfigurationDeploymentService
from lib.services.configuration_profile_service import ConfigurationProfileService
from lib.services.configuration_schema_registry import ConfigurationSchemaRegistry
from lib.services.credential_vault import CredentialVaultService
from lib.services.device_inventory import DeviceInventoryService
from lib.services.pipeline_service import PipelineService


class MemorySecretStore:
    def __init__(self):
        self.values = {}

    def set(self, key, value):
        self.values[key] = value

    def get(self, key):
        return self.values.get(key)

    def delete(self, key):
        return self.values.pop(key, None) is not None


def _seed_project_lab(database: SQLiteDatabase, *, cred_verify: str = "VERIFIED", cred_status: str = "ACTIVE") -> None:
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
            (
                "cred-1", "proj-1", "dev-1", "Router SSH", "SSH_PASSWORD", "netadmin",
                "posix", "secret://cred-1", cred_status, cred_verify,
                now, "ok", None, now, now, "owner", "owner",
            ),
        )
        connection.execute(
            """INSERT INTO devices(
               device_id,project_id,lab_id,device_key,name,device_type,host,port,vendor,model,
               username,credential_id,capabilities_json,metadata_json,status,created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                "dev-1", "proj-1", "lab-1", "router1", "Edge Router", "ROUTER", "192.0.2.10", 22, "OpenWrt", "Test",
                "netadmin", "cred-1", "{}", "{}", "ACTIVE", now, now, "owner", "owner",
            ),
        )


def test_openwrt_access_point_is_supported_by_deployment_planner(tmp_path):
    database = SQLiteDatabase(tmp_path / "ap_deploy.db")
    database.initialize()
    _seed_project_lab(database)
    inventory = DeviceInventoryService(database)
    ap = inventory.create(
        {
            "project_id": "proj-1",
            "lab_id": "lab-1",
            "device_key": "ap_ap1",
            "name": "Lab AP-1",
            "device_type": "ACCESS_POINT",
            "host": "192.0.2.25",
            "port": 22,
            "vendor": "OpenWrt",
            "model": "OpenWrt AP",
        },
        actor="owner",
    )
    vault = CredentialVaultService(database, MemorySecretStore(), secret_provider="test-os-vault")
    ssh = vault.create(
        project_id="proj-1", device_id=ap["device_id"], label="AP SSH",
        credential_type="SSH_PASSWORD", username="root", secret="ssh-secret", actor="owner",
    )
    psk = vault.create(
        project_id="proj-1", device_id=ap["device_id"], label="AP PSK",
        credential_type="WIFI_PSK", username=None, secret="wifi-psk-value", actor="owner",
    )
    schemas = ConfigurationSchemaRegistry(database)
    schema = schemas.register(
        project_id="proj-1", schema_id="openwrt.wifi.v1", version=1, name="OpenWrt",
        definition={
            "type": "object",
            "required": ["radio_section", "interface_section", "ssid", "country", "channel", "encryption", "enabled"],
            "additionalProperties": False,
            "properties": {
                "radio_section": {"type": "string", "minLength": 1},
                "interface_section": {"type": "string", "minLength": 1},
                "ssid": {"type": "string", "minLength": 1, "maxLength": 32},
                "country": {"type": "string", "minLength": 2, "maxLength": 2},
                "channel": {"type": "integer", "minimum": 1, "maximum": 165},
                "encryption": {"type": "string"},
                "enabled": {"type": "boolean"},
            },
        },
        actor="owner",
    )
    profiles = ConfigurationProfileService(database, schemas)
    profile = profiles.create_profile(
        project_id="proj-1", schema_record_id=schema["schema_record_id"],
        scope_type="DEVICE", scope_id=ap["device_id"], name="AP WiFi", description="OpenWrt AP config", actor="owner", device_exists=True,
    )
    rev = profiles.create_revision(
        profile["profile_id"],
        values={
            "radio_section": "radio0", "interface_section": "@wifi-iface[0]",
            "ssid": "LabWiFi", "country": "US", "channel": 36, "encryption": "psk2", "enabled": True,
        },
        actor="owner",
    )
    rev = profiles.publish(profile["profile_id"], rev["revision_id"], actor="owner")
    deployer = ConfigurationDeploymentService(database, profiles, vault)

    plan = deployer.plan(
        profile["profile_id"], rev["revision_id"],
        device_id=ap["device_id"], ssh_credential_id=ssh["credential_id"],
        wifi_psk_credential_id=psk["credential_id"], actor="owner",
    )
    assert plan["adapter"] == "openwrt-uci-wifi-v1"
    assert plan["device_id"] == ap["device_id"]


def test_server_preflight_enforced_unconditionally_on_scoped_run_launch_and_config_deploy(tmp_path):
    db_path = tmp_path / "preflight_enforced.db"
    database = SQLiteDatabase(db_path)
    database.initialize()
    _seed_project_lab(database, cred_verify="FAILED", cred_status="ACTIVE")
    schemas = ConfigurationSchemaRegistry(database)
    schema = schemas.register(
        project_id="proj-1", schema_id="openwrt.wifi.v1", version=1, name="OpenWrt",
        definition={
            "type": "object",
            "required": ["ssid"],
            "additionalProperties": False,
            "properties": {"ssid": {"type": "string", "minLength": 1}},
        },
        actor="owner",
    )
    profiles = ConfigurationProfileService(database, schemas)
    profile = profiles.create_profile(
        project_id="proj-1", schema_record_id=schema["schema_record_id"],
        scope_type="DEVICE", scope_id="dev-1", name="Blocked Router Config", description="Blocked config", actor="owner", device_exists=True,
    )
    rev = profiles.create_revision(profile["profile_id"], values={"ssid": "LabWiFi"}, actor="owner")
    rev = profiles.publish(profile["profile_id"], rev["revision_id"], actor="owner")

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    # Client attempting strict_preflight=false cannot bypass scoped preflight BLOCK on failed credential
    res = client.post(
        "/api/v1/runs",
        json={"project_id": "proj-1", "lab_id": "lab-1", "strict_preflight": False},
        headers={"Idempotency-Key": "run-bypass-attempt-1"},
    )
    assert res.status_code == 409
    assert res.get_json()["error"]["code"] == "PREFLIGHT_BLOCKED"

    # Config deploy calls evaluate_config_impact unconditionally and blocks on FAILED credential
    res_deploy = client.post(
        f"/api/v1/configuration/profiles/{profile['profile_id']}/deploy",
        json={
            "revision_id": rev["revision_id"],
            "device_id": "dev-1",
            "ssh_credential_id": "cred-1",
            "wifi_psk_credential_id": "cred-1",
            "expected_sha256": rev["configuration_hash"],
            "confirmed": True,
        },
        headers={"Idempotency-Key": "deploy-blocked-1"},
    )
    assert res_deploy.status_code == 409
    assert res_deploy.get_json()["error"]["code"] == "PREFLIGHT_BLOCKED"


def test_run_launch_resolves_managed_device_crosswalk(tmp_path, monkeypatch):
    db_path = tmp_path / "run_device_crosswalk.db"
    database = SQLiteDatabase(db_path)
    database.initialize()
    _seed_project_lab(database, cred_verify="VERIFIED", cred_status="ACTIVE")

    captured_env = {}

    class FakeHandle:
        pid = 4242
        command = ["pytest", "-q"]

    class FakeManager:
        def __init__(self, _root):
            pass

        def start(self, *, tests=None, firmware_version="v1.0", env=None):
            captured_env.update(env or {})
            return FakeHandle()

    monkeypatch.setattr("dashboard.api_v1.RunProcessManager", FakeManager)
    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    res = client.post(
        "/api/v1/runs",
        json={"project_id": "proj-1", "lab_id": "lab-1", "device_id": "dev-1", "firmware_version": "v2.1"},
        headers={"Idempotency-Key": "run-crosswalk-1"},
    )
    assert res.status_code == 202
    payload = res.get_json()["data"]
    assert payload["device_id"] == "dev-1"
    assert payload["device_key"] == "router1"
    assert captured_env["NETREGRESS_MANAGED_DEVICE_ID"] == "dev-1"
    assert captured_env["NETREGRESS_DEVICE_ID"] == "router1"


def test_operations_overview_projects_live_provider_and_infrastructure_health(tmp_path):
    db_path = tmp_path / "overview_live.db"
    database = SQLiteDatabase(db_path)
    database.initialize()
    _seed_project_lab(database)
    now = datetime.now(timezone.utc).isoformat()
    with database.transaction(immediate=True) as connection:
        connection.execute(
            """INSERT INTO managed_credentials(
               credential_id,project_id,device_id,label,credential_type,username,
               secret_provider,secret_reference,status,verification_status,
               last_verified_at,verification_summary,rotated_at,created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                "cred-api", "proj-1", "dev-1", "GNS3 API", "API_TOKEN", "netadmin",
                "posix", "secret://cred-api", "ACTIVE", "VERIFIED",
                now, "ok", None, now, now, "owner", "owner",
            ),
        )
        connection.execute(
            """INSERT INTO gns3_lab_bindings(
               binding_id,project_id,lab_id,provider_id,provider_workspace_id,controller_device_id,endpoint_url,gns3_project_id,credential_id,status,created_at,updated_at,created_by,updated_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("bind-1", "proj-1", "lab-1", "gns3", "gns3-1", "dev-1", "http://127.0.0.1:3080", "gns3-1", "cred-api", "ACTIVE", now, now, "owner", "owner"),
        )
        connection.execute(
            """INSERT INTO provider_observation_snapshots(
               observation_id,project_id,lab_id,binding_id,provider_id,observed_at,payload_json,payload_sha256,observed_by,created_at
               ) VALUES(?,?,?,?,?,?,?,?,?,?)""",
            ("obs-1", "proj-1", "lab-1", "bind-1", "gns3", now, json.dumps({"connection_health": "HEALTHY"}), hashlib.sha256(b"1").hexdigest(), "owner", now),
        )
        connection.execute(
            """INSERT INTO opentofu_workspaces(
               workspace_id,project_id,lab_id,name,module_key,module_sha256,variables_json,status,created_at,updated_at,created_by
               ) VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,?)""",
            ("ws-1", "proj-1", "lab-1", "Lab Infra", "lab_base", hashlib.sha256(b"m").hexdigest(), "{}", now, now, "owner"),
        )
        connection.execute(
            """INSERT INTO infrastructure_reconciliations(
               reconciliation_id,workspace_id,project_id,lab_id,status,state_sha256,refresh_plan_sha256,resource_count,drift_count,orphan_count,missing_count,details_json,created_at,created_by
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("rec-1", "ws-1", "proj-1", "lab-1", "CLEAN", hashlib.sha256(b"s").hexdigest(), hashlib.sha256(b"p").hexdigest(), 1, 0, 0, 0, json.dumps({"resources": []}), now, "owner"),
        )

    overview = DashboardQueryService(database).operations_overview("proj-1", lab_id="lab-1")
    assert overview["network_health"]["provider_health"] == "HEALTHY"
    assert overview["network_health"]["infrastructure_resources"]["status"] == "CLEAN"
