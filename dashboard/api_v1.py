from __future__ import annotations
import base64
import hashlib
import io
import hmac
import json
import os
import time
from pathlib import Path
from datetime import datetime, timezone
from werkzeug.security import check_password_hash
from typing import Any,Callable
from functools import wraps
from flask import Blueprint,jsonify,request,session,send_file,current_app
from werkzeug.exceptions import RequestEntityTooLarge
from lib.platform import platform_adapter_for
from lib.services.configuration_schema_registry import (
    ConfigurationSchemaError, ConfigurationSchemaNotFound, ConfigurationSchemaRegistry,
)
from lib.services.device_inventory import DeviceInventoryService, DeviceInventoryError, DeviceInventoryNotFound
from lib.services.device_observation import (
    DeviceObservationError, DeviceObservationNotFound, DeviceObservationService,
)
from lib.services.provider_observation import (
    ProviderObservationError, ProviderObservationNotFound, ProviderObservationService,
)
from lib.services.topology_studio import TopologyStudioService, TopologyStudioError, TopologyStudioNotFound
from lib.services.topology_presentation import (
    TopologyPresentationConflict, TopologyPresentationError,
    TopologyPresentationNotFound, TopologyPresentationService,
)
from lib.services.packet_tracer_interop import (
    PacketTracerInteropConflict, PacketTracerInteropError,
    PacketTracerInteropNotFound, PacketTracerInteropService,
)
from lib.services.native_topology_interop import (
    NativeTopologyInteropConflict, NativeTopologyInteropError,
    NativeTopologyInteropNotFound, NativeTopologyInteropService,
)
from lib.services.native_topology_reconciliation import (
    NativeTopologyReconciliationConflict, NativeTopologyReconciliationError,
    NativeTopologyReconciliationNotFound, NativeTopologyReconciliationService,
)
from lib.services.native_topology_conversion import (
    NativeTopologyConversionError, NativeTopologyConversionService,
)
from lib.services.native_configuration_snapshots import (
    NativeConfigurationSnapshotConflict, NativeConfigurationSnapshotError,
    NativeConfigurationSnapshotNotFound, NativeConfigurationSnapshotService,
)
from lib.services.network_intent import (
    NetworkIntentConflict, NetworkIntentError, NetworkIntentNotFound, NetworkIntentService,
)
from lib.services.network_intent_compiler import (
    NetworkIntentCompilationError, NetworkIntentCompilerService,
)
from lib.services.ansible_automation import (
    AnsibleAutomationConflict, AnsibleAutomationError,
    AnsibleAutomationNotFound, AnsibleAutomationService,
)
from lib.services.infrastructure_automation import InfrastructureAutomationService
from lib.services.topology_apply import (
    TopologyApplyConflict, TopologyApplyError, TopologyApplyNotFound, TopologyApplyService,
)
from lib.services.wifi_lab_provisioning import (
    WiFiLabProvisioningConflict, WiFiLabProvisioningError,
    WiFiLabProvisioningNotFound, WiFiLabProvisioningService,
)
from lib.services.lab_lifecycle import (
    LabLifecycleError, LabLifecycleEvidenceError, LabLifecycleNotFound,
    LabLifecycleService, LabLifecycleTransitionError,
)
from lib.services.pipeline_service import PipelineService
from lib.services.performance_policy_service import (
    PerformancePolicyEngine, PerformancePolicyError, PerformancePolicyNotFound, PerformancePolicyService,
)
from lib.domain.models import Metric, Sample
from lib.services.configuration_profile_service import (
    ConfigurationProfileError, ConfigurationProfileNotFound, ConfigurationProfileService,
)
from lib.services.configuration_deployer import (
    ConfigurationDeploymentConflict, ConfigurationDeploymentError,
    ConfigurationDeploymentNotFound, ConfigurationDeploymentService,
)
from lib.services.preflight_service import (
    PreflightConflictError, PreflightError, PreflightNotFoundError, PreflightReadinessService,
)
from lib.services.change_orchestration import (
    ChangeOrchestrationError, ChangeOrchestrationService, authorize_resource,
)
from lib.services.change_request import ChangeRequestService
from lib.services.deploy_readiness import DeployReadinessService
from lib.services.drift_detection import DriftDetectionService
from lib.services.evidence_search import EvidenceSearchService
from lib.services.feature_flags import FeatureFlagError, FeatureFlagService
from lib.services.firmware_compatibility import FirmwareCompatibilityPolicy
from lib.services.integration_outbox import IntegrationOutboxService
from lib.services.oidc_identity import OidcIdentityService
from lib.services.project_knowledge import ProjectKnowledgeService
from lib.services.topology_device_sync import TopologyDeviceSyncService
from lib.services.user_layout import UserTopologyLayoutService
from lib.services.credential_vault import (
    CredentialVaultError, CredentialVaultNotFound, CredentialVaultPolicyError,
    CredentialVaultService,
)
from lib.repositories import (
    SQLiteDatabase, SQLiteOrganizationRepository, SQLiteProjectRepository,
    SQLiteLabRepository, SQLiteProjectMembershipRepository, RepositoryConflictError,
)
from lib.services import RunProcessManager, ProcessNotManagedError, ProcessOwnershipError, ProcessTerminationError, RunProcessError, WaiverService, FirmwareOperationService, IdempotencyStore, CsrfService, LoginRateLimiter, RequestSecurityError, SecurityPostureService, resolve_confined_path, RunnerDoctor
from lib.adapters import DeviceProfile, OpenWrtDeviceAdapter, SSHFirmwareAdapter, VirtualLinuxDeviceAdapter
from lib.adapters.firmware import FirmwareImage, FirmwareAuthorization, GPGSignatureVerifier
from lib.connector import load_devices, ConnectionPool
from lib.services.command_security import CommandSecurityPolicy, SecureCommandRunner
from lib.services.command_runner import NetmikoRunner, ParamikoExecRunner, SSHConnectionSpec
from lib.security import AuthManager,AuthConfigurationError,AuthenticatedUser,Role
from lib.domain import DomainValidationError, RunLifecycle, WaiverScope
from lib.domain.resources import (
    Organization, Project, Lab, ProjectMembership, ResourceStatus,
    ResourceValidationError, new_resource_id,
)
from lib.services.identity import (
    IdentityStore, IdentityConflictError, IdentityNotFoundError, IdentityPolicyError,
)
from .query import DashboardQueryError,DashboardQueryService
from .routes import (
    ApiContext,
    register_change_routes,
    register_infrastructure_routes,
    register_knowledge_routes,
    register_pipeline_routes,
    register_security_routes,
)

def create_api_blueprint(query:DashboardQueryService,auth_manager:AuthManager|None=None)->Blueprint:
    api=Blueprint("api_v1",__name__,url_prefix="/api/v1"); auth=auth_manager or AuthManager.from_env()
    idempotency_store=IdempotencyStore(query.database)
    login_limiter=LoginRateLimiter(database=query.database)
    identity=IdentityStore(query.database)
    platform_adapter=platform_adapter_for()
    credential_vault=CredentialVaultService(
        query.database,platform_adapter.create_secret_store(),
        secret_provider=platform_adapter.descriptor.family.value,
    )
    security_posture=SecurityPostureService(
        query.database,
        secret_provider=platform_adapter.descriptor.family.value,
    )
    configuration_schemas=ConfigurationSchemaRegistry(query.database)
    configuration_profiles=ConfigurationProfileService(query.database,configuration_schemas)
    configuration_deployer=ConfigurationDeploymentService(query.database,configuration_profiles,credential_vault)
    performance_policies=PerformancePolicyService(query.database)
    device_inventory=DeviceInventoryService(query.database)
    topology_studio=TopologyStudioService(query.database)
    topology_presentation=TopologyPresentationService(query.database)
    packet_tracer_interop=PacketTracerInteropService(query.database)
    native_topology_interop=NativeTopologyInteropService(query.database,topology_studio=topology_studio,topology_presentation=topology_presentation)
    native_topology_conversion=NativeTopologyConversionService(native_topology_interop.codecs)
    network_intent=NetworkIntentService(query.database,topology_studio)
    native_configuration_snapshots=NativeConfigurationSnapshotService(
        query.database, topology_studio=topology_studio,
        device_inventory=device_inventory, network_intent=network_intent,
    )
    native_topology_reconciliation=NativeTopologyReconciliationService(
        query.database, topology_studio=topology_studio,
        topology_presentation=topology_presentation, native_interop=native_topology_interop,
    )
    network_intent_compiler=NetworkIntentCompilerService(query.database,network_intent,device_inventory)
    topology_apply=TopologyApplyService(query.database,credential_vault,topology_studio)
    provider_observations=ProviderObservationService(query.database,topology_apply)
    device_observations=DeviceObservationService(query.database)
    ansible_automation=AnsibleAutomationService(
        query.database,network_intent,network_intent_compiler,device_inventory,credential_vault,
        resource_lock_manager=topology_apply.resource_lock_manager,
    )
    infrastructure_automation=InfrastructureAutomationService(
        query.database, resource_lock_manager=topology_apply.resource_lock_manager,
    )
    wifi_lab_provisioner=WiFiLabProvisioningService(
        query.database,credential_vault,resource_lock_manager=topology_apply.resource_lock_manager,
        provider_registry=topology_apply.provider_registry,
        provider_session_service=topology_apply.provider_session_service,
    )
    lab_lifecycle=LabLifecycleService(
        query.database,identity_service=identity,credential_vault=credential_vault,
        wifi_provisioner=wifi_lab_provisioner,
    )
    pipeline_service=PipelineService(query.database)
    preflight=PreflightReadinessService(query.database)
    feature_flags=FeatureFlagService(query.database)
    change_requests=ChangeRequestService(query.database,identity=identity)
    topology_device_sync=TopologyDeviceSyncService(query.database,topology_studio=topology_studio,device_inventory=device_inventory)
    drift_detection=DriftDetectionService(query.database)
    deploy_readiness=DeployReadinessService(query.database)
    project_knowledge=ProjectKnowledgeService(query.database)
    evidence_search=EvidenceSearchService(query.database)
    oidc_identity=OidcIdentityService(query.database,credential_vault=credential_vault)
    integration_outbox=IntegrationOutboxService(query.database,credential_vault=credential_vault)
    firmware_compatibility=FirmwareCompatibilityPolicy(query.database)
    user_layouts=UserTopologyLayoutService(query.database)
    change_orchestration=ChangeOrchestrationService(
        database=query.database,
        identity=identity,
        preflight=preflight,
        configuration_profiles=configuration_profiles,
        configuration_deployer=configuration_deployer,
        pipeline_service=pipeline_service,
        run_manager_factory=RunProcessManager,
        root_path=Path(__file__).resolve().parents[1],
    )
    organization_repository=SQLiteOrganizationRepository(query.database)
    project_repository=SQLiteProjectRepository(query.database)
    lab_repository=SQLiteLabRepository(query.database)
    membership_repository=SQLiteProjectMembershipRepository(query.database)

    # Older source-checkout launchers supplied local JSON/hash credentials.
    # Import them once into the persistent identity store, then disable the
    # compatibility authenticator so database accounts and RBAC are canonical.
    if auth.configured_users:
        identity.import_legacy_auth_users(
            auth.configured_users, actor="legacy-auth-config-migration",
        )
        auth.clear_configured_users()

    def identity_profile(username, *, wildcard=False):
        user=identity.get_user(username)
        if user is None:
            return None
        with query.database.connection() as connection:
            role=connection.execute(
                """SELECT r.role_id,r.name FROM role_assignments a
                   JOIN roles r ON r.role_id=a.role_id
                   WHERE a.username=? AND a.scope_type='GLOBAL' AND a.scope_id='*'""",
                (username,),
            ).fetchone()
        permissions=list(identity.permission_codes(username))
        wildcard=wildcard or user.get("workspace_scope","MEMBERSHIP")=="WILDCARD"
        user_projects=["*"] if wildcard else list(identity.project_ids_for_user(username))
        project_permissions={} if wildcard else {
            pid:list(identity.permission_codes(username,pid))
            for pid in user_projects
        }
        return {
            "username":user["username"],
            "display_name":user["display_name"],
            "email":user["email"],
            "status":user["status"],
            "workspace_scope":user.get("workspace_scope","MEMBERSHIP"),
            "role":role["name"] if role else "VIEWER",
            "global_role_id":role["role_id"] if role else None,
            "permissions":permissions,
            "projects":user_projects,
            "project_permissions":project_permissions,
        }

    def establish_user_session(username:str,*,wildcard:bool|None=None):
        user_row=identity.get_user(username)
        if user_row is None or user_row["status"]!="ACTIVE":
            return None
        resolved_wildcard=wildcard if wildcard is not None else (user_row.get("workspace_scope","MEMBERSHIP")=="WILDCARD")
        session.clear()
        session_id=identity.create_session(username)
        profile=identity_profile(username,wildcard=resolved_wildcard)
        if profile is None:
            return None
        session["netregress_user"]={**profile,"session_id":session_id}
        session["netregress_last_activity"]=time.time()
        session.permanent=True
        return {**session["netregress_user"],"csrf_token":CsrfService.token(session)}

    def _resolve_device_crosswalk(target_device_id:str,*,project_id:str|None=None,lab_id:str|None=None):
        """Resolve a managed Device ID (`dev_...`) or Runner YAML key against inventory and `configs/devices.yaml`."""
        ref=str(target_device_id or "").strip()
        if not ref:
            return None,None,None
        yaml_devices=load_devices()
        managed=device_inventory.get(ref)
        if managed is not None:
            if project_id and managed.get("project_id")!=project_id:
                return managed,None,"Device does not belong to the selected Project"
            if lab_id and managed.get("lab_id") and managed.get("lab_id")!=lab_id:
                return managed,None,"Device does not belong to the selected Lab"
            if managed.get("status")!="ACTIVE":
                return managed,None,"Selected Device must be ACTIVE"
            device_key=str(managed.get("device_key") or "").strip()
            yaml_profile=yaml_devices.get(device_key) if device_key else None
            return managed,yaml_profile,None
        if ref in yaml_devices:
            return None,yaml_devices.get(ref),None
        return None,None,f"Unknown device reference '{ref}'"

    def _device_accessible(project_id:str,target_device_id:str)->bool:
        managed=device_inventory.get(target_device_id)
        if managed is not None:
            return managed["project_id"]==project_id and managed["status"]=="ACTIVE"
        return target_device_id in load_devices()

    def request_project_id():
        values=request.view_args or {}
        payload=request.get_json(silent=True)
        if not isinstance(payload,dict):
            payload={}
        explicit=values.get("project_id") or request.args.get("project_id") or payload.get("project_id")
        run_ids=[]
        for key in ("run_id","baseline_run_id","current_run_id"):
            candidate=values.get(key) or (
                values.get("baseline_id") if key=="run_id" else None
            ) or request.args.get(key) or payload.get(key)
            if candidate:
                run_ids.append(str(candidate))
        if run_ids:
            projects=[]
            for run_id in dict.fromkeys(run_ids):
                run=query.run_repository.get(run_id)
                if run is None:
                    return None
                projects.append(run.project_id or "__unowned__")
            if len(set(projects))>1:
                return "__cross_project__"
            resolved=projects[0]
            if explicit and resolved and str(explicit)!=resolved:
                return "__cross_project__"
            return resolved
        artifact_id=values.get("artifact_id")
        if artifact_id:
            try:
                artifact=query.artifact(str(artifact_id))
                run=query.run_repository.get(artifact.run_id)
                return (run.project_id or "__unowned__") if run else None
            except DashboardQueryError:
                return None
        lab_id=values.get("lab_id") or request.args.get("lab_id")
        if lab_id:
            lab=lab_repository.get(str(lab_id))
            return lab.project_id if lab else None
        return str(explicit) if explicit else None

    def require_permission(permission_code, *, project_id=None, global_scope=False):
        denied=require("view",project_id=project_id,global_scope=global_scope)
        if denied is not None:
            return denied
        raw=session.get("netregress_user")
        if raw is None:
            return None
        username=str(raw.get("username",""))
        wildcard=tuple(raw.get("projects",()))==("*",)
        if permission_code not in identity.permission_codes(username):
            return error("FORBIDDEN",f"permission required: {permission_code}",403)
        if project_id and not wildcard and permission_code not in identity.permission_codes(username,project_id):
            return error("FORBIDDEN",f"Project permission required: {permission_code}",403)
        return None
    def ok(data:Any): return jsonify({"data":data})
    def error(code,message,status,details=None): return jsonify({"error":{"code":code,"message":message,"details":details or {}}}),status

    def idempotency_preflight(scope:str, payload:dict[str,Any]):
        try:
            key=IdempotencyStore.validate_key(request.headers.get("Idempotency-Key",""))
        except RequestSecurityError as exc:
            return None,None,None,error("INVALID_IDEMPOTENCY_KEY",str(exc),400)
        request_hash=hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(",",":"),default=str).encode()).hexdigest()
        try:
            cached=idempotency_store.get(scope,key,request_hash)
        except RequestSecurityError as exc:
            return None,None,None,error("IDEMPOTENCY_KEY_REUSE",str(exc),409)
        return key,request_hash,cached,None

    def idempotency_store_response(scope:str,key:str,request_hash:str,data:Any,status:int):
        idempotency_store.put(scope,key,request_hash,{"data":data},status)
    def guarded(fn):
        try:return fn()
        except DashboardQueryError as exc:return error("NOT_FOUND",str(exc),404)
        except (ValueError,TypeError) as exc:return error("INVALID_REQUEST",str(exc),400)
        except Exception as exc:return error("INTERNAL_ERROR","Dashboard query failed",500,{"type":type(exc).__name__})
    def require(action="view",project_id=None,*,touch=False,global_scope=False):
        import ipaddress
        authorization=request.headers.get("Authorization","").strip()
        desktop_bearer_authenticated=False
        origin=(request.headers.get("Origin") or "").strip()
        # Authorization is shared by multiple supported API contracts. Only
        # the exact Tauri origin activates the desktop session transport;
        # other clients continue through their existing cookie or endpoint-
        # specific bearer authorization paths.
        if authorization and origin=="tauri://localhost":
            scheme,separator,token=authorization.partition(" ")
            try:
                remote=ipaddress.ip_address(request.remote_addr or "")
            except ValueError:
                remote=None
            if (
                scheme.lower()!="bearer" or not separator or not token
                or remote is None or not remote.is_loopback
            ):
                return error(
                    "UNAUTHENTICATED",
                    "desktop bearer sessions are accepted only from the packaged local desktop",
                    401,
                )
            token=token.strip()
            username=identity.session_username(token)
            if username is None:
                return error("UNAUTHENTICATED","desktop session is invalid, expired or revoked",401)
            profile=identity_profile(username)
            if profile is None:
                return error("UNAUTHENTICATED","desktop account is no longer available",401)
            raw={**profile,"session_id":token}
            # Reconstruct request-local identity. The renderer supplies the
            # bearer on every request; a persistent cross-origin cookie is
            # not required by the packaged desktop.
            session["netregress_user"]=raw
            session["netregress_last_activity"]=time.time()
            desktop_bearer_authenticated=True
        else:
            raw=session.get("netregress_user")
        if raw is None:
            if auth.required:
                return error("UNAUTHENTICATED","authentication required",401)
            actor=AuthenticatedUser("local",Role.OWNER,("*",))
            if not auth.authorize(actor,action,project_id):
                return error("FORBIDDEN","authorization denied",403)
            return None
        now=time.time()
        idle_timeout=float(current_app.config.get("SESSION_IDLE_TIMEOUT_SECONDS",1800))
        try:
            if not isinstance(raw,dict):
                raise TypeError("invalid session identity")
            last_activity=now if desktop_bearer_authenticated else float(session.get("netregress_last_activity",0))
            if last_activity<=0 or now-last_activity>idle_timeout:
                session.clear()
                return error("SESSION_EXPIRED","session expired after inactivity",401)
            username=str(raw["username"])
            session_id=str(raw["session_id"])
            projects=raw.get("projects",[])
            if not isinstance(projects,(list,tuple)) or any(
                not isinstance(value,str) or not value.strip() for value in projects
            ):
                raise ValueError("invalid project scope")
        except (KeyError,ValueError,TypeError):
            session.clear()
            return error("UNAUTHENTICATED","invalid session",401)
        write_or_touch=touch or request.method in {"POST","PUT","PATCH","DELETE"}
        if not identity.validate_session(username,session_id,touch=write_or_touch,idle_timeout_seconds=int(idle_timeout)):
            session.clear()
            return error("SESSION_REVOKED","account session is no longer active",401)
        # A bearer header is explicit rather than an ambient browser cookie.
        # The exact Tauri-origin + loopback checks above therefore form its
        # CSRF boundary. Cookie-backed browser mutations still require a
        # synchronizer token.
        if (
            request.method in {"POST","PUT","PATCH","DELETE"}
            and request.path!="/api/v1/auth/login"
            and not desktop_bearer_authenticated
            and not CsrfService.validate(session,request.headers.get("X-CSRF-Token"))
        ):
            return error("CSRF_REQUIRED","valid X-CSRF-Token header required for browser state changes",403)
        if not global_scope and project_id is None:
            project_id=request_project_id()
        wildcard=tuple(projects)==("*",)
        if not identity.authorize(username,action,project_id,wildcard=wildcard):
            return error("FORBIDDEN","authorization denied",403)
        if write_or_touch:
            session["netregress_last_activity"]=now
        if desktop_bearer_authenticated:
            # Do not persist or refresh a signed cookie for the in-memory
            # desktop credential. SQLite remains the authoritative session.
            session.permanent=False
            session.modified=False
        return None
    @api.get("/setup/status")
    def setup_status():
        import ipaddress
        try:
            remote = ipaddress.ip_address(request.remote_addr or "127.0.0.1")
        except ValueError:
            return error("LOCAL_SETUP_ONLY", "first-run setup is available only on this computer", 403)
        if not remote.is_loopback:
            return error("LOCAL_SETUP_ONLY", "first-run setup is available only on this computer", 403)
        required = not bool(identity.list_users()) and not bool(auth._users)
        return ok({"first_run_required": required})

    @api.post("/setup/owner")
    def setup_owner():
        import ipaddress
        try:
            remote = ipaddress.ip_address(request.remote_addr or "")
        except ValueError:
            return error("LOCAL_SETUP_ONLY", "first-run setup is available only on this computer", 403)
        if not remote.is_loopback:
            return error("LOCAL_SETUP_ONLY", "first-run setup is available only on this computer", 403)
        origin = (request.headers.get("Origin") or "").strip()
        trusted_origins = {
            "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost",
            "http://127.0.0.1:5173", "http://localhost:5173",
        }
        if origin and origin not in trusted_origins:
            return error("UNTRUSTED_ORIGIN", "first-run setup request origin is not trusted", 403)
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "a JSON setup payload is required", 400)
        username = str(payload.get("username", "owner")).strip()
        password = str(payload.get("password", ""))
        if not login_limiter.allow(f"{request.remote_addr or 'unknown'}:{username}:first-run"):
            return error("RATE_LIMITED", "too many first-run setup attempts", 429)
        try:
            IdentityStore.validate_password(password)
            password_hash = AuthManager.password_hash(password)
            identity.bootstrap_first_owner(username, password_hash, actor="desktop-first-run")
        except IdentityPolicyError as exc:
            return error("SETUP_ALREADY_COMPLETED", str(exc), 409)
        except ValueError as exc:
            return error("INVALID_SETUP", str(exc), 400)
        return ok({"username": username, "global_role": "OWNER", "first_run_required": False})

    @api.get("/health")
    def health():return ok({"status":"ok"})

    @api.get("/dashboard/operations-overview")
    def dashboard_operations_overview():
        project_id=str(request.args.get("project_id","")).strip()
        lab_id=str(request.args.get("lab_id","")).strip() or None
        if not project_id:
            return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require("view",project_id=project_id)
        if denied is not None:
            return denied

        # Each subdomain is independently redacted when its read permission is absent.
        # The general Project view permission does not grant access to every subsystem.
        include_devices=require_permission("devices.read",project_id=project_id) is None
        include_topology=require_permission("topology.read",project_id=project_id) is None
        include_pipelines=require_permission("pipelines.read",project_id=project_id) is None
        include_runs=require_permission("runs.read",project_id=project_id) is None
        include_configuration=require_permission("configurations.read",project_id=project_id) is None
        include_evidence=require_permission("evidence.read",project_id=project_id) is None
        include_performance=require_permission("performance.read",project_id=project_id) is None
        return guarded(lambda:ok(query.operations_overview(
            project_id,lab_id=lab_id,
            include_devices=include_devices,
            include_topology=include_topology,
            include_pipelines=include_pipelines,
            include_runs=include_runs,
            include_configuration=include_configuration,
            include_evidence=include_evidence,
            include_performance=include_performance,
        )))

    @api.get("/readiness")
    def readiness():
        denied = require("view")
        if denied is not None:
            return denied
        report=RunnerDoctor(Path(__file__).resolve().parents[1]).run(database=query.database.path)
        checks=[{"check_id":item.check_id,"status":item.status,"message":item.message} for item in report.checks]
        payload={"status":"ready" if report.ready else "not_ready","summary":report.summary,"checks":checks}
        return ok(payload) if report.ready else error("NOT_READY",report.summary,503,{"checks":checks})
    @api.post("/auth/login")
    def login():
        payload=request.get_json(silent=True) or {}
        username=str(payload.get("username","")).strip()
        password=str(payload.get("password",""))
        if not login_limiter.allow(f"{request.remote_addr or 'unknown'}:{username}"):
            return error("RATE_LIMITED","too many login attempts",429)
        persisted=identity.get_user(username)
        wildcard=False
        if persisted is not None:
            if persisted["status"]!="ACTIVE" or not persisted["password_hash"]:
                return error("ACCOUNT_INACTIVE","account is not active",403)
            wildcard=persisted.get("workspace_scope","MEMBERSHIP")=="WILDCARD"
            if not check_password_hash(persisted["password_hash"],password):
                return error("INVALID_CREDENTIALS","invalid credentials",401)
        else:
            try:
                auth.require_configured()
            except AuthConfigurationError as exc:
                return error("AUTH_NOT_CONFIGURED",str(exc),503)
            user=auth.authenticate(username,password)
            if user is None:
                return error("INVALID_CREDENTIALS","invalid credentials",401)
            configured=auth._users.get(user.username)
            if configured is None:
                return error("INVALID_CREDENTIALS","invalid credentials",401)
            try:
                wildcard=tuple(user.projects)==("*",)
                identity.ensure_bootstrap_user(
                    user.username,configured.password_hash,user.role.value,
                    actor="local-bootstrap",
                    workspace_scope="WILDCARD" if wildcard else "MEMBERSHIP",
                )
            except IdentityPolicyError:
                return error("ACCOUNT_INACTIVE","account is not active",403)
            wildcard=tuple(user.projects)==("*",)
            # Migrate explicit local project scopes into durable memberships.
            if not wildcard:
                for project_id in user.projects:
                    if project_repository.get(project_id) is None:
                        continue
                    if membership_repository.get(user.username,project_id) is None:
                        now=datetime.now(timezone.utc)
                        base_role=user.role.value
                        try:
                            membership_repository.save(ProjectMembership(
                                user.username,project_id,base_role,now,"local-bootstrap"
                            ))
                            with query.database.transaction(immediate=True) as connection:
                                connection.execute(
                                    """INSERT OR IGNORE INTO role_assignments(
                                        username,role_id,scope_type,scope_id,created_at,created_by
                                    ) VALUES(?,?,'PROJECT',?,?,?)""",
                                    (user.username,"project_"+base_role.lower(),project_id,now.isoformat(),"local-bootstrap"),
                                )
                        except RepositoryConflictError:
                            pass
        session.clear()
        session_id=identity.create_session(username)
        profile=identity_profile(username,wildcard=wildcard)
        if profile is None:
            return error("INTERNAL_ERROR","persistent account could not be loaded",500)
        session["netregress_user"]={**profile,"session_id":session_id}
        session["netregress_last_activity"]=time.time()
        session.permanent=True
        response=ok({**session["netregress_user"],"csrf_token":CsrfService.token(session)})
        if request.headers.get("Origin")=="tauri://localhost":
            # The Tauri renderer uses its in-memory bearer token rather than
            # relying on WebKitGTK persisting a Secure custom-origin cookie.
            session.permanent=False
            session.modified=False
        return response
    @api.get("/auth/csrf")
    def csrf():
        denied=require("view")
        if denied is not None:return denied
        return ok({"csrf_token":CsrfService.token(session)})

    @api.post("/auth/activity")
    def activity():
        denied=require("view",touch=True)
        if denied is not None:
            return denied
        return ok({"active":True})
    @api.post("/auth/logout")
    def logout():
        denied=require("view",global_scope=True)
        if denied is not None:
            return denied
        raw=session.get("netregress_user") or {}
        identity.revoke_current_session(str(raw.get("username","")),str(raw.get("session_id","")))
        session.clear()
        return ok({"logged_out":True})
    @api.get("/auth/me")
    def me():
        denied=require("view",global_scope=True,touch=True)
        if denied is not None:
            return denied
        raw=session.get("netregress_user") or {}
        profile=identity_profile(
            str(raw.get("username","")),
            wildcard=tuple(raw.get("projects",()))==("*",),
        )
        if profile is None:
            session.clear()
            return error("UNAUTHENTICATED","account not found",401)
        # The desktop renderer already holds the opaque bearer in its API
        # module. Do not echo it into React's shared user/profile state.
        if request.headers.get("Origin") == "tauri://localhost":
            return ok(profile)
        return ok({**profile,"session_id":raw.get("session_id")})

    def protected(fn:Callable):
        @wraps(fn)
        def wrapper(*args,**kwargs):
            denied=require("view")
            return denied if denied is not None else fn(*args,**kwargs)
        return wrapper
    @api.post("/runs")
    def launch_run():
        payload=request.get_json(silent=True) or {}
        raw=session.get("netregress_user") or {}
        wildcard=session.get("netregress_user") is None or tuple(raw.get("projects",()))==("*",)
        project_id=str(payload.get("project_id","")).strip() or None
        lab_id=str(payload.get("lab_id","")).strip() or None
        if not wildcard and (not project_id or not lab_id):
            return error("PROJECT_AND_LAB_REQUIRED","Select a Project and one of its Labs before launching a scoped Run",400)
        denied=require("execute",project_id=project_id,global_scope=project_id is None)
        if denied is not None:
            return denied
        if project_id:
            project=project_repository.get(project_id)
            lab=lab_repository.get(lab_id) if lab_id else None
            if project is None:
                return error("NOT_FOUND","Project not found",404)
            if lab is None or lab.project_id!=project_id:
                return error("INVALID_LAB_SCOPE","Lab must belong to the selected Project",400)
            if project.status is not ResourceStatus.ACTIVE or lab.status is not ResourceStatus.ACTIVE:
                return error("RESOURCE_INACTIVE","Runs require an active Project and Lab",409)
        raw_performance_policy_revision_id=payload.get("performance_policy_revision_id")
        performance_policy_revision_id=str(raw_performance_policy_revision_id or "").strip() or None
        performance_policy_hash=None
        if performance_policy_revision_id:
            if not project_id or not lab_id:
                return error("PERFORMANCE_POLICY_REQUIRES_LAB","A performance policy can only be selected for a Project-scoped Lab Run",400)
            policy_denied=require_permission("performance.read",project_id=project_id)
            if policy_denied is not None:
                return policy_denied
            policy_revision=performance_policies.get_revision(performance_policy_revision_id)
            if policy_revision is None or policy_revision.get("status")!="PUBLISHED":
                return error("INVALID_PERFORMANCE_POLICY","The selected performance policy revision is missing or is not published",409)
            policy_profile=performance_policies.get_profile(policy_revision["policy_profile_id"])
            if policy_profile is None or policy_profile.get("project_id")!=project_id:
                return error("INVALID_PERFORMANCE_POLICY_SCOPE","The selected performance policy does not belong to this Project",403)
            policy_assignment=next((item for item in performance_policies.list_assignments(project_id)
                                    if item.get("lab_id")==lab_id
                                    and item.get("policy_profile_id")==policy_profile["policy_profile_id"]
                                    and item.get("revision_id")==performance_policy_revision_id),None)
            if policy_assignment is None:
                return error("PERFORMANCE_POLICY_NOT_ASSIGNED","The selected published revision is not assigned to this Lab",409)
            if policy_profile.get("scope_type")=="LAB" and policy_profile.get("scope_id")!=lab_id:
                return error("INVALID_PERFORMANCE_POLICY_SCOPE","The Lab-scoped policy does not match the selected Lab",403)
            performance_policy_hash=policy_revision["policy_hash"]
        device_ref=str(payload.get("device_id","")).strip() or None
        managed_device=None
        yaml_device=None
        if device_ref:
            managed_device,yaml_device,device_err=_resolve_device_crosswalk(device_ref,project_id=project_id,lab_id=lab_id)
            if device_err is not None:
                return error("INVALID_DEVICE",device_err,409 if managed_device is not None else 404)
            if managed_device is not None and yaml_device is None:
                return error("DEVICE_ADAPTER_MISSING",f"Device key '{managed_device.get('device_key')}' has no compatible Runner adapter profile in configs/devices.yaml",409)
        firmware=str(payload.get("firmware_version","v1.0"))
        tests=tuple(str(x) for x in (payload.get("tests") or ()))
        change_request_id=str(payload.get("change_request_id","")).strip() or None
        strict_preflight=bool(project_id and lab_id) or bool(payload.get("strict_preflight",False))
        trace_id=change_orchestration.resolve_trace_id(request.headers.get("X-Request-Id"))
        if strict_preflight:
            try:
                change_orchestration.preflight_run(
                    project_id=project_id,lab_id=lab_id,firmware_version=firmware,
                    tests=tests,performance_policy_revision_id=performance_policy_revision_id,
                    trace_id=trace_id,
                )
            except ChangeOrchestrationError as exc:
                return error(exc.code,exc.message,exc.status_code,exc.details)
        try:key=IdempotencyStore.validate_key(request.headers.get("Idempotency-Key",""))
        except RequestSecurityError as exc:return error("INVALID_IDEMPOTENCY_KEY",str(exc),400)
        request_hash=hashlib.sha256(json.dumps({"firmware_version":firmware,"tests":list(tests),"project_id":project_id,"lab_id":lab_id,"device_id":device_ref,"performance_policy_revision_id":performance_policy_revision_id,"change_request_id":change_request_id},sort_keys=True,separators=(",",":")).encode()).hexdigest()
        try:
            cached=idempotency_store.get("/api/v1/runs",key,request_hash)
        except RequestSecurityError as exc:return error("IDEMPOTENCY_KEY_REUSE",str(exc),409)
        if cached is not None:return jsonify(cached.response),cached.status_code
        actor=str(raw.get("username","local"))
        try:
            response_data=change_orchestration.launch_validated_run(
                project_id=project_id,lab_id=lab_id,firmware_version=firmware,tests=tests,
                device_ref=device_ref,managed_device=managed_device,
                performance_policy_revision_id=performance_policy_revision_id,
                performance_policy_hash=performance_policy_hash,
                change_request_id=change_request_id,strict_preflight=False,
                actor=actor,trace_id=trace_id,
            )
        except ChangeOrchestrationError as exc:
            return error(exc.code,exc.message,exc.status_code,exc.details)
        response={"data":response_data}
        idempotency_store.put("/api/v1/runs",key,request_hash,response,202)
        return jsonify(response),202

    @api.get("/runs")
    def runs():
        raw=session.get("netregress_user") or {}
        wildcard=session.get("netregress_user") is None or tuple(raw.get("projects",()))==("*",)
        requested=request.args.get("project_id")
        denied=require("view",project_id=requested,global_scope=requested is None)
        if denied is not None:
            return denied
        project_ids=(requested,) if requested else (
            None if wildcard else identity.project_ids_for_user(str(raw.get("username","")))
        )
        if not wildcard and not project_ids:
            return error("FORBIDDEN","no active Project memberships are assigned to this account",403)
        return guarded(lambda:ok(query.runs(
            firmware=request.args.get("firmware"),lab=request.args.get("lab"),
            profile=request.args.get("profile"),status=request.args.get("status"),
            outcome=request.args.get("outcome"),page=int(request.args.get("page","1")),
            limit=int(request.args.get("limit","50")),project_ids=project_ids,
        )))
    @api.post("/runs/<run_id>/cancel")
    def cancel_run(run_id):
        denied=require("execute")
        if denied is not None: return denied
        run=query.run_repository.get(run_id)
        if run is None: return error("NOT_FOUND","Run not found",404)
        payload=request.get_json(silent=True) or {}
        reason=str(payload.get("reason","Cancelled by operator"))
        idem_payload={"run_id":run_id,"reason":reason}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/runs/cancel/"+run_id,idem_payload)
        if security_error is not None:return security_error
        if cached is not None:return jsonify(cached.response),cached.status_code
        if run.lifecycle in {
            RunLifecycle.COMPLETED,
            RunLifecycle.FAILED,
            RunLifecycle.LAB_FAILED,
            RunLifecycle.CANCELLED,
            RunLifecycle.ABORTED,
        }:
            return error("RUN_NOT_ACTIVE","Run is already terminal",409)
        if not run.execution_pid:
            return error("RUN_PROCESS_UNAVAILABLE","Run has no registered execution process",409)

        actor=session.get("netregress_user",{}).get("username","operator")
        manager=RunProcessManager(Path(__file__).resolve().parents[1])
        try:
            if not manager.validate(run.execution_pid):
                return error("RUN_PROCESS_EXITED","Run process has already exited",409)
        except ProcessNotManagedError as exc:
            return error("PROCESS_NOT_MANAGED",str(exc),409)
        except ProcessOwnershipError as exc:
            return error("PROCESS_OWNERSHIP_MISMATCH",str(exc),409)
        except RunProcessError as exc:
            return error("PROCESS_CONTROL_FAILED",str(exc),500)

        try:
            query.run_service.request_cancel(run_id,actor=actor,reason=reason)
        except DomainValidationError:
            latest=query.run_repository.get(run_id)
            return error(
                "RUN_NOT_ACTIVE",
                f"Run became terminal before cancellation (state: {latest.lifecycle.value if latest else 'UNKNOWN'})",
                409,
            )
        try:
            stopped=manager.cancel(run.execution_pid)
        except ProcessNotManagedError as exc:
            latest=query.run_repository.get(run_id)
            if latest is not None and latest.lifecycle is RunLifecycle.CANCELLED:
                response_data={"run_id":run_id,"status":"CANCELLED"}
                idempotency_store_response("/api/v1/runs/cancel/"+run_id,key,request_hash,response_data,200)
                return ok(response_data)
            return error(
                "PROCESS_EXITED_DURING_CANCEL",
                f"{exc}; persisted Run state: {latest.lifecycle.value if latest else 'UNKNOWN'}",
                409,
            )
        except ProcessOwnershipError as exc:
            return error("PROCESS_OWNERSHIP_MISMATCH",str(exc),409)
        except ProcessTerminationError as exc:
            return error("PROCESS_TERMINATION_FAILED",str(exc),504)
        except RunProcessError as exc:
            return error("PROCESS_CONTROL_FAILED",str(exc),500)

        latest=query.run_repository.get(run_id)
        if not stopped:
            if latest is not None and latest.lifecycle not in {
                RunLifecycle.COMPLETED,
                RunLifecycle.FAILED,
                RunLifecycle.LAB_FAILED,
                RunLifecycle.CANCELLED,
                RunLifecycle.ABORTED,
            }:
                try:
                    query.run_service.cancel_run(run_id,actor=actor,reason=reason)
                except Exception:
                    pass
            latest=query.run_repository.get(run_id)
            if latest is None or latest.lifecycle is not RunLifecycle.CANCELLED:
                return error(
                    "RUN_PROCESS_EXITED",
                    f"Run process exited before cancellation completed (state: {latest.lifecycle.value if latest else 'UNKNOWN'})",
                    409,
                )

        latest=query.run_repository.get(run_id)
        if latest is not None and latest.lifecycle not in {
            RunLifecycle.COMPLETED,
            RunLifecycle.FAILED,
            RunLifecycle.LAB_FAILED,
            RunLifecycle.CANCELLED,
            RunLifecycle.ABORTED,
        }:
            try:
                query.run_service.cancel_run(run_id,actor=actor,reason=reason)
            except DomainValidationError:
                # The pytest finalizer may have completed the cancellation first.
                pass
        latest=query.run_repository.get(run_id)
        if latest is None or latest.lifecycle is not RunLifecycle.CANCELLED:
            return error("RUN_FINALIZATION_RACE","Process stopped but Run finalized with a different outcome",409)

        response_data={"run_id":run_id,"status":"CANCELLED"}
        idempotency_store_response("/api/v1/runs/cancel/"+run_id,key,request_hash,response_data,200)
        return ok(response_data)

    @api.post("/runs/<run_id>/retry")
    def retry_run(run_id):
        denied=require("execute")
        if denied is not None: return denied
        run=query.run_repository.get(run_id)
        if run is None: return error("NOT_FOUND","Run not found",404)
        if run.lifecycle not in {
            RunLifecycle.COMPLETED,
            RunLifecycle.FAILED,
            RunLifecycle.LAB_FAILED,
            RunLifecycle.CANCELLED,
            RunLifecycle.ABORTED,
        }:
            return error("RUN_NOT_TERMINAL", "Only terminal Runs can be retried", 409)
        idem_payload={"run_id":run_id,"selected_tests":list(run.selected_tests),"firmware_version":run.firmware_version}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/runs/retry/"+run_id,idem_payload)
        if security_error is not None:return security_error
        if cached is not None:return jsonify(cached.response),cached.status_code
        manager=RunProcessManager(Path(__file__).resolve().parents[1])
        handle=manager.start(
            tests=tuple(run.selected_tests),
            firmware_version=run.firmware_version,
            env={
                "NETREGRESS_SOURCE_RUN_ID": run_id,
                "NETREGRESS_DATABASE_PATH": str(query.database.path.resolve()),
                "TEST_DB_PATH": str(query.database.path.resolve()),
                "NETREGRESS_LAB_ID": run.lab_id,
                **({"NETREGRESS_PROJECT_ID": run.project_id} if run.project_id else {}),
            },
        )
        response_data={"source_run_id":run_id,"process_id":handle.pid,"command":list(handle.command),"status":"STARTED"}
        idempotency_store_response("/api/v1/runs/retry/"+run_id,key,request_hash,response_data,202)
        return ok(response_data),202

    @api.get("/runs/<run_id>")
    @protected
    def run_detail(run_id):return guarded(lambda:ok(query.get_run(run_id)))
    @api.get("/runs/<run_id>/tests")
    @protected
    def run_tests(run_id):return guarded(lambda:ok({"items":query.tests(run_id)}))
    @api.get("/runs/<run_id>/tests/<test_result_id>")
    @protected
    def run_test_detail(run_id,test_result_id):return guarded(lambda:ok(query.test(run_id,test_result_id)))
    @api.get("/runs/<run_id>/metrics")
    @protected
    def run_metrics(run_id):return guarded(lambda:ok({"items":query.metrics_for_run(run_id)}))
    @api.get("/tests/<path:test_id>/metrics")
    def test_metrics(test_id):
        denied=require("view",global_scope=True)
        if denied is not None:
            return denied
        raw=session.get("netregress_user") or {}
        projects=None if session.get("netregress_user") is None or tuple(raw.get("projects",()))==("*",) else identity.project_ids_for_user(str(raw.get("username","")))
        return guarded(lambda:ok({"items":query.metrics_history(test_id,project_ids=projects)}))
    @api.get("/regressions")
    @protected
    def regressions():
        b=request.args.get("baseline_run_id");c=request.args.get("current_run_id")
        if not b or not c:return error("MISSING_PARAMETER","baseline_run_id and current_run_id are required",400)
        return guarded(lambda:ok(query.regression(b,c)))
    @api.get("/runs/<run_id>/release-gate")
    @protected
    def run_release_gate(run_id):
        baseline_run_id=request.args.get("baseline_run_id")
        if not baseline_run_id:
            return error("MISSING_PARAMETER","baseline_run_id is required",400)
        return guarded(lambda:ok(query.release_gate(run_id,baseline_run_id)))

    @api.get("/runs/<run_id>/regressions")
    @protected
    def run_regressions(run_id):
        b=request.args.get("baseline_run_id")
        if not b:return error("MISSING_PARAMETER","baseline_run_id is required",400)
        return guarded(lambda:ok(query.regression(b,run_id)))
    @api.get("/runs/<run_id>/telemetry")
    @protected
    def run_telemetry(run_id):return guarded(lambda:ok({"environment_class":query.environment_class(run_id),"items":query.telemetry(run_id)}))
    @api.get("/runs/<run_id>/network-observability")
    @protected
    def run_network_observability(run_id):
        run = query.run_repository.get(run_id)
        if run is None:
            return error("NOT_FOUND", "Run not found", 404)
        project_id = run.project_id or request_project_id()
        denied = require_permission("runs.read", project_id=project_id)
        if denied is not None:
            return denied
        include_performance = require_permission("performance.read", project_id=project_id) is None
        include_evidence = require_permission("evidence.read", project_id=project_id) is None
        return guarded(lambda: ok(query.network_observability(
            run_id, include_performance=include_performance,
            include_evidence=include_evidence,
        )))

    @api.get("/runs/<run_id>/health")
    @protected
    def run_health(run_id):return guarded(lambda:ok({"items":query.health(run_id)}))
    @api.get("/labs/<lab_id>/health")
    @protected
    def lab_health(lab_id):return guarded(lambda:ok({"item":query.latest_lab_health(lab_id)}))
    @api.get("/artifacts")
    def artifacts():
        raw=session.get("netregress_user") or {}
        wildcard=session.get("netregress_user") is None or tuple(raw.get("projects",()))==("*",)
        run_id=request.args.get("run_id")
        project_id=request.args.get("project_id") or (request_project_id() if run_id else None)
        denied=require("view",project_id=project_id,global_scope=not run_id and not project_id)
        if denied is not None:
            return denied
        project_ids=(project_id,) if project_id else (
            None if wildcard else identity.project_ids_for_user(str(raw.get("username","")))
        )
        try:
            page=max(1,int(request.args.get("page","1")))
            limit=min(200,max(1,int(request.args.get("limit","50"))))
        except ValueError:
            return error("INVALID_REQUEST","page and limit must be integers",400)
        return guarded(lambda:ok(query.artifacts(
            run_id=run_id,artifact_type=request.args.get("artifact_type"),
            page=page,limit=limit,project_ids=project_ids,
        )))
    @api.get("/artifacts/<artifact_id>")
    @protected
    def artifact_detail(artifact_id):return guarded(lambda:ok(query.serialize_artifact(query.artifact(artifact_id))))
    @api.get("/artifacts/<artifact_id>/download")
    @protected
    def artifact_download(artifact_id):
        try:
            artifact=query.artifact(artifact_id)
            sensitivity=str(artifact.sensitivity_class or "").strip().upper()
            if sensitivity not in {"PUBLIC","INTERNAL"}:
                denied=require("admin")
                if denied is not None:
                    return denied

            remote=request.remote_addr not in {"127.0.0.1","::1"}
            # Verified browser sessions may download via a reverse proxy. Remote
            # non-browser clients still require the dedicated bearer token.
            if remote and session.get("netregress_user") is None:
                token=(os.getenv("NETREGRESS_DASHBOARD_TOKEN") or "").strip()
                supplied=request.headers.get("Authorization","")
                if not token:
                    return error("FORBIDDEN","remote artifact downloads require an authenticated browser session or configured NETREGRESS_DASHBOARD_TOKEN",403)
                if not hmac.compare_digest(supplied,"Bearer "+token):
                    return error("FORBIDDEN","valid bearer token required for remote artifact download",403)

            path=query._safe_artifact_path(artifact)
            if path is None:return error("ARTIFACT_UNAVAILABLE","artifact is missing or failed integrity verification",404)
            return send_file(path,as_attachment=True,download_name=artifact.display_name)
        except DashboardQueryError as exc:return error("NOT_FOUND",str(exc),404)
    @api.post("/baselines")
    def create_baseline():
        denied=require("admin")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        try:
            run_id=str(payload["run_id"])
        except (KeyError,TypeError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        idem_payload={k:payload.get(k) for k in ("run_id","name","device_scope","firmware_major_scope","test_suite_version","lab_class")}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/baselines",idem_payload)
        if security_error is not None:return security_error
        if cached is not None:return jsonify(cached.response),cached.status_code
        try:
            baseline=query.run_service.promote_baseline(
                run_id,
                name=str(payload.get("name","Golden")),
                promoted_by=session.get("netregress_user",{}).get("username","admin"),
                device_scope=str(payload.get("device_scope","")),
                firmware_major_scope=str(payload.get("firmware_major_scope","")),
                test_suite_version=str(payload.get("test_suite_version","")),
                lab_class=str(payload.get("lab_class","")),
            )
        except (ValueError,TypeError,KeyError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        response_data={"baseline_id":baseline.baseline_id,"name":baseline.name,"baseline_run_id":baseline.baseline_run_id}
        idempotency_store_response("/api/v1/baselines",key,request_hash,response_data,201)
        return ok(response_data),201

    @api.post("/baselines/<baseline_id>/promote")
    def promote_baseline(baseline_id):
        denied=require("admin")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        run_id=str(payload.get("run_id") or baseline_id)
        idem_payload={"baseline_id":baseline_id,"run_id":run_id,"name":payload.get("name","Golden")}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/baselines/"+baseline_id+"/promote",idem_payload)
        if security_error is not None:return security_error
        if cached is not None:return jsonify(cached.response),cached.status_code
        try:
            baseline=query.run_service.promote_baseline(
                run_id,
                name=str(payload.get("name","Golden")),
                promoted_by=session.get("netregress_user",{}).get("username","admin"),
            )
        except (ValueError,TypeError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        response_data={"baseline_id":baseline.baseline_id,"baseline_run_id":baseline.baseline_run_id}
        idempotency_store_response("/api/v1/baselines/"+baseline_id+"/promote",key,request_hash,response_data,201)
        return ok(response_data),201

    @api.post("/firmware/operations")
    def firmware_operation():
        denied=require("execute")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        try:
            run_id=str(payload["run_id"]);device_id=str(payload["device_id"]);image_path_raw=str(payload["image_path"]);version=str(payload["version"])
        except KeyError as exc:
            return error("INVALID_REQUEST",str(exc),400)
        reason=str(payload.get("reason","authorized firmware operation"))
        compatible_models=tuple(str(item) for item in (payload.get("compatible_models") or ()))
        expected_sha256=str(payload.get("expected_sha256","")).strip() or None
        signature_path_raw=str(payload.get("signature_path","")).strip() or None
        require_signature=os.getenv("NETREGRESS_REQUIRE_FIRMWARE_SIGNATURE","0").lower() not in {"0","false","no"}
        if require_signature and not signature_path_raw:
            return error("SIGNATURE_REQUIRED","firmware signature is required by policy",400)
        firmware_root=Path(os.getenv("NETREGRESS_FIRMWARE_ROOT",Path(__file__).resolve().parents[1]/"firmware"))
        try:
            image_path=str(resolve_confined_path(image_path_raw,firmware_root))
            signature_path=str(resolve_confined_path(signature_path_raw,firmware_root)) if signature_path_raw else None
        except RequestSecurityError as exc:return error("PATH_TRAVERSAL_DENIED",str(exc),400)
        idem_payload={
            "run_id":run_id,"device_id":device_id,"image_path":image_path,"version":version,
            "compatible_models":list(compatible_models),"expected_sha256":expected_sha256,
            "signature_path":signature_path,"reason":reason,
        }
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/firmware/operations",idem_payload)
        if security_error is not None:return security_error
        if cached is not None:return jsonify(cached.response),cached.status_code
        devices=load_devices()
        values=devices.get(device_id)
        if values is None:return error("INVALID_REQUEST",f"device not configured: {device_id}",400)
        profile=DeviceProfile.from_mapping(device_id,values)
        command_runner=SecureCommandRunner(NetmikoRunner(ConnectionPool()),security_policy=CommandSecurityPolicy.compatibility())
        adapter=OpenWrtDeviceAdapter.from_profile(profile,command_runner) if profile.device_type.lower()=="openwrt" else VirtualLinuxDeviceAdapter.from_profile(profile,command_runner)
        firmware_adapter=SSHFirmwareAdapter(adapter,signature_verifier=GPGSignatureVerifier() if signature_path else None)
        artifact_service=__import__("lib.services",fromlist=["ArtifactService"]).ArtifactService.from_sqlite(query.run_service.run_repository.database)
        auth=FirmwareAuthorization(session.get("netregress_user",{}).get("username","operator"),reason,True,"FLASH")
        try:
            result=FirmwareOperationService(
                run_repository=query.run_service.run_repository,
                event_repository=query.event_repository,
                artifact_service=artifact_service,
            ).update(
                adapter=firmware_adapter,
                image=FirmwareImage.from_path(
                    image_path,version=version,compatible_models=compatible_models,
                    expected_sha256=expected_sha256,signature_path=signature_path,
                ),
                authorization=auth,
                run_id=run_id,
            )
        except (ValueError,RuntimeError,OSError) as exc:
            return error("FIRMWARE_OPERATION_FAILED",str(exc),400)
        response_data={
            "device_id":result.device_id,"image_version":result.image_version,"stage":result.stage,
            "verified_version":result.verified_version,"sha256":result.validation.sha256,
            "signature_verified":result.validation.signature_verified,"compatible":result.validation.compatible,
        }
        idempotency_store_response("/api/v1/firmware/operations",key,request_hash,response_data,202)
        return ok(response_data),202

    @api.post("/firmware/<device_id>/rollback")
    def firmware_rollback(device_id):
        denied=require("execute")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        try:
            run_id_raw = payload["run_id"]
            expected_version_raw = payload["expected_version"]
        except KeyError as exc:
            return error("INVALID_REQUEST",str(exc),400)
        if not isinstance(run_id_raw, str) or not run_id_raw.strip():
            return error("INVALID_REQUEST","run_id must be a non-empty string",400)
        if not isinstance(expected_version_raw, str) or not expected_version_raw.strip():
            return error("INVALID_REQUEST","expected_version must be a non-empty string",400)
        run_id = run_id_raw.strip()
        expected_version = expected_version_raw.strip()
        reason=str(payload.get("reason","authorized firmware rollback"))
        idem_payload={"device_id":device_id,"run_id":run_id,"expected_version":expected_version,"reason":reason}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/firmware/rollback/"+device_id,idem_payload)
        if security_error is not None:return security_error
        if cached is not None:return jsonify(cached.response),cached.status_code
        values=load_devices().get(device_id)
        if values is None:return error("INVALID_REQUEST",f"device not configured: {device_id}",400)
        profile=DeviceProfile.from_mapping(device_id,values)
        command_runner=SecureCommandRunner(NetmikoRunner(ConnectionPool()),security_policy=CommandSecurityPolicy.compatibility())
        adapter=OpenWrtDeviceAdapter.from_profile(profile,command_runner) if profile.device_type.lower()=="openwrt" else VirtualLinuxDeviceAdapter.from_profile(profile,command_runner)
        firmware_adapter=SSHFirmwareAdapter(adapter)
        auth=FirmwareAuthorization(session.get("netregress_user",{}).get("username","operator"),reason,True,"ROLLBACK")
        try:
            identity=FirmwareOperationService(
                run_repository=query.run_service.run_repository,
                event_repository=query.event_repository,
            ).rollback(adapter=firmware_adapter,authorization=auth,expected_version=expected_version,run_id=run_id)
        except (ValueError,RuntimeError,OSError) as exc:
            return error("FIRMWARE_ROLLBACK_FAILED",str(exc),400)
        response_data={"device_id":identity.device_id,"firmware_version":identity.firmware_version,"verified_version":identity.firmware_version}
        idempotency_store_response("/api/v1/firmware/rollback/"+device_id,key,request_hash,response_data,200)
        return ok(response_data)

    @api.get("/sync/queue")
    def sync_queue():
        denied=require("admin")
        if denied is not None:
            return denied
        try:
            limit=int(request.args.get("limit",50))
        except (TypeError, ValueError):
            return error("INVALID_REQUEST","limit must be an integer from 1 to 200",400)
        if limit < 1 or limit > 200:
            return error("INVALID_REQUEST","limit must be between 1 and 200",400)
        return ok(query.sync_queue(limit))

    @api.get("/waivers")
    def list_waivers():
        denied=require("admin")
        if denied is not None:
            return denied
        from datetime import datetime, timezone
        now=datetime.now(timezone.utc)
        items=WaiverService.from_sqlite(query.database).repository.list_active()
        active=[item for item in items if item.is_active(now)]
        return ok({"items":[{
            "waiver_id":item.waiver_id,"scope":item.scope.value,"target_id":item.target_id,
            "issue_code":item.issue_code,"reason":item.reason,"created_by":item.created_by,
            "created_at":item.created_at.isoformat(),
            "expires_at":item.expires_at.isoformat() if item.expires_at else None,
            "audit_reference":item.audit_reference,
        } for item in active]})

    @api.post("/waivers")
    def create_waiver():
        denied=require("admin")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        idem_payload={k:payload.get(k) for k in ("scope","target_id","issue_code","reason","expires_at")}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/waivers",idem_payload)
        if security_error is not None:return security_error
        if cached is not None:return jsonify(cached.response),cached.status_code
        try:
            scope=WaiverScope(str(payload.get("scope","RELEASE")).upper())
            target_id=str(payload["target_id"])
            issue_code=str(payload["issue_code"])
            reason=str(payload["reason"])
            expires_at=None
            if payload.get("expires_at"):
                from datetime import datetime, timezone
                expires_at=datetime.fromisoformat(str(payload["expires_at"]).replace("Z","+00:00"))
                expires_at=expires_at.replace(tzinfo=timezone.utc) if expires_at.tzinfo is None else expires_at.astimezone(timezone.utc)
                if expires_at <= datetime.now(timezone.utc):
                    return error("INVALID_REQUEST","expires_at must be in the future",400)
            waiver=WaiverService.from_sqlite(query.database).create(
                scope=scope,
                target_id=target_id,
                issue_code=issue_code,
                reason=reason,
                created_by=session.get("netregress_user",{}).get("username","admin"),
                expires_at=expires_at,
            )
        except (KeyError,ValueError,TypeError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        response_data={
            "waiver_id":waiver.waiver_id,
            "scope":waiver.scope.value,
            "target_id":waiver.target_id,
            "issue_code":waiver.issue_code,
            "created_by":waiver.created_by,
            "expires_at":waiver.expires_at.isoformat() if waiver.expires_at else None,
        }
        idempotency_store_response("/api/v1/waivers",key,request_hash,response_data,201)
        return ok(response_data),201

    @api.get("/baselines")
    def baselines():
        denied=require("view",global_scope=True)
        if denied is not None:
            return denied
        raw=session.get("netregress_user") or {}
        projects=None if session.get("netregress_user") is None or tuple(raw.get("projects",()))==("*",) else identity.project_ids_for_user(str(raw.get("username","")))
        return guarded(lambda:ok({"items":query.baselines(project_ids=projects)}))

    # ---- Persistent identity and lifecycle APIs (Stage B / P04–P07) ----
    @api.post("/auth/invitations/accept")
    def accept_invitation():
        payload=request.get_json(silent=True) or {}
        try:
            user=identity.accept_invitation(str(payload.get("token","")),str(payload.get("password","")))
        except (ValueError,IdentityPolicyError) as exc:
            return error("INVITATION_INVALID",str(exc),400)
        return ok({"username":user["username"],"status":user["status"]}),200

    @api.post("/auth/password-resets/complete")
    def complete_password_reset():
        payload=request.get_json(silent=True) or {}
        try:
            user=identity.complete_password_reset(str(payload.get("token","")),str(payload.get("password","")))
        except (ValueError,IdentityPolicyError) as exc:
            return error("RESET_INVALID",str(exc),400)
        return ok({"username":user["username"],"password_reset":True})

    @api.get("/identity/users")
    def identity_users():
        denied=require_permission("users.read",global_scope=True)
        if denied is not None:
            return denied
        return ok({"items":identity.list_users()})

    @api.post("/identity/invitations")
    def invite_identity_user():
        denied=require_permission("users.manage",global_scope=True)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        requested_role=identity.get_role(str(payload.get("global_role_id","")))
        if requested_role is None or requested_role["scope_type"]!="GLOBAL":
            return error("INVALID_ROLE","a Global role is required",400)
        if not set(requested_role["permissions"]).issubset(set(identity.permission_codes(actor))):
            return error("FORBIDDEN","you cannot invite an account above your own Global authority",403)
        try:
            user,token=identity.invite_user(
                username=str(payload.get("username","")),
                email=payload.get("email"),
                display_name=str(payload.get("display_name") or payload.get("username","")),
                global_role_id=str(payload.get("global_role_id","")),
                actor=actor,
            )
        except IdentityConflictError as exc:
            return error("ACCOUNT_CONFLICT",str(exc),409)
        except (ValueError,IdentityPolicyError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        return ok({
            "user":{"username":user["username"],"email":user["email"],"display_name":user["display_name"],"status":user["status"]},
            "invitation_token":token,
            "delivery":"copy_token_securely",
        }),201

    @api.post("/identity/users/<username>/password-reset")
    def issue_identity_password_reset(username):
        denied=require_permission("users.manage",global_scope=True)
        if denied is not None:
            return denied
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        target=identity.get_user(username)
        if target is None:
            return error("NOT_FOUND","account not found",404)
        target_profile=identity_profile(username)
        if target_profile and not set(target_profile["permissions"]).issubset(set(identity.permission_codes(actor))):
            return error("FORBIDDEN","you cannot reset credentials for an account above your Global authority",403)
        try:
            token=identity.issue_password_reset(username,actor)
        except IdentityNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except (ValueError,IdentityPolicyError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        return ok({"username":username,"reset_token":token,"delivery":"copy_token_securely"})

    @api.patch("/identity/users/<username>")
    def update_identity_user(username):
        denied=require_permission("users.manage",global_scope=True)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        if actor.strip().lower()==str(username or "").strip().lower() and str(payload.get("status","")).strip().upper()!="ACTIVE":
            return error("FORBIDDEN","users cannot suspend or deactivate their own account",403)
        target_profile=identity_profile(username)
        if target_profile and not set(target_profile["permissions"]).issubset(set(identity.permission_codes(actor))):
            return error("FORBIDDEN","you cannot change the status of an account above your Global authority",403)
        try:
            user=identity.set_user_status(username,str(payload.get("status","")),actor)
        except IdentityNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except (ValueError,IdentityPolicyError) as exc:
            return error("ACCOUNT_POLICY",str(exc),409)
        if user is None:
            return error("INVALID_REQUEST","status is required",400)
        return ok({"username":user["username"],"status":user["status"]})

    @api.post("/identity/users/<username>/sessions/revoke")
    def revoke_identity_sessions(username):
        denied=require_permission("users.manage",global_scope=True)
        if denied is not None:
            return denied
        count=identity.revoke_sessions(username)
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        identity.record_audit(actor,"SESSIONS_REVOKED","USER",username,{"count":count})
        return ok({"username":username,"revoked_sessions":count})

    @api.get("/identity/roles")
    def identity_roles():
        denied=require_permission("roles.read",global_scope=True)
        if denied is not None:
            return denied
        scope=request.args.get("scope")
        return ok({"items":identity.list_roles(scope)})

    @api.post("/identity/roles")
    def create_identity_role():
        denied=require_permission("roles.manage",global_scope=True)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        try:
            role=identity.create_role(
                name=str(payload.get("name","")),
                scope_type=str(payload.get("scope_type","")),
                description=str(payload.get("description","")),
                actor=actor,
            )
        except IdentityConflictError as exc:
            return error("ROLE_CONFLICT",str(exc),409)
        except ValueError as exc:
            return error("INVALID_REQUEST",str(exc),400)
        return ok(role),201

    @api.get("/identity/permissions")
    def identity_permissions():
        denied=require_permission("permissions.read",global_scope=True)
        if denied is not None:
            return denied
        return ok({"items":identity.list_permissions()})

    @api.put("/identity/roles/<role_id>/permissions")
    def set_identity_role_permissions(role_id):
        denied=require_permission("roles.manage",global_scope=True)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        try:
            requested_permissions=payload.get("permissions")
            actor_permissions=set(identity.permission_codes(actor))
            if not isinstance(requested_permissions,list) or not set(requested_permissions).issubset(actor_permissions):
                return error("FORBIDDEN","you cannot grant permissions above your own Global authority",403)
            role=identity.set_role_permissions(role_id,requested_permissions,actor)
        except IdentityNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except IdentityPolicyError as exc:
            message=str(exc)
            if "assigned to themselves" in message or "protected system ownership" in message or "Global-only" in message:
                return error("FORBIDDEN",message,403)
            return error("ROLE_POLICY",message,400)
        except ValueError as exc:
            return error("ROLE_POLICY",str(exc),400)
        return ok(role)

    @api.delete("/identity/roles/<role_id>")
    def delete_identity_role(role_id):
        denied=require_permission("roles.manage",global_scope=True)
        if denied is not None:
            return denied
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        try:
            identity.delete_role(role_id,actor)
        except IdentityNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except IdentityPolicyError as exc:
            return error("ROLE_POLICY",str(exc),409)
        return ok({"deleted":True,"role_id":role_id})

    @api.put("/identity/users/<username>/role")
    def assign_identity_global_role(username):
        denied=require_permission("users.manage",global_scope=True)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        role_id=str(payload.get("role_id",""))
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        if actor.strip().lower()==str(username or "").strip().lower():
            return error("FORBIDDEN","users cannot modify their own Global role",403)
        role=identity.get_role(role_id)
        if role is None or role["scope_type"]!="GLOBAL":
            return error("INVALID_ROLE","a Global role is required",400)
        actor_permissions=set(identity.permission_codes(actor))
        if not set(role["permissions"]).issubset(actor_permissions):
            return error("FORBIDDEN","you cannot assign permissions above your own Global authority",403)
        try:
            identity.assign_role(username=username,role_id=role_id,scope_type="GLOBAL",scope_id="*",actor=actor)
        except IdentityNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except (ValueError,IdentityPolicyError) as exc:
            return error("ROLE_POLICY",str(exc),409)
        return ok({"username":username,"role_id":role_id})

    @api.put("/identity/projects/<project_id>/users/<username>/role")
    def assign_identity_project_role(project_id,username):
        denied=require_permission("members.manage",project_id=project_id)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        role_id=str(payload.get("role_id",""))
        if membership_repository.get(username,project_id) is None:
            return error("NOT_FOUND","Project membership not found",404)
        role=identity.get_role(role_id)
        if role is None or role["scope_type"]!="PROJECT":
            return error("INVALID_ROLE","a Project role is required",400)
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        if actor.strip().lower()==str(username or "").strip().lower():
            return error("FORBIDDEN","users cannot modify their own Project role",403)
        actor_permissions=set(identity.permission_codes(actor,project_id))
        if not set(role["permissions"]).issubset(actor_permissions):
            return error("FORBIDDEN","you cannot assign permissions above your effective Project authority",403)
        try:
            current_membership=membership_repository.get(username,project_id)
            if current_membership is None:
                return error("NOT_FOUND","Project membership not found",404)
            if current_membership.role=="OWNER" and role["name"]!="OWNER":
                owner_count=sum(item.role=="OWNER" for item in membership_repository.list_for_project(project_id))
                if owner_count<=1:
                    return error("LAST_PROJECT_OWNER","the last Project Owner cannot be demoted",409)
            now=datetime.now(timezone.utc).isoformat()
            base_role=role["name"] if role["name"] in {"OWNER","ADMIN","OPERATOR","VIEWER"} else "VIEWER"
            with query.database.transaction(immediate=True) as connection:
                connection.execute(
                    "UPDATE project_memberships SET role=?,created_at=?,created_by=? WHERE username=? AND project_id=?",
                    (base_role,now,actor,username,project_id),
                )
                connection.execute(
                    """INSERT INTO role_assignments(username,role_id,scope_type,scope_id,created_at,created_by)
                       VALUES(?,?,'PROJECT',?,?,?)
                       ON CONFLICT(username,scope_type,scope_id) DO UPDATE SET
                         role_id=excluded.role_id,created_at=excluded.created_at,created_by=excluded.created_by""",
                    (username,role_id,project_id,now,actor),
                )
                connection.execute(
                    """INSERT INTO audit_events(audit_id,actor_username,action,resource_type,resource_id,details_json,occurred_at)
                       VALUES(?,?,?,?,?,?,?)""",
                    ("AUD-"+new_resource_id(),actor,"PROJECT_MEMBER_ROLE_CHANGED","PROJECT",project_id,
                     json.dumps({"username":username,"role_id":role_id},sort_keys=True),now),
                )
        except IdentityNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except (ValueError,IdentityPolicyError) as exc:
            return error("ROLE_POLICY",str(exc),409)
        return ok({"username":username,"project_id":project_id,"role_id":role_id})

    @api.get("/identity/audit")
    def identity_audit():
        denied=require_permission("audit.read",global_scope=True)
        if denied is not None:
            return denied
        try:
            limit=int(request.args.get("limit","100"))
        except ValueError:
            return error("INVALID_REQUEST","limit must be an integer",400)
        return ok({"items":identity.list_audit(limit=limit,resource_type=request.args.get("resource_type"))})

    # ---- Organization / Project / Lab ownership APIs (Stage B / P08) ----
    def project_role_id(username,project_id):
        with query.database.connection() as connection:
            row=connection.execute(
                """SELECT role_id FROM role_assignments
                   WHERE username=? AND scope_type='PROJECT' AND scope_id=?""",
                (username,project_id),
            ).fetchone()
        return row["role_id"] if row else None

    def serialize_organization(item):
        return {
            "organization_id":item.organization_id,"slug":item.slug,"name":item.name,
            "status":item.status.value,"created_at":item.created_at.isoformat(),
            "updated_at":item.updated_at.isoformat(),
        }

    def serialize_project(item):
        governance_mode="STANDARD"
        with query.database.connection() as conn:
            row=conn.execute("SELECT governance_mode FROM projects WHERE project_id=?",(item.project_id,)).fetchone()
            if row is not None and row["governance_mode"]:
                governance_mode=str(row["governance_mode"]).upper()
        return {
            "project_id":item.project_id,"organization_id":item.organization_id,
            "slug":item.slug,"name":item.name,"status":item.status.value,
            "governance_mode":governance_mode,
            "created_at":item.created_at.isoformat(),"updated_at":item.updated_at.isoformat(),
        }

    def serialize_lab(item):
        extra={
            "runtime_state":"DRAFT","last_health_checked_at":None,
            "last_health_summary":None,"provision_profile":None,"controller_version":None,
        }
        with query.database.connection() as conn:
            row=conn.execute(
                """SELECT runtime_state,last_health_checked_at,last_health_summary,
                          provision_profile,controller_version
                   FROM labs WHERE lab_id=?""",
                (item.lab_id,),
            ).fetchone()
            if row is not None:
                extra["runtime_state"]=row["runtime_state"] or "DRAFT"
                extra["last_health_checked_at"]=row["last_health_checked_at"]
                if row["last_health_summary"]:
                    try:
                        extra["last_health_summary"]=json.loads(row["last_health_summary"])
                    except Exception:
                        extra["last_health_summary"]={"raw":row["last_health_summary"]}
                extra["provision_profile"]=row["provision_profile"]
                extra["controller_version"]=row["controller_version"]
        return {
            "lab_id":item.lab_id,"project_id":item.project_id,"name":item.name,
            "provider_id":item.provider_id,"topology_version":item.topology_version,
            "status":item.status.value,**extra,
            "created_at":item.created_at.isoformat(),
            "updated_at":item.updated_at.isoformat(),
        }

    @api.get("/workspace/organizations")
    def workspace_organizations():
        denied=require("view",global_scope=True)
        if denied is not None:
            return denied
        raw=session.get("netregress_user") or {}
        wildcard=session.get("netregress_user") is None or tuple(raw.get("projects",()))==("*",)
        items=organization_repository.list()
        if not wildcard and "organizations.manage" not in identity.permission_codes(str(raw.get("username",""))):
            allowed=set(identity.project_ids_for_user(str(raw.get("username",""))))
            visible={
                project.organization_id for project_id in allowed
                if (project:=project_repository.get(project_id)) is not None
            }
            items=[item for item in items if item.organization_id in visible]
        return ok({"items":[serialize_organization(item) for item in items]})

    @api.post("/workspace/organizations")
    def create_workspace_organization():
        denied=require_permission("organizations.manage",global_scope=True)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        try:
            now=datetime.now(timezone.utc)
            item=Organization(
                new_resource_id(),str(payload.get("slug","")).strip().lower(),
                str(payload.get("name","")).strip(),now,now,
            )
            organization_repository.save(item)
        except (ValueError,ResourceValidationError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except RepositoryConflictError as exc:
            return error("RESOURCE_CONFLICT",str(exc),409)
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        identity.record_audit(actor,"ORGANIZATION_CREATED","ORGANIZATION",item.organization_id,{"slug":item.slug})
        return ok(serialize_organization(item)),201

    @api.patch("/workspace/organizations/<organization_id>")
    def update_workspace_organization(organization_id):
        denied=require_permission("organizations.manage",global_scope=True)
        if denied is not None:
            return denied
        item=organization_repository.get(organization_id)
        if item is None:
            return error("NOT_FOUND","Organization not found",404)
        payload=request.get_json(silent=True) or {}
        cascade=bool(payload.get("cascade"))
        try:
            next_status=ResourceStatus(str(payload.get("status",item.status.value)).upper())
            updated=Organization(
                item.organization_id,
                str(payload.get("slug",item.slug)).strip().lower(),
                str(payload.get("name",item.name)).strip(),
                item.created_at,datetime.now(timezone.utc),
                next_status,
            )
            actor=str((session.get("netregress_user") or {}).get("username","local"))
            if item.status!=ResourceStatus.ARCHIVED and next_status==ResourceStatus.ARCHIVED:
                now_iso=updated.updated_at.isoformat()
                with query.database.transaction(immediate=True) as connection:
                    active_run=connection.execute(
                        """SELECT r.run_id FROM runs r
                           JOIN labs l ON l.lab_id=r.lab_id
                           JOIN projects p ON p.project_id=l.project_id
                           WHERE p.organization_id=? AND r.lifecycle IN ('STARTING','RUNNING')
                           LIMIT 1""",
                        (organization_id,),
                    ).fetchone()
                    if active_run is not None:
                        return error("ACTIVE_WORKLOAD_CONFLICT","Cannot archive Organization while a validation Run is active",409)
                    active_pipe=connection.execute(
                        """SELECT e.execution_id FROM pipeline_executions e
                           JOIN projects p ON p.project_id=e.project_id
                           WHERE p.organization_id=? AND e.status IN ('QUEUED','RUNNING','CANCELLING')
                           LIMIT 1""",
                        (organization_id,),
                    ).fetchone()
                    if active_pipe is not None:
                        return error("ACTIVE_WORKLOAD_CONFLICT","Cannot archive Organization while a pipeline execution is queued or running",409)
                    active_projects=connection.execute(
                        "SELECT project_id FROM projects WHERE organization_id=? AND status='ACTIVE' LIMIT 1",
                        (organization_id,),
                    ).fetchone()
                    if active_projects is not None and not cascade:
                        return error("RESOURCE_CONFLICT","Organization still has active Projects; archive them first or set cascade=true",409)
                    if cascade:
                        project_ids=[
                            row["project_id"] for row in connection.execute(
                                "SELECT project_id FROM projects WHERE organization_id=?", (organization_id,)
                            ).fetchall()
                        ]
                        for pid in project_ids:
                            connection.execute(
                                "UPDATE devices SET status='ARCHIVED',updated_at=?,updated_by=? WHERE project_id=? AND status='ACTIVE'",
                                (now_iso,actor,pid),
                            )
                            connection.execute(
                                "UPDATE topology_profiles SET status='ARCHIVED',updated_at=?,updated_by=? WHERE project_id=? AND status='ACTIVE'",
                                (now_iso,actor,pid),
                            )
                            connection.execute(
                                "UPDATE labs SET status='ARCHIVED',updated_at=? WHERE project_id=? AND status='ACTIVE'",
                                (now_iso,pid),
                            )
                        connection.execute(
                            "UPDATE projects SET status='ARCHIVED',updated_at=? WHERE organization_id=? AND status='ACTIVE'",
                            (now_iso,organization_id),
                        )
                    connection.execute(
                        "UPDATE organizations SET slug=?,name=?,status=?,updated_at=? WHERE organization_id=?",
                        (updated.slug,updated.name,updated.status.value,now_iso,organization_id),
                    )
            else:
                organization_repository.update(updated)
        except (ValueError,ResourceValidationError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except RepositoryConflictError as exc:
            return error("RESOURCE_CONFLICT",str(exc),409)
        identity.record_audit(actor,"ORGANIZATION_UPDATED","ORGANIZATION",organization_id,{"status":updated.status.value,"cascade":cascade})
        return ok(serialize_organization(updated))

    @api.get("/workspace/projects")
    def workspace_projects():
        denied=require("view",global_scope=True)
        if denied is not None:
            return denied
        raw=session.get("netregress_user") or {}
        wildcard=session.get("netregress_user") is None or tuple(raw.get("projects",()))==("*",)
        if wildcard:
            items=[]
            for organization in organization_repository.list():
                items.extend(project_repository.list_for_organization(organization.organization_id))
        else:
            items=[
                project_repository.get(project_id)
                for project_id in identity.project_ids_for_user(str(raw.get("username","")))
            ]
            items=[item for item in items if item is not None]
        organization_id=request.args.get("organization_id")
        if organization_id:
            items=[item for item in items if item.organization_id==organization_id]
        return ok({"items":[serialize_project(item) for item in items]})

    @api.post("/workspace/projects")
    def create_workspace_project():
        denied=require_permission("projects.manage",global_scope=True)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        organization_id=str(payload.get("organization_id","")).strip()
        organization=organization_repository.get(organization_id)
        if organization is None:
            return error("NOT_FOUND","Organization not found",404)
        if organization.status!=ResourceStatus.ACTIVE:
            return error("ORGANIZATION_ARCHIVED","Projects can only be created in an active Organization",409)
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        now=datetime.now(timezone.utc)
        try:
            item=Project(
                new_resource_id(),organization_id,
                str(payload.get("slug","")).strip().lower(),
                str(payload.get("name","")).strip(),now,now,
            )
            with query.database.transaction(immediate=True) as connection:
                connection.execute(
                    """INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at)
                       VALUES(?,?,?,?,?,?,?)""",
                    (item.project_id,item.organization_id,item.slug,item.name,item.status.value,now.isoformat(),now.isoformat()),
                )
                connection.execute(
                    """INSERT INTO project_memberships(username,project_id,role,created_at,created_by)
                       VALUES(?,?,'OWNER',?,?)""",
                    (actor,item.project_id,now.isoformat(),actor),
                )
                connection.execute(
                    """INSERT INTO role_assignments(username,role_id,scope_type,scope_id,created_at,created_by)
                       VALUES(?,?,'PROJECT',?,?,?)""",
                    (actor,"project_owner",item.project_id,now.isoformat(),actor),
                )
        except (ValueError,ResourceValidationError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except Exception as exc:
            if "UNIQUE constraint failed" in str(exc) or "FOREIGN KEY constraint failed" in str(exc):
                return error("RESOURCE_CONFLICT","Project slug or parent relationship conflicts with existing data",409)
            return error("INTERNAL_ERROR","Project creation failed",500,{"type":type(exc).__name__})
        identity.record_audit(actor,"PROJECT_CREATED","PROJECT",item.project_id,{"organization_id":organization_id})
        return ok(serialize_project(item)),201

    @api.get("/workspace/projects/<project_id>")
    def workspace_project_detail(project_id):
        denied=require("view",project_id=project_id)
        if denied is not None:
            return denied
        item=project_repository.get(project_id)
        if item is None:
            return error("NOT_FOUND","Project not found",404)
        return ok({
            "project":serialize_project(item),
            "organization":serialize_organization(organization_repository.get(item.organization_id)),
            "labs":[serialize_lab(lab) for lab in lab_repository.list_for_project(project_id)],
        })

    @api.patch("/workspace/projects/<project_id>")
    def update_workspace_project(project_id):
        denied=require_permission("projects.manage",project_id=project_id)
        if denied is not None:
            return denied
        item=project_repository.get(project_id)
        if item is None:
            return error("NOT_FOUND","Project not found",404)
        payload=request.get_json(silent=True) or {}
        cascade=bool(payload.get("cascade"))
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        try:
            next_status=ResourceStatus(str(payload.get("status",item.status.value)).upper())
            updated=Project(
                item.project_id,item.organization_id,
                str(payload.get("slug",item.slug)).strip().lower(),
                str(payload.get("name",item.name)).strip(),
                item.created_at,datetime.now(timezone.utc),
                next_status,
            )
            if next_status==ResourceStatus.ACTIVE:
                parent_org=organization_repository.get(item.organization_id)
                if parent_org is None or parent_org.status!=ResourceStatus.ACTIVE:
                    return error("ORGANIZATION_ARCHIVED","Cannot activate Project while its parent Organization is archived",409)
            if item.status!=ResourceStatus.ARCHIVED and next_status==ResourceStatus.ARCHIVED:
                now_iso=updated.updated_at.isoformat()
                with query.database.transaction(immediate=True) as connection:
                    active_run=connection.execute(
                        """SELECT r.run_id FROM runs r
                           JOIN labs l ON l.lab_id=r.lab_id
                           WHERE l.project_id=? AND r.lifecycle IN ('STARTING','RUNNING')
                           LIMIT 1""",
                        (project_id,),
                    ).fetchone()
                    if active_run is not None:
                        return error("ACTIVE_WORKLOAD_CONFLICT","Cannot archive Project while a validation Run is active",409)
                    active_pipe=connection.execute(
                        """SELECT execution_id FROM pipeline_executions
                           WHERE project_id=? AND status IN ('QUEUED','RUNNING','CANCELLING')
                           LIMIT 1""",
                        (project_id,),
                    ).fetchone()
                    if active_pipe is not None:
                        return error("ACTIVE_WORKLOAD_CONFLICT","Cannot archive Project while a pipeline execution is queued or running",409)
                    active_child=connection.execute(
                        """SELECT 1 FROM labs WHERE project_id=? AND status='ACTIVE'
                           UNION ALL SELECT 1 FROM devices WHERE project_id=? AND status='ACTIVE'
                           UNION ALL SELECT 1 FROM topology_profiles WHERE project_id=? AND status='ACTIVE'
                           LIMIT 1""",
                        (project_id,project_id,project_id),
                    ).fetchone()
                    if active_child is not None and not cascade:
                        return error("RESOURCE_CONFLICT","Project still has active Labs, devices or topologies; archive them first or set cascade=true",409)
                    if cascade:
                        connection.execute(
                            "UPDATE devices SET status='ARCHIVED',updated_at=?,updated_by=? WHERE project_id=? AND status='ACTIVE'",
                            (now_iso,actor,project_id),
                        )
                        connection.execute(
                            "UPDATE topology_profiles SET status='ARCHIVED',updated_at=?,updated_by=? WHERE project_id=? AND status='ACTIVE'",
                            (now_iso,actor,project_id),
                        )
                        connection.execute(
                            "UPDATE labs SET status='ARCHIVED',updated_at=? WHERE project_id=? AND status='ACTIVE'",
                            (now_iso,project_id),
                        )
                    connection.execute(
                        "UPDATE projects SET organization_id=?,slug=?,name=?,status=?,updated_at=? WHERE project_id=?",
                        (updated.organization_id,updated.slug,updated.name,updated.status.value,now_iso,project_id),
                    )
            else:
                project_repository.update(updated)
        except (ValueError,ResourceValidationError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except RepositoryConflictError as exc:
            return error("RESOURCE_CONFLICT",str(exc),409)
        identity.record_audit(actor,"PROJECT_UPDATED","PROJECT",project_id,{"status":updated.status.value,"cascade":cascade})
        return ok(serialize_project(updated))

    @api.get("/workspace/projects/<project_id>/labs")
    def workspace_labs(project_id):
        denied=require("view",project_id=project_id)
        if denied is not None:
            return denied
        return ok({"items":[serialize_lab(item) for item in lab_repository.list_for_project(project_id)]})

    @api.post("/workspace/projects/<project_id>/labs")
    def create_workspace_lab(project_id):
        denied=require_permission("labs.manage",project_id=project_id)
        if denied is not None:
            return denied
        project=project_repository.get(project_id)
        if project is None:
            return error("NOT_FOUND","Project not found",404)
        parent_org=organization_repository.get(project.organization_id)
        if parent_org is None or parent_org.status!=ResourceStatus.ACTIVE or project.status!=ResourceStatus.ACTIVE:
            return error("PROJECT_ARCHIVED","Labs can only be created inside an active Project and Organization",409)
        payload=request.get_json(silent=True) or {}
        now=datetime.now(timezone.utc)
        try:
            item=Lab(
                new_resource_id(),project_id,
                str(payload.get("name","")).strip(),
                str(payload.get("provider_id","")).strip(),
                now,now,
            )
            lab_repository.save(item)
        except (ValueError,ResourceValidationError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except RepositoryConflictError as exc:
            return error("RESOURCE_CONFLICT",str(exc),409)
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        identity.record_audit(actor,"LAB_CREATED","LAB",item.lab_id,{"project_id":project_id})
        return ok(serialize_lab(item)),201

    @api.patch("/workspace/labs/<lab_id>")
    def update_workspace_lab(lab_id):
        item=lab_repository.get(lab_id)
        if item is None:
            return error("NOT_FOUND","Lab not found",404)
        denied=require_permission("labs.manage",project_id=item.project_id)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        cascade=bool(payload.get("cascade"))
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        try:
            next_status=ResourceStatus(str(payload.get("status",item.status.value)).upper())
            updated=Lab(
                item.lab_id,item.project_id,
                str(payload.get("name",item.name)).strip(),
                str(payload.get("provider_id",item.provider_id)).strip(),
                item.created_at,datetime.now(timezone.utc),
                int(payload.get("topology_version",item.topology_version)),
                next_status,
            )
            if next_status==ResourceStatus.ACTIVE:
                parent_project=project_repository.get(item.project_id)
                parent_org=organization_repository.get(parent_project.organization_id) if parent_project else None
                if parent_project is None or parent_project.status!=ResourceStatus.ACTIVE or parent_org is None or parent_org.status!=ResourceStatus.ACTIVE:
                    return error("PROJECT_ARCHIVED","Cannot activate Lab while its parent Project or Organization is archived",409)
            if item.status!=ResourceStatus.ARCHIVED and next_status==ResourceStatus.ARCHIVED:
                now_iso=updated.updated_at.isoformat()
                with query.database.transaction(immediate=True) as connection:
                    active_run=connection.execute(
                        "SELECT run_id FROM runs WHERE lab_id=? AND lifecycle IN ('STARTING','RUNNING') LIMIT 1",
                        (lab_id,),
                    ).fetchone()
                    if active_run is not None:
                        return error("ACTIVE_WORKLOAD_CONFLICT","Cannot archive Lab while a validation Run is active",409)
                    active_pipe=connection.execute(
                        "SELECT execution_id FROM pipeline_executions WHERE lab_id=? AND status IN ('QUEUED','RUNNING','CANCELLING') LIMIT 1",
                        (lab_id,),
                    ).fetchone()
                    if active_pipe is not None:
                        return error("ACTIVE_WORKLOAD_CONFLICT","Cannot archive Lab while a pipeline execution is queued or running",409)
                    active_child=connection.execute(
                        """SELECT 1 FROM devices WHERE lab_id=? AND status='ACTIVE'
                           UNION ALL SELECT 1 FROM topology_profiles WHERE lab_id=? AND status='ACTIVE'
                           LIMIT 1""",
                        (lab_id,lab_id),
                    ).fetchone()
                    if active_child is not None and not cascade:
                        return error("RESOURCE_CONFLICT","Lab still has active Devices or Lab topology profiles; archive them first or set cascade=true",409)
                    if cascade:
                        connection.execute(
                            "UPDATE devices SET status='ARCHIVED',updated_at=?,updated_by=? WHERE lab_id=? AND status='ACTIVE'",
                            (now_iso,actor,lab_id),
                        )
                        connection.execute(
                            "UPDATE topology_profiles SET status='ARCHIVED',updated_at=?,updated_by=? WHERE lab_id=? AND status='ACTIVE'",
                            (now_iso,actor,lab_id),
                        )
                    connection.execute(
                        "UPDATE labs SET project_id=?,name=?,provider_id=?,topology_version=?,status=?,updated_at=? WHERE lab_id=?",
                        (updated.project_id,updated.name,updated.provider_id,updated.topology_version,updated.status.value,now_iso,lab_id),
                    )
            else:
                lab_repository.update(updated)
        except (ValueError,TypeError,ResourceValidationError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except RepositoryConflictError as exc:
            return error("RESOURCE_CONFLICT",str(exc),409)
        identity.record_audit(actor,"LAB_UPDATED","LAB",lab_id,{"project_id":item.project_id,"status":updated.status.value,"cascade":cascade})
        return ok(serialize_lab(updated))

    @api.get("/workspace/projects/<project_id>/members")
    def workspace_project_members(project_id):
        denied=require("view",project_id=project_id)
        if denied is not None:
            return denied
        return ok({"items":[{
            "username":item.username,"project_id":item.project_id,"role":item.role,
            "created_at":item.created_at.isoformat(),"created_by":item.created_by,
            "role_id":project_role_id(item.username,project_id),
        } for item in membership_repository.list_for_project(project_id)]})

    @api.post("/workspace/projects/<project_id>/members")
    def add_workspace_project_member(project_id):
        denied=require_permission("members.manage",project_id=project_id)
        if denied is not None:
            return denied
        project=project_repository.get(project_id)
        if project is None:
            return error("NOT_FOUND","Project not found",404)
        parent_org=organization_repository.get(project.organization_id)
        if project.status!=ResourceStatus.ACTIVE or parent_org is None or parent_org.status!=ResourceStatus.ACTIVE:
            return error("PROJECT_ARCHIVED","Members cannot be assigned to an archived Project or Organization",409)
        payload=request.get_json(silent=True) or {}
        username=str(payload.get("username","")).strip()
        role_id=str(payload.get("role_id","")).strip()
        role_name=str(payload.get("role","VIEWER")).upper()
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        if actor.strip().lower()==username.lower():
            return error("FORBIDDEN","users cannot add or alter their own Project membership",403)
        user=identity.get_user(username)
        if user is None:
            return error("UNKNOWN_USER","Invite the account before assigning Project membership",404)
        if user["status"] not in {"ACTIVE","INVITED"}:
            return error("ACCOUNT_INACTIVE","Only active or invited accounts may be assigned",409)
        if role_id:
            role=identity.get_role(role_id)
            if role is None or role["scope_type"]!="PROJECT":
                return error("INVALID_ROLE","a Project role is required",400)
        else:
            if role_name not in {"OWNER","ADMIN","OPERATOR","VIEWER"}:
                return error("INVALID_ROLE","unsupported built-in Project role",400)
            role_id="project_"+role_name.lower()
            role=identity.get_role(role_id)
        actor_permissions=set(identity.permission_codes(actor,project_id))
        if not set(role["permissions"]).issubset(actor_permissions):
            return error("FORBIDDEN","you cannot grant permissions above your effective Project authority",403)
        # The legacy membership CHECK constraint remains stable. A custom role
        # uses VIEWER as its conservative compatibility label; role_assignments
        # is the effective permission source.
        membership_role=role["name"] if role["name"] in {"OWNER","ADMIN","OPERATOR","VIEWER"} else "VIEWER"
        now=datetime.now(timezone.utc)
        try:
            with query.database.transaction(immediate=True) as connection:
                connection.execute(
                    """INSERT INTO project_memberships(username,project_id,role,created_at,created_by)
                       VALUES(?,?,?,?,?)""",
                    (username,project_id,membership_role,now.isoformat(),actor),
                )
                connection.execute(
                    """INSERT INTO role_assignments(username,role_id,scope_type,scope_id,created_at,created_by)
                       VALUES(?,?,'PROJECT',?,?,?)
                       ON CONFLICT(username,scope_type,scope_id) DO UPDATE SET
                         role_id=excluded.role_id,created_at=excluded.created_at,created_by=excluded.created_by""",
                    (username,role_id,project_id,now.isoformat(),actor),
                )
                connection.execute(
                    """INSERT INTO audit_events(audit_id,actor_username,action,resource_type,resource_id,details_json,occurred_at)
                       VALUES(?,?,?,?,?,?,?)""",
                    ("AUD-"+new_resource_id(),actor,"PROJECT_MEMBER_ASSIGNED","PROJECT",project_id,
                     json.dumps({"username":username,"role_id":role_id},sort_keys=True),now.isoformat()),
                )
        except Exception as exc:
            if "UNIQUE constraint failed" in str(exc):
                return error("MEMBERSHIP_EXISTS","user already has membership in this Project",409)
            if "FOREIGN KEY constraint failed" in str(exc):
                return error("NOT_FOUND","Project or role no longer exists",404)
            return error("INTERNAL_ERROR","Project membership assignment failed",500,{"type":type(exc).__name__})
        return ok({"username":username,"project_id":project_id,"role_id":role_id,"role":membership_role}),201

    @api.delete("/workspace/projects/<project_id>/members/<username>")
    def remove_workspace_project_member(project_id,username):
        denied=require_permission("members.manage",project_id=project_id)
        if denied is not None:
            return denied
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        if actor.strip().lower()==str(username or "").strip().lower():
            return error("FORBIDDEN","users cannot revoke their own Project membership",403)
        memberships=membership_repository.list_for_project(project_id)
        target=next((item for item in memberships if item.username==username),None)
        if target is None:
            return error("NOT_FOUND","Project membership not found",404)
        if target.role=="OWNER" and sum(item.role=="OWNER" for item in memberships)<=1:
            return error("LAST_PROJECT_OWNER","the last Project Owner cannot be removed",409)
        now=datetime.now(timezone.utc).isoformat()
        with query.database.transaction(immediate=True) as connection:
            connection.execute(
                "DELETE FROM project_memberships WHERE username=? AND project_id=?",
                (username,project_id),
            )
            connection.execute(
                "DELETE FROM role_assignments WHERE username=? AND scope_type='PROJECT' AND scope_id=?",
                (username,project_id),
            )
            connection.execute(
                """INSERT INTO audit_events(audit_id,actor_username,action,resource_type,resource_id,details_json,occurred_at)
                   VALUES(?,?,?,?,?,?,?)""",
                ("AUD-"+new_resource_id(),str((session.get("netregress_user") or {}).get("username","local")),
                 "PROJECT_MEMBER_REVOKED","PROJECT",project_id,
                 json.dumps({"username":username},sort_keys=True),now),
            )
        return ok({"removed":True,"username":username,"project_id":project_id})

    def _credential_actor() -> str:
        return str((session.get("netregress_user") or {}).get("username","local"))

    def _credential_ssh_verifier(record, secret):
        credential_type=record.get("credential_type")
        if credential_type not in {"SSH_PASSWORD","SSH_PRIVATE_KEY"}:
            return "UNAVAILABLE","This credential type has no configured protocol verification adapter."
        try:
            ref=str(record.get("device_id") or "").strip()
            managed_dev=device_inventory.get(ref) if ref else None
            yaml_devices=load_devices()
            device=(yaml_devices.get(str(managed_dev.get("device_key") or "")) if managed_dev is not None else yaml_devices.get(ref))
            if not isinstance(device,dict) and managed_dev is not None and managed_dev.get("host"):
                device={"host":managed_dev.get("host"),"port":managed_dev.get("port") or 22,"username":record.get("username")}
            if not isinstance(device,dict):
                return "UNAVAILABLE","The selected device is not present in the configured device inventory."
            host=str(device.get("host","")).strip()
            username=str(record.get("username") or device.get("username") or "").strip()
            port=int(device.get("port",22))
            if not host or not username or not 1 <= port <= 65535:
                return "UNAVAILABLE","The selected device is missing its host, username or valid SSH port."
            import io
            import paramiko
            pkey=None
            password=None
            if credential_type=="SSH_PASSWORD":
                password=secret
            else:
                key_classes=[
                    getattr(paramiko,"Ed25519Key",None),
                    getattr(paramiko,"ECDSAKey",None),
                    getattr(paramiko,"RSAKey",None),
                    getattr(paramiko,"DSSKey",None),
                ]
                for key_class in key_classes:
                    if key_class is None:
                        continue
                    try:
                        pkey=key_class.from_private_key(io.StringIO(secret))
                        break
                    except Exception:
                        continue
                if pkey is None:
                    return "FAILED","The stored private key could not be parsed; encrypted keys are not supported by this verifier."
            client=paramiko.SSHClient()
            client.load_system_host_keys()
            client.set_missing_host_key_policy(paramiko.RejectPolicy())
            try:
                client.connect(
                    hostname=host,port=port,username=username,password=password,pkey=pkey,
                    allow_agent=False,look_for_keys=False,timeout=6,auth_timeout=6,banner_timeout=6,
                )
                _stdin,stdout,_stderr=client.exec_command("true",timeout=6)
                exit_code=stdout.channel.recv_exit_status()
                if exit_code==0:
                    return "VERIFIED","SSH authentication and the harmless read-only health probe succeeded."
                return "FAILED","SSH connected, but the read-only health probe returned a non-zero status."
            finally:
                client.close()
        except Exception as exc:
            return "FAILED","SSH verification failed ("+type(exc).__name__+"); check reachability, credentials and trusted host keys."


    @api.get("/devices")
    def list_managed_devices():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id:
            return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("devices.read",project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND","Project not found",404)
        lab_id=str(request.args.get("lab_id","")).strip() or None
        status=str(request.args.get("status","ACTIVE")).strip().upper() or None
        if lab_id:
            lab=lab_repository.get(lab_id)
            if lab is None or lab.project_id!=project_id:
                return error("NOT_FOUND","Lab not found in this Project",404)
        if status not in {None,"ACTIVE","ARCHIVED"}:
            return error("INVALID_REQUEST","status must be ACTIVE or ARCHIVED",400)
        return ok({"items":device_inventory.list(project_id,lab_id=lab_id,status=status)})

    @api.post("/devices")
    def create_managed_device():
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict):
            return error("INVALID_REQUEST","device payload must be a JSON object",400)
        project_id=str(payload.get("project_id","")).strip()
        denied=require_permission("devices.manage",project_id=project_id)
        if denied is not None:
            return denied
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/devices",payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            item=device_inventory.create(
                payload,actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except DeviceInventoryNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except DeviceInventoryError as exc:
            return error("INVALID_DEVICE",str(exc),400)
        idempotency_store_response("/api/v1/devices",key,request_hash,item,201)
        return ok(item),201

    @api.get("/devices/<device_id>")
    def get_managed_device(device_id):
        item=device_inventory.get(device_id)
        if item is None:
            return error("NOT_FOUND","Device not found",404)
        denied=require_permission("devices.read",project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok(item)

    @api.get("/devices/<device_id>/observations")
    def list_device_observations(device_id):
        device = device_inventory.get(device_id)
        if device is None:
            return error("NOT_FOUND", "Device not found", 404)
        denied = require_permission("devices.read", project_id=device["project_id"])
        if denied is not None:
            return denied
        try:
            limit = int(request.args.get("limit", "50"))
            items = device_observations.list_for_device(device_id, limit=limit)
        except (ValueError, DeviceObservationError) as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        return ok({"items": items})

    @api.post("/devices/<device_id>/observations")
    def capture_device_observation(device_id):
        device = device_inventory.get(device_id)
        if device is None:
            return error("NOT_FOUND", "Device not found", 404)
        denied = require_permission("devices.operate", project_id=device["project_id"])
        if denied is not None:
            return denied
        if device["status"] != "ACTIVE":
            return error("DEVICE_ARCHIVED", "Archived Devices cannot be observed", 409)
        capabilities = device.get("capabilities") or {}
        if capabilities.get("supports_ssh") is False:
            return error("DEVICE_SSH_UNSUPPORTED", "The managed Device does not declare SSH capability", 409)
        credential_id = device.get("credential_id")
        if not credential_id:
            return error("DEVICE_CREDENTIAL_REQUIRED", "Link an active same-device SSH_PASSWORD credential before collecting observations", 409)
        credential = credential_vault.get(credential_id)
        if (
            credential is None or credential["project_id"] != device["project_id"]
            or credential["device_id"] != device_id or credential["status"] != "ACTIVE"
            or credential["credential_type"] != "SSH_PASSWORD"
        ):
            return error("DEVICE_CREDENTIAL_UNAVAILABLE", "Observation requires an active same-device SSH_PASSWORD credential", 409)
        scope = "/api/v1/devices/" + device_id + "/observations"
        idem_payload = {"device_id": device_id, "operation": "capture-readonly-interface-counters"}
        key, request_hash, cached, security_error = idempotency_preflight(scope, idem_payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        actor = str((session.get("netregress_user") or {}).get("username", "local"))

        def collect(metadata, secret):
            username = metadata.get("username") or device.get("username")
            if not isinstance(username, str) or not username.strip():
                raise DeviceObservationError("the managed SSH credential has no username")
            transport = ParamikoExecRunner(SSHConnectionSpec(
                target=device_id, host=device["host"], port=int(device["port"]),
                username=username, password=secret,
            ))
            runner = SecureCommandRunner(
                transport, security_policy=CommandSecurityPolicy.default(),
            )
            try:
                return device_observations.capture(device, runner, actor=actor)
            finally:
                transport.close()

        try:
            snapshot = credential_vault.use_secret(
                credential_id, project_id=device["project_id"], device_id=device_id,
                credential_type="SSH_PASSWORD", actor=actor,
                purpose="device.network_observation", consumer=collect,
            )
        except CredentialVaultNotFound as exc:
            return error("DEVICE_CREDENTIAL_UNAVAILABLE", str(exc), 409)
        except CredentialVaultPolicyError as exc:
            return error("DEVICE_CREDENTIAL_FORBIDDEN", str(exc), 403)
        except CredentialVaultError as exc:
            return error("DEVICE_CREDENTIAL_UNAVAILABLE", str(exc), 409)
        except DeviceObservationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except DeviceObservationError as exc:
            return error("DEVICE_OBSERVATION_FAILED", str(exc), 502)
        idempotency_store_response(scope, key, request_hash, snapshot, 201)
        return ok(snapshot), 201

    @api.get("/devices/<device_id>/capability-reports")
    def list_device_capability_reports(device_id):
        device = device_inventory.get(device_id)
        if device is None:
            return error("NOT_FOUND", "Device not found", 404)
        denied = require_permission("devices.read", project_id=device["project_id"])
        if denied is not None:
            return denied
        return ok({"items": network_intent.list_capability_reports(device["project_id"], device_id=device_id)})

    @api.patch("/devices/<device_id>")
    def update_managed_device(device_id):
        item=device_inventory.get(device_id)
        if item is None:
            return error("NOT_FOUND","Device not found",404)
        denied=require_permission("devices.manage",project_id=item["project_id"])
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict):
            return error("INVALID_REQUEST","device update must be a JSON object",400)
        scope="/api/v1/devices/"+device_id
        key,request_hash,cached,security_error=idempotency_preflight(scope,payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            updated=device_inventory.update(
                device_id,payload,actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except DeviceInventoryNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except DeviceInventoryError as exc:
            return error("INVALID_DEVICE",str(exc),400)
        idempotency_store_response(scope,key,request_hash,updated,200)
        return ok(updated)

    @api.get("/credentials")
    def list_managed_credentials():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id:
            return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("credentials.read",project_id=project_id)
        if denied is not None:
            return denied
        device_id=str(request.args.get("device_id","")).strip() or None
        return ok({"items":credential_vault.list(project_id,device_id=device_id)})

    @api.post("/credentials")
    def create_managed_credential():
        payload=request.get_json(silent=True) or {}
        project_id=str(payload.get("project_id","")).strip()
        denied=require_permission("credentials.manage",project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND","Project not found",404)
        if not isinstance(payload.get("secret"),str):
            return error("INVALID_REQUEST","secret is required",400)
        target_device_id=str(payload.get("device_id") or "").strip()
        if not target_device_id:
            return error("INVALID_REQUEST","device_id is required",400)
        managed_device=device_inventory.get(target_device_id)
        if managed_device is None or managed_device["project_id"]!=project_id or managed_device["status"]!="ACTIVE":
            return error("NOT_FOUND","Active managed device not found in this Project",404)
        idem_payload={
            "project_id":project_id,"device_id":payload.get("device_id"),
            "label":payload.get("label"),"credential_type":payload.get("credential_type"),
            "username":payload.get("username"),
            "secret_sha256":hashlib.sha256(payload["secret"].encode("utf-8")).hexdigest(),
        }
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/credentials",idem_payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            item=credential_vault.create(
                project_id=project_id,device_id=payload.get("device_id"),
                label=payload.get("label"),credential_type=payload.get("credential_type"),
                username=payload.get("username"),secret=payload["secret"],actor=_credential_actor(),
            )
        except (ValueError,CredentialVaultPolicyError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except CredentialVaultNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except CredentialVaultError as exc:
            return error("CREDENTIAL_STORE_UNAVAILABLE",str(exc),503)
        idempotency_store_response("/api/v1/credentials",key,request_hash,item,201)
        return ok(item),201

    @api.post("/credentials/<credential_id>/rotate")
    def rotate_managed_credential(credential_id):
        item=credential_vault.get(credential_id)
        if item is None:
            return error("NOT_FOUND","Credential not found",404)
        denied=require_permission("credentials.manage",project_id=item["project_id"])
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        secret=payload.get("secret")
        if not isinstance(secret,str):
            return error("INVALID_REQUEST","secret is required",400)
        idem_payload={
            "credential_id":credential_id,
            "secret_sha256":hashlib.sha256(secret.encode("utf-8")).hexdigest(),
            "username":payload.get("username"),
        }
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/credentials/"+credential_id+"/rotate",idem_payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            updated=credential_vault.rotate(
                credential_id,secret=secret,username=payload.get("username"),actor=_credential_actor(),
            )
        except (ValueError,CredentialVaultPolicyError) as exc:
            return error("INVALID_REQUEST",str(exc),400)
        except CredentialVaultNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except CredentialVaultError as exc:
            return error("CREDENTIAL_ROTATION_FAILED",str(exc),409)
        idempotency_store_response("/api/v1/credentials/"+credential_id+"/rotate",key,request_hash,updated,200)
        return ok(updated)

    @api.post("/credentials/<credential_id>/verify")
    def verify_managed_credential(credential_id):
        item=credential_vault.get(credential_id)
        if item is None:
            return error("NOT_FOUND","Credential not found",404)
        denied=require_permission("credentials.verify",project_id=item["project_id"])
        if denied is not None:
            return denied
        idem_payload={"credential_id":credential_id,"operation":"verify"}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/credentials/"+credential_id+"/verify",idem_payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            result=credential_vault.verify(
                credential_id,actor=_credential_actor(),verifier=_credential_ssh_verifier,
            )
        except CredentialVaultNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except CredentialVaultPolicyError as exc:
            return error("INVALID_TRANSITION",str(exc),409)
        except CredentialVaultError as exc:
            return error("CREDENTIAL_VERIFICATION_FAILED",str(exc),409)
        idempotency_store_response("/api/v1/credentials/"+credential_id+"/verify",key,request_hash,result,200)
        return ok(result)

    @api.delete("/credentials/<credential_id>")
    def revoke_managed_credential(credential_id):
        item=credential_vault.get(credential_id)
        if item is None:
            return error("NOT_FOUND","Credential not found",404)
        denied=require_permission("credentials.manage",project_id=item["project_id"])
        if denied is not None:
            return denied
        idem_payload={"credential_id":credential_id,"operation":"revoke"}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/credentials/"+credential_id+"/revoke",idem_payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            result=credential_vault.revoke(credential_id,actor=_credential_actor())
        except CredentialVaultPolicyError as exc:
            return error("INVALID_TRANSITION",str(exc),409)
        except CredentialVaultError as exc:
            return error("CREDENTIAL_REVOCATION_FAILED",str(exc),409)
        idempotency_store_response("/api/v1/credentials/"+credential_id+"/revoke",key,request_hash,result,200)
        if not result["secret_deleted"]:
            result["warning"]="Credential is revoked, but the provider did not confirm deletion of the underlying secret."
        return ok(result)


    @api.get("/configuration/schemas")
    def list_configuration_schemas():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id:
            return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("configurations.read",project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND","Project not found",404)
        return ok({"items":configuration_schemas.list(project_id)})

    @api.post("/configuration/schemas")
    def register_configuration_schema():
        payload=request.get_json(silent=True) or {}
        project_id=str(payload.get("project_id","")).strip()
        denied=require_permission("configurations.manage",project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND","Project not found",404)
        try:
            definition=payload.get("definition")
            if not isinstance(definition,dict):
                raise ConfigurationSchemaError("definition must be a JSON schema object")
            canonical=json.dumps(definition,sort_keys=True,separators=(",",":"),ensure_ascii=False,allow_nan=False)
            idem_payload={
                "project_id":project_id,"schema_id":payload.get("schema_id"),
                "version":payload.get("version"),"name":payload.get("name"),
                "definition_sha256":hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
            }
            key,request_hash,cached,security_error=idempotency_preflight("/api/v1/configuration/schemas",idem_payload)
            if security_error is not None:
                return security_error
            if cached is not None:
                return jsonify(cached.response),cached.status_code
            item=configuration_schemas.register(
                project_id=project_id,schema_id=payload.get("schema_id"),
                version=payload.get("version"),name=payload.get("name"),
                definition=definition,
                actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except (ConfigurationSchemaError,TypeError,ValueError) as exc:
            return error("INVALID_CONFIGURATION_SCHEMA",str(exc),400)
        idempotency_store_response("/api/v1/configuration/schemas",key,request_hash,item,201)
        return ok(item),201


    def _configuration_actor() -> str:
        return str((session.get("netregress_user") or {}).get("username","local"))

    def _configuration_profile_permission(profile_id,permission):
        item=configuration_profiles.get_profile(profile_id)
        if item is None:
            return None,error("NOT_FOUND","Configuration profile not found",404)
        denied=require_permission(permission,project_id=item["project_id"])
        if denied is not None:
            return item,denied
        return item,None

    @api.get("/configuration/profiles")
    def list_configuration_profiles():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id:
            return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("configurations.read",project_id=project_id)
        if denied is not None: return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND","Project not found",404)
        return ok({"items":configuration_profiles.list_profiles(project_id)})

    @api.post("/configuration/profiles")
    def create_configuration_profile():
        payload=request.get_json(silent=True) or {}
        project_id=str(payload.get("project_id","")).strip()
        denied=require_permission("configurations.manage",project_id=project_id)
        if denied is not None: return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND","Project not found",404)
        scope_type=str(payload.get("scope_type","PROJECT")).upper()
        scope_id=str(payload.get("scope_id",project_id))
        if scope_type=="DEVICE" and not _device_accessible(project_id,scope_id):
            return error("NOT_FOUND","Device is not present in the configured device inventory",404)
        idem_payload={
            "project_id":project_id,"name":payload.get("name"),"description":payload.get("description"),
            "scope_type":scope_type,"scope_id":scope_id,"schema_record_id":payload.get("schema_record_id"),
        }
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/configuration/profiles",idem_payload)
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            item=configuration_profiles.create_profile(
                project_id=project_id,name=payload.get("name"),description=payload.get("description",""),
                scope_type=scope_type,scope_id=scope_id,schema_record_id=payload.get("schema_record_id"),
                actor=_configuration_actor(),device_exists=(scope_type=="DEVICE" and _device_accessible(project_id,scope_id)),
            )
        except ConfigurationProfileNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except (ConfigurationProfileError,ValueError) as exc: return error("INVALID_CONFIGURATION_PROFILE",str(exc),400)
        idempotency_store_response("/api/v1/configuration/profiles",key,request_hash,item,201)
        return ok(item),201

    @api.get("/configuration/profiles/<profile_id>/revisions")
    def list_configuration_revisions(profile_id):
        item,denied=_configuration_profile_permission(profile_id,"configurations.read")
        if denied is not None: return denied
        return ok({"items":configuration_profiles.list_revisions(profile_id)})

    @api.post("/configuration/profiles/<profile_id>/revisions")
    def create_configuration_revision(profile_id):
        item,denied=_configuration_profile_permission(profile_id,"configurations.manage")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        values=payload.get("values")
        if not isinstance(values,dict):
            return error("INVALID_REQUEST","values must be a JSON object",400)
        idem_payload={"profile_id":profile_id,"values":values,"provenance":payload.get("provenance")}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/configuration/profiles/"+profile_id+"/revisions",idem_payload)
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            revision=configuration_profiles.create_revision(
                profile_id,values=values,provenance=payload.get("provenance"),actor=_configuration_actor(),
            )
        except ConfigurationProfileNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except (ConfigurationProfileError,ConfigurationSchemaError,ValueError) as exc:
            return error("INVALID_CONFIGURATION",str(exc),400)
        idempotency_store_response("/api/v1/configuration/profiles/"+profile_id+"/revisions",key,request_hash,revision,201)
        return ok(revision),201

    @api.post("/configuration/profiles/<profile_id>/publish")
    def publish_configuration_revision(profile_id):
        item,denied=_configuration_profile_permission(profile_id,"configurations.publish")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        revision_id=str(payload.get("revision_id","")).strip()
        if not revision_id: return error("INVALID_REQUEST","revision_id is required",400)
        trace_id=change_orchestration.resolve_trace_id(request.headers.get("X-Request-Id"))
        try:
            impact=change_orchestration.preflight_config(profile_id,revision_id=revision_id,action="publish",trace_id=trace_id)
        except PreflightNotFoundError as exc: return error("NOT_FOUND",str(exc),404)
        except ChangeOrchestrationError as exc: return error(exc.code,exc.message,exc.status_code,exc.details)
        scope="/api/v1/configuration/profiles/"+profile_id+"/publish"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"revision_id":revision_id})
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            revision=change_orchestration.publish_configuration(
                profile_id,revision_id=revision_id,actor=_configuration_actor(),trace_id=trace_id,impact=impact,
            )
        except PreflightNotFoundError as exc: return error("NOT_FOUND",str(exc),404)
        except ChangeOrchestrationError as exc: return error(exc.code,exc.message,exc.status_code,exc.details)
        except ConfigurationProfileNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except ConfigurationProfileError as exc: return error("INVALID_TRANSITION",str(exc),409)
        idempotency_store_response(scope,key,request_hash,revision,200)
        return ok(revision)

    @api.post("/configuration/profiles/<profile_id>/rollback")
    def rollback_configuration_revision(profile_id):
        item,denied=_configuration_profile_permission(profile_id,"configurations.manage")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        source_id=str(payload.get("source_revision_id","")).strip()
        if not source_id: return error("INVALID_REQUEST","source_revision_id is required",400)
        scope="/api/v1/configuration/profiles/"+profile_id+"/rollback"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"source_revision_id":source_id})
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            revision=configuration_profiles.rollback(profile_id,source_id,actor=_configuration_actor())
        except ConfigurationProfileNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except (ConfigurationProfileError,ConfigurationSchemaError) as exc: return error("INVALID_ROLLBACK",str(exc),409)
        idempotency_store_response(scope,key,request_hash,revision,201)
        return ok(revision),201

    @api.post("/configuration/profiles/<profile_id>/apply")
    def assign_configuration_revision(profile_id):
        item,denied=_configuration_profile_permission(profile_id,"configurations.publish")
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        revision_id=str(payload.get("revision_id","")).strip()
        target_type=str(payload.get("target_type","")).strip().upper()
        target_id=str(payload.get("target_id","")).strip()
        if target_type=="DEVICE" and not _device_accessible(item["project_id"],target_id):
            return error("NOT_FOUND","Device is not present in the configured device inventory",404)
        scope="/api/v1/configuration/profiles/"+profile_id+"/apply"
        idem_payload={"revision_id":revision_id,"target_type":target_type,"target_id":target_id}
        key,request_hash,cached,security_error=idempotency_preflight(scope,idem_payload)
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            assignment=configuration_profiles.apply(
                profile_id,revision_id,target_type=target_type,target_id=target_id,actor=_configuration_actor(),
            )
        except ConfigurationProfileNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except ConfigurationProfileError as exc: return error("INVALID_ASSIGNMENT",str(exc),400)
        idempotency_store_response(scope,key,request_hash,assignment,200)
        return ok(assignment)

    @api.get("/configuration/assignments")
    def list_configuration_assignments():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id: return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("configurations.read",project_id=project_id)
        if denied is not None: return denied
        return ok({"items":configuration_profiles.list_assignments(project_id)})

    @api.post("/configuration/resolve")
    def resolve_effective_configuration():
        payload=request.get_json(silent=True) or {}
        project_id=str(payload.get("project_id","")).strip()
        denied=require_permission("configurations.read",project_id=project_id)
        if denied is not None: return denied
        lab_id=str(payload.get("lab_id","")).strip() or None
        device_id=str(payload.get("device_id","")).strip() or None
        if lab_id:
            lab=lab_repository.get(lab_id)
            if lab is None or lab.project_id!=project_id:
                return error("NOT_FOUND","Lab not found in this Project",404)
        if device_id and not _device_accessible(project_id,device_id):
            return error("NOT_FOUND","Device is not present in the configured device inventory",404)
        try:
            result=configuration_profiles.resolve(project_id,lab_id=lab_id,device_id=device_id)
        except (ValueError,ConfigurationProfileError) as exc:
            return error("CONFIGURATION_RESOLUTION_FAILED",str(exc),400)
        return ok(result)

    @api.post("/configuration/import-yaml")
    def import_configuration_yaml():
        payload=request.get_json(silent=True) or {}
        profile_id=str(payload.get("profile_id","")).strip()
        item,denied=_configuration_profile_permission(profile_id,"configurations.manage")
        if denied is not None: return denied
        raw_yaml=payload.get("yaml_text")
        if not isinstance(raw_yaml,str):
            return error("INVALID_REQUEST","yaml_text is required",400)
        scope="/api/v1/configuration/profiles/"+profile_id+"/import-yaml"
        idem_payload={"profile_id":profile_id,"yaml_sha256":hashlib.sha256(raw_yaml.encode("utf-8")).hexdigest()}
        key,request_hash,cached,security_error=idempotency_preflight(scope,idem_payload)
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            imported=ConfigurationProfileService.import_yaml(raw_yaml)
            revision=configuration_profiles.create_revision(
                profile_id,values=imported["values"],provenance=imported["provenance"],actor=_configuration_actor(),
            )
        except ConfigurationProfileNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except (ConfigurationProfileError,ConfigurationSchemaError,ValueError) as exc:
            return error("INVALID_YAML_CONFIGURATION",str(exc),400)
        idempotency_store_response(scope,key,request_hash,revision,201)
        return ok(revision),201


    @api.post("/configuration/profiles/<profile_id>/deploy-plan")
    def plan_configuration_deployment(profile_id):
        profile=configuration_profiles.get_profile(profile_id)
        if profile is None: return error("NOT_FOUND","Configuration profile not found",404)
        denied=require_permission("configurations.read",project_id=profile["project_id"])
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict): return error("INVALID_REQUEST","deployment plan must be a JSON object",400)
        try:
            plan=configuration_deployer.plan(
                profile_id,str(payload.get("revision_id","")).strip(),
                device_id=str(payload.get("device_id","")).strip(),
                ssh_credential_id=str(payload.get("ssh_credential_id","")).strip(),
                wifi_psk_credential_id=str(payload.get("wifi_psk_credential_id","")).strip(),
                actor=_configuration_actor(),
            )
        except ConfigurationDeploymentNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except ConfigurationDeploymentConflict as exc:
            return error("DEPLOYMENT_PLAN_BLOCKED",str(exc),409)
        except ConfigurationDeploymentError as exc:
            return error("DEPLOYMENT_PLAN_FAILED",str(exc),400)
        return ok({"plan":plan})

    @api.post("/configuration/profiles/<profile_id>/deploy")
    def deploy_configuration_revision(profile_id):
        profile=configuration_profiles.get_profile(profile_id)
        if profile is None: return error("NOT_FOUND","Configuration profile not found",404)
        denied=require_permission("configurations.deploy",project_id=profile["project_id"])
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict): return error("INVALID_REQUEST","deployment request must be a JSON object",400)
        revision_id=str(payload.get("revision_id","")).strip()
        device_id=str(payload.get("device_id","")).strip()
        ssh_credential_id=str(payload.get("ssh_credential_id","")).strip()
        wifi_psk_credential_id=str(payload.get("wifi_psk_credential_id","")).strip()
        expected_sha256=str(payload.get("expected_sha256","")).strip().lower()
        confirmed=payload.get("confirmed")
        change_request_id=str(payload.get("change_request_id","")).strip() or None
        if not all((revision_id,device_id,ssh_credential_id,wifi_psk_credential_id)) or len(expected_sha256)!=64:
            return error("INVALID_REQUEST","revision, Device, credential IDs and configuration hash are required",400)
        trace_id=change_orchestration.resolve_trace_id(request.headers.get("X-Request-Id"))
        try:
            change_orchestration.preflight_config(
                profile_id,revision_id=revision_id,action="deploy",device_id=device_id,trace_id=trace_id,
            )
        except PreflightNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except ChangeOrchestrationError as exc:
            return error(exc.code,exc.message,exc.status_code,exc.details)
        scope="/api/v1/configuration/profiles/"+profile_id+"/deploy"
        idem_payload={
            "profile_id":profile_id,"revision_id":revision_id,"device_id":device_id,
            "ssh_credential_id":ssh_credential_id,"wifi_psk_credential_id":wifi_psk_credential_id,
            "expected_sha256":expected_sha256,"confirmed":confirmed,
        }
        key,request_hash,cached,security_error=idempotency_preflight(scope,idem_payload)
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            result=change_orchestration.deploy_configuration(
                profile_id,revision_id=revision_id,device_id=device_id,
                ssh_credential_id=ssh_credential_id,wifi_psk_credential_id=wifi_psk_credential_id,
                expected_sha256=expected_sha256,confirmed=confirmed,actor=_configuration_actor(),
                change_request_id=change_request_id,trace_id=trace_id,skip_preflight=True,
            )
        except PreflightNotFoundError as exc:
            return error("NOT_FOUND",str(exc),404)
        except ChangeOrchestrationError as exc:
            return error(exc.code,exc.message,exc.status_code,exc.details)
        except ConfigurationDeploymentNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except ConfigurationDeploymentConflict as exc:
            return error("DEPLOYMENT_BLOCKED",str(exc),409)
        except ConfigurationDeploymentError as exc:
            return error("DEPLOYMENT_FAILED",str(exc),502)
        idempotency_store_response(scope,key,request_hash,result,200)
        return ok(result)

    @api.get("/configuration/devices/<device_id>/deployments")
    def list_device_configuration_deployments(device_id):
        device=device_inventory.get(device_id)
        if device is None: return error("NOT_FOUND","Device not found",404)
        denied=require_permission("configurations.read",project_id=device["project_id"])
        if denied is not None: return denied
        try:
            limit=int(request.args.get("limit","25"))
        except ValueError:
            return error("INVALID_REQUEST","limit must be an integer",400)
        return ok({"items":configuration_deployer.list_deployments(device_id,limit=limit)})



    @api.get("/performance/policies")
    def list_performance_policy_profiles():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id: return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("performance.read",project_id=project_id)
        if denied is not None: return denied
        if project_repository.get(project_id) is None: return error("NOT_FOUND","Project not found",404)
        return ok({"items":performance_policies.list_profiles(project_id)})

    @api.post("/performance/policies")
    def create_performance_policy_profile():
        payload=request.get_json(silent=True) or {}
        project_id=str(payload.get("project_id","")).strip()
        denied=require_permission("performance.manage",project_id=project_id)
        if denied is not None: return denied
        if project_repository.get(project_id) is None: return error("NOT_FOUND","Project not found",404)
        scope_type=str(payload.get("scope_type","PROJECT")).upper()
        scope_id=payload.get("scope_id",project_id)
        idem_payload={"project_id":project_id,"name":payload.get("name"),"description":payload.get("description"),
                      "scope_type":scope_type,"scope_id":scope_id}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/performance/policies",idem_payload)
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            item=performance_policies.create_profile(
                project_id=project_id,name=payload.get("name"),description=payload.get("description",""),
                scope_type=scope_type,scope_id=scope_id,actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except PerformancePolicyNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except PerformancePolicyError as exc: return error("INVALID_PERFORMANCE_POLICY",str(exc),400)
        idempotency_store_response("/api/v1/performance/policies",key,request_hash,item,201)
        return ok(item),201

    @api.get("/performance/policies/<profile_id>/revisions")
    def list_performance_policy_revisions(profile_id):
        profile=performance_policies.get_profile(profile_id)
        if profile is None: return error("NOT_FOUND","Performance policy profile not found",404)
        denied=require_permission("performance.read",project_id=profile["project_id"])
        if denied is not None: return denied
        return ok({"items":performance_policies.list_revisions(profile_id)})

    @api.post("/performance/policies/<profile_id>/revisions")
    def create_performance_policy_revision(profile_id):
        profile=performance_policies.get_profile(profile_id)
        if profile is None: return error("NOT_FOUND","Performance policy profile not found",404)
        denied=require_permission("performance.manage",project_id=profile["project_id"])
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        definition=payload.get("definition")
        idem_payload={"profile_id":profile_id,"definition":definition}
        key,request_hash,cached,security_error=idempotency_preflight("/api/v1/performance/policies/"+profile_id+"/revisions",idem_payload)
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            revision=performance_policies.create_revision(
                profile_id,definition=definition,actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except PerformancePolicyNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except PerformancePolicyError as exc: return error("INVALID_PERFORMANCE_POLICY",str(exc),400)
        idempotency_store_response("/api/v1/performance/policies/"+profile_id+"/revisions",key,request_hash,revision,201)
        return ok(revision),201

    @api.post("/performance/policies/<profile_id>/publish")
    def publish_performance_policy_revision(profile_id):
        profile=performance_policies.get_profile(profile_id)
        if profile is None: return error("NOT_FOUND","Performance policy profile not found",404)
        denied=require_permission("performance.publish",project_id=profile["project_id"])
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        revision_id=str(payload.get("revision_id","")).strip()
        scope="/api/v1/performance/policies/"+profile_id+"/publish"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"revision_id":revision_id})
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            revision=performance_policies.publish(profile_id,revision_id,actor=str((session.get("netregress_user") or {}).get("username","local")))
        except PerformancePolicyNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except PerformancePolicyError as exc: return error("INVALID_TRANSITION",str(exc),409)
        idempotency_store_response(scope,key,request_hash,revision,200)
        return ok(revision)

    @api.post("/performance/policies/<profile_id>/assign")
    def assign_performance_policy_revision(profile_id):
        profile=performance_policies.get_profile(profile_id)
        if profile is None: return error("NOT_FOUND","Performance policy profile not found",404)
        denied=require_permission("performance.publish",project_id=profile["project_id"])
        if denied is not None: return denied
        payload=request.get_json(silent=True) or {}
        revision_id=str(payload.get("revision_id","")).strip()
        lab_id=str(payload.get("lab_id","")).strip()
        scope="/api/v1/performance/policies/"+profile_id+"/assign"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"revision_id":revision_id,"lab_id":lab_id})
        if security_error is not None: return security_error
        if cached is not None: return jsonify(cached.response),cached.status_code
        try:
            assignment=performance_policies.assign(
                profile_id,revision_id,lab_id=lab_id,
                actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except PerformancePolicyNotFound as exc: return error("NOT_FOUND",str(exc),404)
        except PerformancePolicyError as exc: return error("INVALID_ASSIGNMENT",str(exc),400)
        idempotency_store_response(scope,key,request_hash,assignment,200)
        return ok(assignment)

    @api.get("/performance/assignments")
    def list_performance_policy_assignments():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id: return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("performance.read",project_id=project_id)
        if denied is not None: return denied
        return ok({"items":performance_policies.list_assignments(project_id)})

    @api.post("/performance/evaluate")
    def evaluate_performance_policy():
        payload=request.get_json(silent=True) or {}
        revision_id=str(payload.get("revision_id","")).strip()
        revision=performance_policies.get_revision(revision_id)
        if revision is None: return error("NOT_FOUND","Performance policy revision not found",404)
        profile=performance_policies.get_profile(revision["policy_profile_id"])
        denied=require_permission("performance.read",project_id=profile["project_id"])
        if denied is not None: return denied
        raw_metrics=payload.get("metrics")
        if not isinstance(raw_metrics,list): return error("INVALID_REQUEST","metrics must be an array",400)
        try:
            metrics=[]
            for raw in raw_metrics:
                if not isinstance(raw,dict) or not isinstance(raw.get("samples"),list):
                    raise PerformancePolicyError("each metric must include a samples array")
                samples=tuple(Sample(
                    value=item.get("value"),status=str(item.get("status","VALID")),
                    warmup=bool(item.get("warmup",False)),retried=bool(item.get("retried",False)),
                ) for item in raw["samples"] if isinstance(item,dict))
                metrics.append(Metric(
                    name=str(raw.get("name","")),unit=str(raw.get("unit","")),
                    samples=samples,authoritative=bool(raw.get("authoritative",False)),
                ))
            result=performance_policies.evaluate(revision_id,metrics)
        except (PerformancePolicyError,TypeError,ValueError) as exc:
            return error("INVALID_PERFORMANCE_DATA",str(exc),400)
        return ok(result)



    def validate_topology_reference_scope(project_id, normalized_definition):
        """Validate opaque topology references against the same Project and caller permissions."""
        for node in normalized_definition.get("nodes", []):
            credential_id = node.get("credential_ref_id")
            if credential_id:
                denied = require_permission("credentials.read", project_id=project_id)
                if denied is not None:
                    return denied
                credential = credential_vault.get(credential_id)
                if credential is None or credential.get("project_id") != project_id:
                    return error("NOT_FOUND", "Credential reference not found in this Project", 404)
                if credential.get("status") != "ACTIVE":
                    return error("INVALID_TOPOLOGY_REFERENCE", "Credential reference must be active", 422)

            configuration_profile_id = node.get("configuration_profile_id")
            if configuration_profile_id:
                denied = require_permission("configurations.read", project_id=project_id)
                if denied is not None:
                    return denied
                configuration_profile = configuration_profiles.get_profile(configuration_profile_id)
                if configuration_profile is None or configuration_profile.get("project_id") != project_id:
                    return error("NOT_FOUND", "Configuration profile reference not found in this Project", 404)
                if configuration_profile.get("status") != "PUBLISHED":
                    return error("INVALID_TOPOLOGY_REFERENCE", "Configuration profile reference must be published", 422)
                with query.database.connection() as connection:
                    schema = connection.execute(
                        "SELECT project_id,status FROM configuration_schemas WHERE schema_record_id=?",
                        (configuration_profile["schema_record_id"],),
                    ).fetchone()
                if schema is None or schema["project_id"] != project_id or schema["status"] != "ACTIVE":
                    return error("INVALID_TOPOLOGY_REFERENCE", "Configuration profile must reference an active Project schema", 422)
        return None

    @api.post("/topologies/import/packet-tracer")
    def import_packet_tracer_topology():
        try:
            form = request.form
            project_id = str(form.get("project_id", "")).strip()
            if not project_id:
                return error("INVALID_REQUEST", "project_id is required", 400)
            uploaded = request.files.get("file")
            if uploaded is None:
                return error("INVALID_REQUEST", "A Packet Tracer .pkt file is required", 400)
            filename = uploaded.filename or ""
            content = uploaded.stream.read(PacketTracerInteropService.MAX_SOURCE_BYTES + 1)
            if len(content) > PacketTracerInteropService.MAX_SOURCE_BYTES:
                return error(
                    "PACKET_TRACER_FILE_TOO_LARGE",
                    f"The .pkt file exceeds {PacketTracerInteropService.MAX_SOURCE_BYTES} bytes",
                    413,
                )
            scope_type = str(form.get("scope_type", "PROJECT")).strip().upper()
            scope_id = str(form.get("scope_id", "")).strip() or None
            name = str(form.get("name", "")).strip()
        except RequestEntityTooLarge:
            return error("PACKET_TRACER_REQUEST_TOO_LARGE", "The multipart upload exceeds the configured request limit", 413)

        denied = require_permission("topology.manage", project_id=project_id)
        if denied is not None:
            return denied
        source_sha256 = hashlib.sha256(content).hexdigest()
        scope = "/api/v1/topologies/import/packet-tracer"
        request_data = {
            "project_id": project_id,
            "name": name,
            "scope_type": scope_type,
            "scope_id": scope_id,
            "filename": filename,
            "source_sha256": source_sha256,
        }
        key, request_hash, cached, security_error = idempotency_preflight(scope, request_data)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = packet_tracer_interop.import_file(
                project_id=project_id,
                name=name,
                filename=filename,
                content=content,
                scope_type=scope_type,
                scope_id=scope_id,
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except PacketTracerInteropNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except PacketTracerInteropConflict as exc:
            return error("TOPOLOGY_IMPORT_CONFLICT", str(exc), 409)
        except (PacketTracerInteropError, TopologyStudioError, TypeError, ValueError) as exc:
            return error("INVALID_PACKET_TRACER_FILE", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, result, 201)
        return ok(result), 201

    @api.get("/topologies/<profile_id>/native-sources")
    def list_topology_native_sources(profile_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        return ok({"items": packet_tracer_interop.list_sources(profile_id)})

    @api.get("/topologies/<profile_id>/native-sources/<source_id>/export")
    def export_packet_tracer_revision(profile_id, source_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        revision_id = str(request.args.get("revision_id", "")).strip()
        if not revision_id:
            return error("INVALID_REQUEST", "revision_id query parameter is required", 400)
        try:
            exported = packet_tracer_interop.export_revision(
                profile_id=profile_id,
                revision_id=revision_id,
                source_id=source_id,
            )
        except PacketTracerInteropNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except PacketTracerInteropConflict as exc:
            return error("NATIVE_EXPORT_UNSUPPORTED_CHANGE", str(exc), 409)
        except PacketTracerInteropError as exc:
            return error("NATIVE_EXPORT_FAILED", str(exc), 422)
        response = send_file(
            io.BytesIO(exported.content),
            mimetype="application/octet-stream",
            as_attachment=True,
            download_name=exported.filename,
            max_age=0,
        )
        report = json.dumps(exported.report, sort_keys=True, separators=(",", ":")).encode("utf-8")
        response.headers["X-NetRegress-Export-Report"] = base64.urlsafe_b64encode(report).decode("ascii").rstrip("=")
        response.headers["Cache-Control"] = "no-store"
        return response

    @api.get("/topologies/native-codecs")
    def list_native_topology_codecs():
        return ok({"items": native_topology_interop.list_codecs()})

    @api.post("/topologies/native/preview")
    def preview_native_topology():
        try:
            form = request.form
            project_id = str(form.get("project_id", "")).strip()
            if project_id:
                denied = require_permission("topology.read", project_id=project_id)
            else:
                denied = require("view", global_scope=True)
            if denied is not None:
                return denied
            uploaded = request.files.get("file")
            if uploaded is None:
                return error("INVALID_REQUEST", "A GNS3 .gns3, CML .yaml/.yml/.virl, EVE-NG .unl or Packet Tracer .pkt file is required", 400)
            filename = uploaded.filename or ""
            content = uploaded.stream.read(NativeTopologyInteropService.MAX_SOURCE_BYTES + 1)
            if len(content) > NativeTopologyInteropService.MAX_SOURCE_BYTES:
                return error("NATIVE_TOPOLOGY_FILE_TOO_LARGE", "Native topology source exceeds the 50 MiB limit", 413)
        except RequestEntityTooLarge:
            return error("NATIVE_TOPOLOGY_REQUEST_TOO_LARGE", "The multipart upload exceeds the configured request limit", 413)
        try:
            result = native_topology_interop.preview_file(filename=filename, content=content)
        except (NativeTopologyInteropError, TypeError, ValueError) as exc:
            return error("INVALID_NATIVE_TOPOLOGY", str(exc), 422)
        return ok(result)

    @api.post("/topologies/import/native")
    def import_native_topology():
        try:
            form = request.form
            project_id = str(form.get("project_id", "")).strip()
            name = str(form.get("name", "")).strip()
            if not project_id or not name:
                return error("INVALID_REQUEST", "project_id and name are required", 400)
            uploaded = request.files.get("file")
            if uploaded is None:
                return error("INVALID_REQUEST", "A GNS3 .gns3, CML .yaml/.yml/.virl or EVE-NG .unl file is required", 400)
            filename = uploaded.filename or ""
            content = uploaded.stream.read(NativeTopologyInteropService.MAX_SOURCE_BYTES + 1)
            if len(content) > NativeTopologyInteropService.MAX_SOURCE_BYTES:
                return error("NATIVE_TOPOLOGY_FILE_TOO_LARGE", "Native topology source exceeds the 50 MiB limit", 413)
            scope_type = str(form.get("scope_type", "PROJECT")).strip().upper()
            scope_id = str(form.get("scope_id", "")).strip() or None
        except RequestEntityTooLarge:
            return error("NATIVE_TOPOLOGY_REQUEST_TOO_LARGE", "The multipart upload exceeds the configured request limit", 413)

        denied = require_permission("topology.manage", project_id=project_id)
        if denied is not None:
            return denied
        source_sha256 = hashlib.sha256(content).hexdigest()
        scope = "/api/v1/topologies/import/native"
        request_data = {
            "project_id": project_id, "name": name, "scope_type": scope_type,
            "scope_id": scope_id, "filename": filename, "source_sha256": source_sha256,
        }
        key, request_hash, cached, security_error = idempotency_preflight(scope, request_data)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = native_topology_interop.import_file(
                project_id=project_id, name=name, filename=filename, content=content,
                scope_type=scope_type, scope_id=scope_id, actor=_topology_actor(),
            )
        except NativeTopologyReconciliationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NativeTopologyReconciliationError as exc:
            return error("NATIVE_TOPOLOGY_OPERATION_AUDIT_FAILED", str(exc), 500)
        except NativeTopologyInteropNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NativeTopologyInteropConflict as exc:
            return error("NATIVE_TOPOLOGY_IMPORT_CONFLICT", str(exc), 409)
        except (NativeTopologyInteropError, TypeError, ValueError) as exc:
            return error("INVALID_NATIVE_TOPOLOGY", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, result, 201)
        return ok(result), 201

    @api.get("/topologies/<profile_id>/native-artifacts")
    def list_native_topology_artifacts(profile_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        try:
            return ok({"items": native_topology_interop.list_sources(profile_id)})
        except NativeTopologyInteropNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)

    @api.get("/topologies/<profile_id>/native-artifacts/<source_id>/export")
    def export_native_topology_artifact(profile_id, source_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        revision_id = str(request.args.get("revision_id", "")).strip()
        presentation_id = str(request.args.get("presentation_id", "")).strip()
        if not revision_id or not presentation_id:
            return error("INVALID_REQUEST", "revision_id and presentation_id query parameters are required", 400)
        try:
            exported = native_topology_interop.export_revision(
                profile_id=profile_id, revision_id=revision_id,
                presentation_id=presentation_id, source_id=source_id,
            )
            native_topology_reconciliation.record_operation(
                profile["project_id"], "EXPORT", profile_id=profile_id,
                details=exported.report, actor=_topology_actor(),
            )
        except NativeTopologyInteropNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NativeTopologyInteropConflict as exc:
            return error("NATIVE_TOPOLOGY_EXPORT_UNSUPPORTED_CHANGE", str(exc), 409)
        except NativeTopologyInteropError as exc:
            return error("NATIVE_TOPOLOGY_EXPORT_FAILED", str(exc), 422)
        response = send_file(
            io.BytesIO(exported.content), mimetype=exported.media_type,
            as_attachment=True, download_name=exported.filename, max_age=0,
        )
        report = json.dumps(exported.report, sort_keys=True, separators=(",", ":")).encode("utf-8")
        response.headers["X-NetRegress-Native-Report"] = base64.urlsafe_b64encode(report).decode("ascii").rstrip("=")
        response.headers["Cache-Control"] = "no-store"
        return response

    @api.get("/topologies/<profile_id>/native-operations")
    def list_native_topology_operations(profile_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        try:
            limit = int(request.args.get("limit", "50"))
            return ok({"items": native_topology_reconciliation.list_operations(profile_id, limit=limit)})
        except NativeTopologyReconciliationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except (TypeError, ValueError, NativeTopologyReconciliationError) as exc:
            return error("INVALID_RECONCILIATION_QUERY", str(exc), 400)

    @api.get("/topologies/<profile_id>/reconciliations")
    def list_native_topology_reconciliations(profile_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        try:
            limit = int(request.args.get("limit", "25"))
            return ok({"items": native_topology_reconciliation.list_reconciliations(profile_id, limit=limit)})
        except (TypeError, ValueError, NativeTopologyReconciliationError) as exc:
            return error("INVALID_RECONCILIATION_QUERY", str(exc), 400)

    @api.get("/topologies/<profile_id>/reconciliations/<reconciliation_id>")
    def get_native_topology_reconciliation(profile_id, reconciliation_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        try:
            item = native_topology_reconciliation.get_reconciliation(profile_id, reconciliation_id)
        except NativeTopologyReconciliationError as exc:
            return error("NATIVE_TOPOLOGY_RECONCILIATION_INTEGRITY_FAILED", str(exc), 422)
        if item is None:
            return error("NOT_FOUND", "Native topology reconciliation not found", 404)
        return ok(item)

    @api.post("/topologies/<profile_id>/reconciliations")
    def create_native_topology_reconciliation(profile_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or set(payload) != {
            "topology_revision_id", "presentation_id", "source_id"
        }:
            return error(
                "INVALID_REQUEST",
                "topology_revision_id, presentation_id and source_id are required",
                400,
            )
        scope = f"/api/v1/topologies/{profile_id}/reconciliations"
        request_data = {
            "profile_id": profile_id,
            "topology_revision_id": payload["topology_revision_id"],
            "presentation_id": payload["presentation_id"],
            "source_id": payload["source_id"],
        }
        key, request_hash, cached, security_error = idempotency_preflight(scope, request_data)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = native_topology_reconciliation.reconcile(
                profile_id,
                topology_revision_id=str(payload["topology_revision_id"]),
                presentation_id=str(payload["presentation_id"]),
                source_id=str(payload["source_id"]),
                actor=_topology_actor(),
            )
        except NativeTopologyReconciliationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NativeTopologyReconciliationConflict as exc:
            return error("NATIVE_TOPOLOGY_RECONCILIATION_CONFLICT", str(exc), 409)
        except NativeTopologyReconciliationError as exc:
            return error("NATIVE_TOPOLOGY_RECONCILIATION_FAILED", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201


    @api.post("/topologies/convert/native")
    def convert_native_topology():
        try:
            project_id = str(request.form.get("project_id", "")).strip()
            source_file = request.files.get("source_file")
            target_template = request.files.get("target_template")
            mapping_text = request.form.get("mapping_json", "").strip()
            if not project_id or source_file is None or target_template is None:
                return error("INVALID_REQUEST", "project_id, source_file and target_template are required", 400)
            source_filename = source_file.filename or ""
            target_filename = target_template.filename or ""
            source_bytes = source_file.stream.read(NativeTopologyInteropService.MAX_SOURCE_BYTES + 1)
            target_bytes = target_template.stream.read(NativeTopologyInteropService.MAX_SOURCE_BYTES + 1)
            if len(source_bytes) > NativeTopologyInteropService.MAX_SOURCE_BYTES or len(target_bytes) > NativeTopologyInteropService.MAX_SOURCE_BYTES:
                return error("NATIVE_CONVERSION_FILE_TOO_LARGE", "Source and destination template files are each limited to 50 MiB", 413)
            if len(mapping_text.encode("utf-8")) > NativeTopologyConversionService.MAX_MAPPING_BYTES:
                return error("INVALID_MAPPING", "mapping_json exceeds the 64 KiB limit", 400)
            mapping = json.loads(mapping_text) if mapping_text else None
        except RequestEntityTooLarge:
            return error("NATIVE_CONVERSION_REQUEST_TOO_LARGE", "The multipart conversion request exceeds the upload limit", 413)
        except json.JSONDecodeError:
            return error("INVALID_MAPPING", "mapping_json must contain valid JSON", 400)

        denied = require_permission("topology.manage", project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND", "Project not found", 404)
        try:
            converted = native_topology_conversion.convert(
                source_bytes, target_bytes,
                source_filename=source_filename,
                target_template_filename=target_filename,
                mapping=mapping,
            )
            native_topology_reconciliation.record_operation(
                project_id, "CONVERSION", details=converted.report,
                actor=_topology_actor(),
            )
        except NativeTopologyReconciliationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NativeTopologyReconciliationError as exc:
            return error("NATIVE_TOPOLOGY_OPERATION_AUDIT_FAILED", str(exc), 500)
        except NativeTopologyConversionError as exc:
            return error("NATIVE_TOPOLOGY_CONVERSION_REFUSED", str(exc), 422)
        response = send_file(
            io.BytesIO(converted.content), mimetype=converted.media_type,
            as_attachment=True, download_name=converted.filename, max_age=0,
        )
        report = json.dumps(converted.report, sort_keys=True, separators=(",", ":")).encode("utf-8")
        response.headers["X-NetRegress-Conversion-Report"] = base64.urlsafe_b64encode(report).decode("ascii").rstrip("=")
        response.headers["Cache-Control"] = "no-store"
        return response


    @api.get("/topologies/<profile_id>/native-configurations")
    def list_native_configuration_snapshots(profile_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        revision_id = str(request.args.get("revision_id", "")).strip() or None
        return ok({"items": native_configuration_snapshots.list_snapshots(
            profile_id, topology_revision_id=revision_id,
        )})

    @api.post("/topologies/<profile_id>/native-configurations")
    def create_native_configuration_snapshot(profile_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        uploaded = request.files.get("file")
        if uploaded is None:
            return error("INVALID_REQUEST", "A native configuration file is required", 400)
        try:
            content = uploaded.stream.read(NativeConfigurationSnapshotService.MAX_CONTENT_BYTES + 1)
            if len(content) > NativeConfigurationSnapshotService.MAX_CONTENT_BYTES:
                return error("NATIVE_CONFIGURATION_TOO_LARGE", "Native configuration exceeds the 2 MiB limit", 413)
            revision_id = str(request.form.get("topology_revision_id", "")).strip()
            node_id = str(request.form.get("logical_node_id", "")).strip()
            device_id = str(request.form.get("device_id", "")).strip()
            kind = str(request.form.get("configuration_kind", "NATIVE_SOURCE")).strip().upper()
            format_id = str(request.form.get("format_id", "")).strip().upper()
            filename = uploaded.filename or ""
            if not all((revision_id, node_id, device_id, format_id)):
                return error("INVALID_REQUEST", "topology_revision_id, logical_node_id, device_id and format_id are required", 400)
        except RequestEntityTooLarge:
            return error("NATIVE_CONFIGURATION_REQUEST_TOO_LARGE", "The multipart request exceeds the configured upload limit", 413)
        scope = f"/api/v1/topologies/{profile_id}/native-configurations"
        request_data = {
            "profile_id": profile_id, "topology_revision_id": revision_id,
            "logical_node_id": node_id, "device_id": device_id,
            "configuration_kind": kind, "format_id": format_id,
            "filename": filename, "content_sha256": hashlib.sha256(content).hexdigest(),
        }
        key, request_hash, cached, security_error = idempotency_preflight(scope, request_data)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = native_configuration_snapshots.record_snapshot(
                profile_id, topology_revision_id=revision_id, logical_node_id=node_id,
                device_id=device_id, configuration_kind=kind, format_id=format_id,
                filename=filename, content=content,
                actor=str(session.get("netregress_user", {}).get("username", "local")),
            )
        except NativeConfigurationSnapshotNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NativeConfigurationSnapshotConflict as exc:
            return error("NATIVE_CONFIGURATION_CONFLICT", str(exc), 409)
        except NativeConfigurationSnapshotError as exc:
            return error("INVALID_NATIVE_CONFIGURATION", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, result, 201)
        return ok(result), 201

    @api.get("/topologies/<profile_id>/native-configurations/<snapshot_id>/download")
    def download_native_configuration_snapshot(profile_id, snapshot_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("configurations.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        try:
            snapshot = native_configuration_snapshots.get_snapshot(snapshot_id, include_content=True)
        except NativeConfigurationSnapshotError as exc:
            return error("NATIVE_CONFIGURATION_INTEGRITY_FAILED", str(exc), 422)
        if snapshot is None or snapshot["profile_id"] != profile_id or snapshot["project_id"] != profile["project_id"]:
            return error("NOT_FOUND", "Native configuration snapshot not found in this topology profile", 404)
        response = send_file(io.BytesIO(snapshot["content_bytes"]), mimetype="text/plain; charset=utf-8",
                             as_attachment=True, download_name=snapshot["filename"], max_age=0)
        response.headers["X-NetRegress-Configuration-SHA256"] = snapshot["sha256"]
        response.headers["Cache-Control"] = "no-store"
        return response

    @api.get("/network-intent/profiles")
    def list_network_intent_profiles():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("network_intent.read", project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND", "Project not found", 404)
        return ok({"items": network_intent.list_profiles(project_id)})

    @api.post("/network-intent/profiles")
    def create_network_intent_profile():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "network intent profile must be a JSON object", 400)
        project_id = str(payload.get("project_id", "")).strip()
        denied = require_permission("network_intent.manage", project_id=project_id)
        if denied is not None:
            return denied
        scope = "/api/v1/network-intent/profiles"
        idem_payload = {
            "project_id": project_id,
            "topology_profile_id": payload.get("topology_profile_id"),
            "name": payload.get("name"),
            "description": payload.get("description", ""),
        }
        key, request_hash, cached, security_error = idempotency_preflight(scope, idem_payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = network_intent.create_profile(
                project_id=project_id,
                topology_profile_id=payload.get("topology_profile_id"),
                name=payload.get("name"),
                description=payload.get("description", ""),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except NetworkIntentNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NetworkIntentConflict as exc:
            return error("NETWORK_INTENT_CONFLICT", str(exc), 409)
        except NetworkIntentError as exc:
            return error("INVALID_NETWORK_INTENT_PROFILE", str(exc), 400)
        idempotency_store_response(scope, key, request_hash, item, 201)
        return ok(item), 201

    @api.get("/network-intent/profiles/<profile_id>")
    def get_network_intent_profile(profile_id):
        item = network_intent.get_profile(profile_id)
        if item is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_intent.read", project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok(item)

    @api.get("/network-intent/profiles/<profile_id>/revisions")
    def list_network_intent_revisions(profile_id):
        profile = network_intent.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_intent.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        return ok({"items": network_intent.list_revisions(profile_id)})

    @api.post("/network-intent/profiles/<profile_id>/revisions")
    def create_network_intent_revision(profile_id):
        profile = network_intent.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_intent.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or not isinstance(payload.get("definition"), dict):
            return error("INVALID_REQUEST", "definition must be a network intent JSON object", 400)
        scope = "/api/v1/network-intent/profiles/" + profile_id + "/revisions"
        idem_payload = {
            "profile_id": profile_id,
            "topology_revision_id": payload.get("topology_revision_id"),
            "definition": payload.get("definition"),
            "provenance": payload.get("provenance"),
            "parent_revision_id": payload.get("parent_revision_id"),
        }
        key, request_hash, cached, security_error = idempotency_preflight(scope, idem_payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            revision = network_intent.create_revision(
                profile_id,
                topology_revision_id=payload.get("topology_revision_id"),
                definition=payload["definition"],
                provenance=payload.get("provenance"),
                parent_revision_id=payload.get("parent_revision_id"),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except NetworkIntentNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NetworkIntentConflict as exc:
            return error("NETWORK_INTENT_CONFLICT", str(exc), 409)
        except NetworkIntentError as exc:
            return error("INVALID_NETWORK_INTENT", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, revision, 201)
        return ok(revision), 201

    @api.post("/network-intent/profiles/<profile_id>/publish")
    def publish_network_intent_revision(profile_id):
        profile = network_intent.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_intent.publish", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        revision_id = str(payload.get("revision_id", "")).strip()
        if not revision_id:
            return error("INVALID_REQUEST", "revision_id is required", 400)
        try:
            impact = preflight.evaluate_intent_impact(profile_id, revision_id=revision_id)
        except PreflightNotFoundError as exc:
            return error("NOT_FOUND", str(exc), 404)
        if not impact["ready"]:
            blockers = "; ".join(c["detail"] for c in impact["checks"] if c["status"] == "BLOCK")
            return error("PREFLIGHT_BLOCKED", blockers or "Network intent failed preflight validation", 409)
        scope = "/api/v1/network-intent/profiles/" + profile_id + "/publish"
        key, request_hash, cached, security_error = idempotency_preflight(scope, {"revision_id": revision_id})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            revision = network_intent.publish(
                profile_id, revision_id,
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except NetworkIntentNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NetworkIntentConflict as exc:
            return error("NETWORK_INTENT_CONFLICT", str(exc), 409)
        except NetworkIntentError as exc:
            return error("INVALID_NETWORK_INTENT", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, revision, 200)
        return ok(revision)

    @api.post("/network-intent/validate")
    def validate_network_intent():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "network intent validation request must be an object", 400)
        project_id = str(payload.get("project_id", "")).strip()
        denied = require_permission("network_intent.manage", project_id=project_id)
        if denied is not None:
            return denied
        if not isinstance(payload.get("definition"), dict):
            return error("INVALID_REQUEST", "definition must be a network intent JSON object", 400)
        evaluate = payload.get("evaluate_capabilities", False)
        if not isinstance(evaluate, bool):
            return error("INVALID_REQUEST", "evaluate_capabilities must be a boolean", 400)
        result = network_intent.validate(
            project_id,
            payload.get("topology_revision_id"),
            payload["definition"],
            profile_id=payload.get("profile_id"),
            evaluate_capabilities=evaluate,
        )
        return ok(result)

    @api.get("/network-intent/compiler/adapters")
    def list_network_intent_compiler_adapters():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("network_intent.read", project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND", "Project not found", 404)
        return ok({"items": network_intent_compiler.list_adapters()})

    @api.post("/network-intent/profiles/<profile_id>/revisions/<revision_id>/compile")
    def compile_network_intent_revision(profile_id, revision_id):
        profile = network_intent.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_intent.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or set(payload) - {"baseline_artifacts"}:
            return error("INVALID_REQUEST", "compile request may contain only baseline_artifacts", 400)
        baseline = payload.get("baseline_artifacts")
        if baseline is not None and not isinstance(baseline, dict):
            return error("INVALID_REQUEST", "baseline_artifacts must be an object mapping relative paths to text", 400)
        try:
            result = network_intent_compiler.compile_revision(
                profile_id, revision_id, baseline_artifacts=baseline,
            )
        except NetworkIntentCompilationError as exc:
            return error("INVALID_COMPILATION_REQUEST", str(exc), 422)
        return ok(result)

    @api.get("/network-intent/automation/ansible/plans")
    def list_ansible_automation_plans():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("network_automation.read", project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND", "Project not found", 404)
        try:
            items = ansible_automation.list_plans(project_id)
        except AnsibleAutomationError as exc:
            return error("INVALID_ANSIBLE_PLAN", str(exc), 422)
        return ok({"items": items})

    @api.get("/network-intent/automation/ansible/plans/<plan_id>")
    def get_ansible_automation_plan(plan_id):
        try:
            item = ansible_automation.get_plan(plan_id)
        except AnsibleAutomationError as exc:
            return error("INVALID_ANSIBLE_PLAN", str(exc), 422)
        if item is None:
            return error("NOT_FOUND", "Ansible automation plan not found", 404)
        denied = require_permission("network_automation.read", project_id=item["project_id"])
        if denied is not None:
            return denied
        return ok(item)

    @api.post("/network-intent/profiles/<profile_id>/revisions/<revision_id>/ansible-plan")
    def create_ansible_automation_plan(profile_id, revision_id):
        profile = network_intent.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_automation.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        allowed_fields = {"credential_bindings", "execution_mode", "native_operations"}
        if not isinstance(payload, dict) or "credential_bindings" not in payload or set(payload) - allowed_fields:
            return error("INVALID_REQUEST", "request requires credential_bindings and only supported execution_mode/native_operations options", 400)
        bindings = payload.get("credential_bindings")
        execution_mode = payload.get("execution_mode", "CONFIGURATION")
        native_operations = payload.get("native_operations", [])
        if not isinstance(native_operations, list):
            return error("INVALID_REQUEST", "native_operations must be an array of allowlisted operation IDs", 400)
        if not isinstance(bindings, dict):
            return error("INVALID_REQUEST", "credential_bindings must map Device IDs to managed SSH credential IDs", 400)
        scope = f"/api/v1/network-intent/profiles/{profile_id}/revisions/{revision_id}/ansible-plan"
        key, request_hash, cached, security_error = idempotency_preflight(scope, {
            "profile_id": profile_id, "revision_id": revision_id,
            "credential_bindings": bindings,
            "execution_mode": execution_mode,
            "native_operations": native_operations,
        })
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = ansible_automation.create_plan(
                profile_id, revision_id, credential_bindings=bindings,
                execution_mode=execution_mode, native_operations=native_operations,
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except AnsibleAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except AnsibleAutomationConflict as exc:
            return error("ANSIBLE_AUTOMATION_CONFLICT", str(exc), 409)
        except AnsibleAutomationError as exc:
            return error("INVALID_ANSIBLE_PLAN", str(exc), 422)
        status_code = 201 if item.get("plan_id") else 200
        idempotency_store_response(scope, key, request_hash, item, status_code)
        return ok(item), status_code

    @api.post("/network-intent/automation/ansible/plans/<plan_id>/approve")
    def approve_ansible_automation_plan(plan_id):
        try:
            plan = ansible_automation.get_plan(plan_id)
        except AnsibleAutomationError as exc:
            return error("INVALID_ANSIBLE_PLAN", str(exc), 422)
        if plan is None:
            return error("NOT_FOUND", "Ansible automation plan not found", 404)
        denied = require_permission("network_automation.approve", project_id=plan["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or set(payload) != {"plan_sha256", "confirmed"}:
            return error("INVALID_REQUEST", "request must contain plan_sha256 and confirmed", 400)
        scope = f"/api/v1/network-intent/automation/ansible/plans/{plan_id}/approve"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = ansible_automation.approve(
                plan_id, expected_plan_sha256=payload.get("plan_sha256"),
                confirmed=payload.get("confirmed"),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except AnsibleAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except AnsibleAutomationConflict as exc:
            return error("ANSIBLE_AUTOMATION_CONFLICT", str(exc), 409)
        except AnsibleAutomationError as exc:
            return error("INVALID_ANSIBLE_PLAN", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 200)
        return ok(item)

    @api.post("/network-intent/automation/ansible/plans/<plan_id>/execute")
    def execute_ansible_automation_plan(plan_id):
        try:
            plan = ansible_automation.get_plan(plan_id)
        except AnsibleAutomationError as exc:
            return error("INVALID_ANSIBLE_PLAN", str(exc), 422)
        if plan is None:
            return error("NOT_FOUND", "Ansible automation plan not found", 404)
        denied = require_permission("network_automation.execute", project_id=plan["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or set(payload) != {"plan_sha256", "confirmed"}:
            return error("INVALID_REQUEST", "request must contain plan_sha256 and confirmed", 400)
        scope = f"/api/v1/network-intent/automation/ansible/plans/{plan_id}/execute"
        key, request_hash, cached, security_error = idempotency_preflight(scope, payload)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            item = ansible_automation.execute(
                plan_id, expected_plan_sha256=payload.get("plan_sha256"),
                confirmed=payload.get("confirmed"),
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except AnsibleAutomationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except AnsibleAutomationConflict as exc:
            return error("ANSIBLE_AUTOMATION_CONFLICT", str(exc), 409)
        except AnsibleAutomationError as exc:
            return error("ANSIBLE_AUTOMATION_FAILED", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, item, 200)
        return ok(item)

    @api.post("/network-intent/profiles/<profile_id>/rollback")
    def rollback_network_intent_revision(profile_id):
        profile = network_intent.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_intent.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        source_revision_id = str(payload.get("source_revision_id", "")).strip()
        if not source_revision_id:
            return error("INVALID_REQUEST", "source_revision_id is required", 400)
        scope = "/api/v1/network-intent/profiles/" + profile_id + "/rollback"
        key, request_hash, cached, security_error = idempotency_preflight(scope, {"source_revision_id": source_revision_id})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            revision = network_intent.rollback(
                profile_id, source_revision_id,
                actor=str((session.get("netregress_user") or {}).get("username", "local")),
            )
        except NetworkIntentNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except NetworkIntentConflict as exc:
            return error("NETWORK_INTENT_CONFLICT", str(exc), 409)
        except NetworkIntentError as exc:
            return error("INVALID_NETWORK_INTENT", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, revision, 201)
        return ok(revision), 201

    @api.post("/topologies/validate")
    def validate_topology_definition():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "topology validation payload must be a JSON object", 400)
        project_id = str(payload.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id is required", 400)
        denied = require_permission("topology.manage", project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND", "Project not found", 404)
        profile_id = str(payload.get("profile_id", "")).strip()
        if profile_id:
            profile = topology_studio.get_profile(profile_id)
            if profile is None or profile["project_id"] != project_id:
                return error("NOT_FOUND", "Topology profile not found in this Project", 404)
            if profile["status"] != "ACTIVE":
                return error("INVALID_TOPOLOGY_PROFILE", "Archived topology profiles cannot be validated for editing", 409)
        try:
            normalized, _encoded, digest = topology_studio.canonical_payload(payload.get("definition"))
        except (TopologyStudioError, TypeError, ValueError) as exc:
            return error("INVALID_TOPOLOGY", str(exc), 422)
        reference_error = validate_topology_reference_scope(project_id, normalized)
        if reference_error is not None:
            return reference_error
        return ok({
            "valid": True,
            "project_id": project_id,
            "profile_id": profile_id or None,
            "node_count": len(normalized["nodes"]),
            "link_count": len(normalized["links"]),
            "content_sha256": digest,
        })

    @api.get("/topologies")
    def list_topology_profiles():
        project_id=str(request.args.get("project_id","")).strip()
        if not project_id:
            return error("INVALID_REQUEST","project_id query parameter is required",400)
        denied=require_permission("topology.read",project_id=project_id)
        if denied is not None:
            return denied
        if project_repository.get(project_id) is None:
            return error("NOT_FOUND","Project not found",404)
        status_filter=str(request.args.get("status","")).strip() or None
        try:
            items=topology_studio.list_profiles(project_id,status=status_filter)
        except TopologyStudioError as exc:
            return error("INVALID_REQUEST",str(exc),400)
        return ok({"items":items})

    @api.post("/topologies")
    def create_topology_profile():
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict):
            return error("INVALID_REQUEST","topology profile payload must be a JSON object",400)
        project_id=str(payload.get("project_id","")).strip()
        denied=require_permission("topology.manage",project_id=project_id)
        if denied is not None:
            return denied
        scope="/api/v1/topologies"
        request_data={"project_id":project_id,"name":payload.get("name"),"description":payload.get("description"),
                      "scope_type":payload.get("scope_type","PROJECT"),"scope_id":payload.get("scope_id")}
        key,request_hash,cached,security_error=idempotency_preflight(scope,request_data)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            profile=topology_studio.create_profile(
                project_id=project_id,name=payload.get("name"),description=payload.get("description",""),
                scope_type=payload.get("scope_type","PROJECT"),scope_id=payload.get("scope_id"),
                actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except TopologyStudioNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except TopologyStudioError as exc:
            return error("INVALID_TOPOLOGY_PROFILE",str(exc),400)
        idempotency_store_response(scope,key,request_hash,profile,201)
        return ok(profile),201

    @api.patch("/topologies/<profile_id>")
    def update_topology_profile(profile_id):
        profile=topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND","Topology profile not found",404)
        denied=require_permission("topology.manage",project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict):
            return error("INVALID_REQUEST","topology profile update payload must be a JSON object",400)
        try:
            updated=topology_studio.update_profile(
                profile_id,
                name=payload.get("name"),
                description=payload.get("description"),
                status=payload.get("status"),
                actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except TopologyStudioNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except TopologyStudioError as exc:
            return error("INVALID_TOPOLOGY_PROFILE",str(exc),409)
        return ok(updated)

    @api.get("/topologies/<profile_id>/revisions")
    def list_topology_revisions(profile_id):
        profile=topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND","Topology profile not found",404)
        denied=require_permission("topology.read",project_id=profile["project_id"])
        if denied is not None:
            return denied
        return ok({"items":topology_studio.list_revisions(profile_id)})

    @api.post("/topologies/<profile_id>/revisions")
    def create_topology_revision(profile_id):
        profile=topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND","Topology profile not found",404)
        denied=require_permission("topology.manage",project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        definition=payload.get("definition") if isinstance(payload,dict) else None
        try:
            normalized, _encoded, _digest = topology_studio.canonical_payload(definition)
        except (TopologyStudioError, TypeError, ValueError) as exc:
            return error("INVALID_TOPOLOGY", str(exc), 422)
        reference_error = validate_topology_reference_scope(profile["project_id"], normalized)
        if reference_error is not None:
            return reference_error
        scope="/api/v1/topologies/"+profile_id+"/revisions"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"profile_id":profile_id,"definition":definition})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            revision=topology_studio.create_revision(
                profile_id,definition=definition,
                actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except TopologyStudioNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except TopologyStudioError as exc:
            return error("INVALID_TOPOLOGY",str(exc),400)
        idempotency_store_response(scope,key,request_hash,revision,201)
        return ok(revision),201

    @api.post("/topologies/<profile_id>/publish")
    def publish_topology_revision(profile_id):
        profile=topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND","Topology profile not found",404)
        denied=require_permission("topology.publish",project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        revision_id=str(payload.get("revision_id","")).strip() if isinstance(payload,dict) else ""
        if not revision_id:
            return error("INVALID_REQUEST","revision_id is required",400)
        scope="/api/v1/topologies/"+profile_id+"/publish"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"revision_id":revision_id})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            revision=topology_studio.publish(
                profile_id,revision_id,
                actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except TopologyStudioNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except TopologyStudioError as exc:
            return error("INVALID_TRANSITION",str(exc),409)
        idempotency_store_response(scope,key,request_hash,revision,200)
        return ok(revision)



    @api.get("/topologies/<profile_id>/revisions/<topology_revision_id>/presentation-revisions")
    def list_topology_presentation_revisions(profile_id, topology_revision_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        revision = topology_studio.get_revision(topology_revision_id)
        if revision is None or revision["profile_id"] != profile_id:
            return error("NOT_FOUND", "Topology revision not found in this profile", 404)
        return ok({"items": topology_presentation.list_revisions(topology_revision_id)})

    @api.post("/topologies/<profile_id>/revisions/<topology_revision_id>/presentation-revisions")
    def create_topology_presentation_revision(profile_id, topology_revision_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.manage", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        revision = topology_studio.get_revision(topology_revision_id)
        if revision is None or revision["profile_id"] != profile_id:
            return error("NOT_FOUND", "Topology revision not found in this profile", 404)
        presentation = payload.get("presentation") if isinstance(payload, dict) else None
        scope = "/api/v1/topologies/" + profile_id + "/revisions/" + topology_revision_id + "/presentation-revisions"
        key, request_hash, cached, security_error = idempotency_preflight(
            scope, {"profile_id": profile_id, "topology_revision_id": topology_revision_id, "presentation": presentation}
        )
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = topology_presentation.create_revision(
                topology_revision_id, presentation=presentation, actor=_topology_actor()
            )
            if result["profile_id"] != profile_id:
                return error("NOT_FOUND", "Topology revision not found in this profile", 404)
        except TopologyPresentationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyPresentationConflict as exc:
            return error("INVALID_TRANSITION", str(exc), 409)
        except TopologyPresentationError as exc:
            return error("INVALID_PRESENTATION", str(exc), 422)
        except (TypeError, ValueError) as exc:
            return error("INVALID_PRESENTATION", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, result, 201)
        return ok(result), 201

    @api.post("/topologies/<profile_id>/presentation-revisions/<presentation_id>/publish")
    def publish_topology_presentation_revision(profile_id, presentation_id):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission("topology.publish", project_id=profile["project_id"])
        if denied is not None:
            return denied
        current = topology_presentation.get_revision(presentation_id)
        if current is None or current["profile_id"] != profile_id:
            return error("NOT_FOUND", "Presentation revision not found in this profile", 404)
        scope = "/api/v1/topologies/" + profile_id + "/presentation-revisions/" + presentation_id + "/publish"
        key, request_hash, cached, security_error = idempotency_preflight(
            scope, {"profile_id": profile_id, "presentation_id": presentation_id}
        )
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = topology_presentation.publish(
                presentation_id, actor=_topology_actor(), expected_profile_id=profile_id
            )
        except TopologyPresentationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyPresentationConflict as exc:
            return error("INVALID_TRANSITION", str(exc), 409)
        except TopologyPresentationError as exc:
            return error("INVALID_PRESENTATION", str(exc), 422)
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)

    def _topology_actor() -> str:
        return str((session.get("netregress_user") or {}).get("username", "local"))

    def _provider_lab_scope(lab_id: str, permission: str):
        lab = lab_repository.get(lab_id)
        if lab is None:
            return None, error("NOT_FOUND", "Lab not found", 404)
        denied = require_permission(permission, project_id=lab.project_id)
        if denied is not None:
            return None, denied
        return lab, None

    def _topology_profile_scope(profile_id: str, permission: str):
        profile = topology_studio.get_profile(profile_id)
        if profile is None:
            return None, error("NOT_FOUND", "Topology profile not found", 404)
        denied = require_permission(permission, project_id=profile["project_id"])
        if denied is not None:
            return None, denied
        if profile.get("scope_type") != "LAB" or not profile.get("lab_id"):
            return None, error("INVALID_TOPOLOGY_SCOPE", "Provider operations require a Lab-scoped topology profile", 409)
        return profile, None

    @api.get("/providers/registry")
    def get_provider_registry():
        project_id = str(request.args.get("project_id", "")).strip()
        if not project_id:
            return error("INVALID_REQUEST", "project_id query parameter is required", 400)
        denied = require_permission("topology.read", project_id=project_id)
        if denied is not None:
            return denied
        # Local/read-only discovery: do not call controllers or resolve Vault secrets.
        return ok(topology_apply.provider_registry_snapshot(project_id))

    @api.get("/labs/<lab_id>/provider-binding")
    def get_topology_provider_binding(lab_id):
        _lab, denied = _provider_lab_scope(lab_id, "topology.read")
        if denied is not None:
            return denied
        return ok({"binding": topology_apply.get_binding(lab_id)})

    @api.put("/labs/<lab_id>/provider-binding")
    def put_topology_provider_binding(lab_id):
        _lab, denied = _provider_lab_scope(lab_id, "topology.provider.manage")
        if denied is not None:
            return denied
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "provider binding must be a JSON object", 400)
        provider_id = str(payload.get("provider_id") or "gns3").strip().lower()
        workspace_id = str(payload.get("provider_workspace_id") or payload.get("gns3_project_id") or "").strip()
        fields = {
            "provider_id": provider_id,
            "provider_workspace_id": workspace_id,
            "endpoint_url": str(payload.get("endpoint_url", "")).strip(),
            "controller_device_id": str(payload.get("controller_device_id", "")).strip(),
            "credential_id": str(payload.get("credential_id", "")).strip(),
        }
        if not all(fields.values()):
            return error("INVALID_REQUEST", "provider, endpoint, provider workspace, controller Device and API credential are required", 400)
        scope = "/api/v1/labs/" + lab_id + "/provider-binding"
        key, request_hash, cached, security_error = idempotency_preflight(scope, {"lab_id": lab_id, **fields})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            binding = topology_apply.bind(lab_id, **fields, actor=_topology_actor())
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyConflict as exc:
            return error("PROVIDER_BINDING_BLOCKED", str(exc), 409)
        except TopologyApplyError as exc:
            return error("PROVIDER_BINDING_FAILED", str(exc), 400)
        result = {"binding": binding}
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)

    @api.delete("/labs/<lab_id>/provider-binding")
    def delete_topology_provider_binding(lab_id):
        _lab, denied = _provider_lab_scope(lab_id, "topology.provider.manage")
        if denied is not None:
            return denied
        scope = "/api/v1/labs/" + lab_id + "/provider-binding/archive"
        key, request_hash, cached, security_error = idempotency_preflight(scope, {"lab_id": lab_id, "action": "ARCHIVE"})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            binding = topology_apply.archive_binding(lab_id, actor=_topology_actor())
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyError as exc:
            return error("PROVIDER_BINDING_ARCHIVE_FAILED", str(exc), 409)
        result = {"binding": binding}
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)

    @api.get("/labs/<lab_id>/provider-observations")
    def list_provider_observations(lab_id):
        lab, denied = _provider_lab_scope(lab_id, "topology.read")
        if denied is not None:
            return denied
        try:
            limit = int(request.args.get("limit", "40"))
            items = provider_observations.list_for_lab(lab_id, limit=limit)
        except (ValueError, ProviderObservationError) as exc:
            return error("INVALID_REQUEST", str(exc), 400)
        return ok({"items": items})

    @api.post("/labs/<lab_id>/provider-observations")
    def capture_provider_observation(lab_id):
        _lab, denied = _provider_lab_scope(lab_id, "topology.read")
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or payload:
            return error("INVALID_REQUEST", "provider observation capture accepts an empty JSON object only", 400)
        scope = "/api/v1/labs/" + lab_id + "/provider-observations"
        key, request_hash, cached, security_error = idempotency_preflight(
            scope, {"lab_id": lab_id, "operation": "capture-provider-observation"},
        )
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = provider_observations.capture(lab_id, actor=_topology_actor())
        except ProviderObservationNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except ProviderObservationError as exc:
            return error("PROVIDER_OBSERVATION_INVALID", str(exc), 409)
        idempotency_store_response(scope, key, request_hash, result, 201)
        return ok(result), 201

    @api.get("/labs/<lab_id>/provider-catalog")
    def get_topology_provider_catalog(lab_id):
        _lab, denied = _provider_lab_scope(lab_id, "topology.read")
        if denied is not None:
            return denied
        try:
            result = topology_apply.catalog(lab_id, actor=_topology_actor())
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyConflict as exc:
            return error("PROVIDER_CATALOG_BLOCKED", str(exc), 409)
        except TopologyApplyError as exc:
            return error("PROVIDER_CATALOG_FAILED", str(exc), 502)
        return ok(result)

    @api.get("/labs/<lab_id>/provider-nodes/<provider_node_id>/interfaces")
    def get_topology_provider_node_interfaces(lab_id, provider_node_id):
        _lab, denied = _provider_lab_scope(lab_id, "topology.read")
        if denied is not None:
            return denied
        try:
            result = topology_apply.provider_interfaces(
                lab_id, provider_node_id, actor=_topology_actor(),
            )
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyConflict as exc:
            return error("PROVIDER_INTERFACE_DISCOVERY_BLOCKED", str(exc), 409)
        except TopologyApplyError as exc:
            return error("PROVIDER_INTERFACE_DISCOVERY_FAILED", str(exc), 502)
        return ok(result)

    @api.post("/topologies/<profile_id>/plan")
    def plan_topology_apply(profile_id):
        _profile, denied = _topology_profile_scope(profile_id, "topology.read")
        if denied is not None:
            return denied
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "topology plan request must be a JSON object", 400)
        revision_id = str(payload.get("revision_id", "")).strip()
        if not revision_id:
            return error("INVALID_REQUEST", "revision_id is required", 400)
        try:
            result = topology_apply.plan(profile_id, revision_id, actor=_topology_actor())
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyConflict as exc:
            return error("TOPOLOGY_PLAN_BLOCKED", str(exc), 409)
        except TopologyApplyError as exc:
            return error("TOPOLOGY_PLAN_FAILED", str(exc), 502)
        return ok(result)

    @api.post("/topologies/<profile_id>/apply")
    def apply_topology_revision(profile_id):
        _profile, denied = _topology_profile_scope(profile_id, "topology.apply")
        if denied is not None:
            return denied
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "topology apply request must be a JSON object", 400)
        revision_id = str(payload.get("revision_id", "")).strip()
        expected_sha256 = str(payload.get("expected_sha256", "")).strip().lower()
        confirmed = payload.get("confirmed")
        if not revision_id or len(expected_sha256) != 64:
            return error("INVALID_REQUEST", "revision_id and expected_sha256 are required", 400)
        scope = "/api/v1/topologies/" + profile_id + "/apply"
        request_data = {
            "profile_id": profile_id, "revision_id": revision_id,
            "expected_sha256": expected_sha256, "confirmed": confirmed,
        }
        key, request_hash, cached, security_error = idempotency_preflight(scope, request_data)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = topology_apply.apply(
                profile_id, revision_id, expected_sha256=expected_sha256,
                confirmed=confirmed, actor=_topology_actor(),
            )
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyConflict as exc:
            return error("TOPOLOGY_APPLY_BLOCKED", str(exc), 409, {"plan": exc.plan})
        except TopologyApplyError as exc:
            return error("TOPOLOGY_APPLY_FAILED", str(exc), 502)
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)

    @api.get("/topologies/<profile_id>/reconciliation")
    def reconcile_topology_revision(profile_id):
        _profile, denied = _topology_profile_scope(profile_id, "topology.read")
        if denied is not None:
            return denied
        revision_id = str(request.args.get("revision_id", "")).strip()
        if not revision_id:
            return error("INVALID_REQUEST", "revision_id query parameter is required", 400)
        try:
            result = topology_apply.reconcile(profile_id, revision_id, actor=_topology_actor())
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyConflict as exc:
            return error("TOPOLOGY_RECONCILIATION_BLOCKED", str(exc), 409)
        except TopologyApplyError as exc:
            return error("TOPOLOGY_RECONCILIATION_FAILED", str(exc), 502)
        return ok(result)

    @api.get("/topologies/<profile_id>/applies")
    def list_topology_applies(profile_id):
        profile, denied = _topology_profile_scope(profile_id, "topology.read")
        if denied is not None:
            return denied
        return ok({"items": topology_apply.list_applies(profile["lab_id"])})

    @api.post("/topologies/<profile_id>/nodes/<logical_node_id>/<action>")
    def operate_topology_node(profile_id, logical_node_id, action):
        _profile, denied = _topology_profile_scope(profile_id, "topology.provider.operate")
        if denied is not None:
            return denied
        normalized_action = str(action or "").upper()
        if normalized_action not in {"START", "STOP"}:
            return error("INVALID_NODE_ACTION", "node action must be start or stop", 400)
        payload = request.get_json(silent=True)
        if payload is not None and not isinstance(payload, dict):
            return error("INVALID_REQUEST", "node operation body must be a JSON object", 400)
        scope = "/api/v1/topologies/" + profile_id + "/nodes/" + logical_node_id + "/" + normalized_action.lower()
        request_data = {"profile_id": profile_id, "logical_node_id": logical_node_id, "action": normalized_action}
        key, request_hash, cached, security_error = idempotency_preflight(scope, request_data)
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response), cached.status_code
        try:
            result = topology_apply.operate_node(
                profile_id, logical_node_id, action=normalized_action, actor=_topology_actor(),
            )
        except TopologyApplyNotFound as exc:
            return error("NOT_FOUND", str(exc), 404)
        except TopologyApplyConflict as exc:
            return error("PROVIDER_NODE_OPERATION_BLOCKED", str(exc), 409)
        except TopologyApplyError as exc:
            return error("PROVIDER_NODE_OPERATION_FAILED", str(exc), 502)
        idempotency_store_response(scope, key, request_hash, result, 200)
        return ok(result)


    @api.get("/labs/<lab_id>/provisioning-plan")
    def wifi_lab_provisioning_plan(lab_id):
        lab=lab_repository.get(lab_id)
        if lab is None:
            return error("NOT_FOUND","Lab not found",404)
        denied=require_permission("topology.read",project_id=lab.project_id)
        if denied is not None:
            return denied
        try:
            return ok(wifi_lab_provisioner.plan(
                lab_id,actor=str((session.get("netregress_user") or {}).get("username","local")),
            ))
        except WiFiLabProvisioningNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except WiFiLabProvisioningError as exc:
            return error("WIFI_LAB_PROVISIONING_FAILED",str(exc),409)

    @api.post("/labs/<lab_id>/provision")
    def apply_wifi_lab_provisioning(lab_id):
        lab=lab_repository.get(lab_id)
        if lab is None:
            return error("NOT_FOUND","Lab not found",404)
        denied=require_permission("topology.provider.operate",project_id=lab.project_id)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        confirmed=payload.get("confirmed") is True if isinstance(payload,dict) else False
        if not confirmed:
            return error("EXPLICIT_CONFIRMATION_REQUIRED","Set confirmed=true after reviewing the read-only provisioning plan",409)
        scope="/api/v1/labs/"+lab_id+"/provision"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"lab_id":lab_id,"confirmed":confirmed})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        try:
            result=wifi_lab_provisioner.apply(
                lab_id,confirmed=True,
                actor=str((session.get("netregress_user") or {}).get("username","local")),
            )
        except WiFiLabProvisioningNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except WiFiLabProvisioningConflict as exc:
            return error("WIFI_LAB_PROVISIONING_CONFLICT",str(exc),409)
        except WiFiLabProvisioningError as exc:
            return error("WIFI_LAB_PROVISIONING_FAILED",str(exc),502)
        idempotency_store_response(scope,key,request_hash,result,200)
        return ok(result)

    @api.put("/projects/<project_id>/governance-policy")
    def update_project_governance_policy(project_id):
        denied=require_permission("projects.manage",project_id=project_id)
        if denied is not None:
            return denied
        project=project_repository.get(project_id)
        if project is None:
            return error("NOT_FOUND","Project not found",404)
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict):
            return error("INVALID_REQUEST","Request body must be a JSON object",400)
        mode=str(payload.get("governance_mode","")).strip().upper()
        if mode not in ("STANDARD","CONTROLLED"):
            return error("INVALID_REQUEST","governance_mode must be STANDARD or CONTROLLED",400)
        scope="/api/v1/projects/"+project_id+"/governance-policy"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"project_id":project_id,"governance_mode":mode})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        now_iso=datetime.now(timezone.utc).isoformat()
        with query.database.transaction(immediate=True) as conn:
            conn.execute(
                "UPDATE projects SET governance_mode=?,updated_at=? WHERE project_id=?",
                (mode,now_iso,project_id),
            )
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        identity.record_audit(actor,"PROJECT_GOVERNANCE_UPDATED","PROJECT",project_id,{"governance_mode":mode})
        result=serialize_project(project_repository.get(project_id))
        idempotency_store_response(scope,key,request_hash,result,200)
        return ok(result)

    @api.get("/labs/<lab_id>/lifecycle")
    def get_lab_lifecycle(lab_id):
        lab=lab_repository.get(lab_id)
        if lab is None:
            return error("NOT_FOUND","Lab not found",404)
        denied=require_permission("topology.read",project_id=lab.project_id)
        if denied is not None:
            return denied
        try:
            return ok(lab_lifecycle.get_lifecycle(lab_id))
        except LabLifecycleNotFound as exc:
            return error("NOT_FOUND",str(exc),404)

    @api.post("/labs/<lab_id>/discover")
    def discover_lab_provider(lab_id):
        lab=lab_repository.get(lab_id)
        if lab is None:
            return error("NOT_FOUND","Lab not found",404)
        denied=require_permission("topology.provider.operate",project_id=lab.project_id)
        if denied is not None:
            return denied
        scope="/api/v1/labs/"+lab_id+"/discover"
        key,request_hash,cached,security_error=idempotency_preflight(scope,{"lab_id":lab_id})
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        try:
            result=lab_lifecycle.probe_and_discover(lab_id,actor=actor)
        except LabLifecycleNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except LabLifecycleError as exc:
            return error("LAB_DISCOVERY_FAILED",str(exc),409)
        idempotency_store_response(scope,key,request_hash,result,200)
        return ok(result)

    @api.post("/labs/<lab_id>/runtime")
    def transition_lab_runtime(lab_id):
        lab=lab_repository.get(lab_id)
        if lab is None:
            return error("NOT_FOUND","Lab not found",404)
        denied=require_permission("labs.manage",project_id=lab.project_id)
        if denied is not None:
            return denied
        payload=request.get_json(silent=True) or {}
        if not isinstance(payload,dict) or not str(payload.get("runtime_state","")).strip():
            return error("INVALID_REQUEST","runtime_state is required",400)
        target_state=str(payload.get("runtime_state","")).strip().upper()
        summary=payload.get("summary") if isinstance(payload.get("summary"),dict) else None
        provision_profile=payload.get("provision_profile")
        controller_version=payload.get("controller_version")
        scope="/api/v1/labs/"+lab_id+"/runtime"
        key,request_hash,cached,security_error=idempotency_preflight(
            scope,{"lab_id":lab_id,"runtime_state":target_state,"summary":summary},
        )
        if security_error is not None:
            return security_error
        if cached is not None:
            return jsonify(cached.response),cached.status_code
        actor=str((session.get("netregress_user") or {}).get("username","local"))
        try:
            result=lab_lifecycle.transition_runtime(
                lab_id,target_state,actor=actor,summary=summary,
                provision_profile=str(provision_profile) if provision_profile is not None else None,
                controller_version=str(controller_version) if controller_version is not None else None,
                require_evidence=True,
            )
        except LabLifecycleNotFound as exc:
            return error("NOT_FOUND",str(exc),404)
        except LabLifecycleEvidenceError as exc:
            return error("EVIDENCE_REQUIRED",str(exc),409)
        except LabLifecycleTransitionError as exc:
            return error("INVALID_RUNTIME_TRANSITION",str(exc),409)
        idempotency_store_response(scope,key,request_hash,result,200)
        return ok(result)

    @api.post("/preflight/run")
    def preflight_run():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "preflight payload must be a JSON object", 400)
        raw = session.get("netregress_user") or {}
        wildcard = session.get("netregress_user") is None or tuple(raw.get("projects", ())) == ("*",)
        project_id = str(payload.get("project_id", "")).strip() or None
        lab_id = str(payload.get("lab_id", "")).strip() or None
        if not wildcard and (not project_id or not lab_id):
            return error("PROJECT_AND_LAB_REQUIRED", "Select a Project and one of its Labs before checking run preflight", 400)
        denied = require("execute", project_id=project_id, global_scope=project_id is None)
        if denied is not None:
            return denied
        tests = tuple(str(x) for x in (payload.get("tests") or ()))
        firmware = str(payload.get("firmware_version", "v1.0"))
        perf_rev = str(payload.get("performance_policy_revision_id") or "").strip() or None
        report = preflight.evaluate_run_preflight(
            project_id=project_id,
            lab_id=lab_id,
            tests=tests,
            firmware_version=firmware,
            performance_policy_revision_id=perf_rev,
        )
        return ok(report)

    @api.post("/preflight/configuration/<profile_id>/impact")
    def preflight_configuration_impact(profile_id):
        _item, denied = _configuration_profile_permission(profile_id, "configurations.read")
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "preflight payload must be a JSON object", 400)
        revision_id = str(payload.get("revision_id") or "").strip() or None
        action = str(payload.get("action") or "publish").strip().lower()
        if action not in {"publish", "deploy"}:
            return error("INVALID_REQUEST", "action must be 'publish' or 'deploy'", 400)
        try:
            report = preflight.evaluate_config_impact(profile_id, revision_id=revision_id, action=action)
        except PreflightNotFoundError as exc:
            return error("NOT_FOUND", str(exc), 404)
        return ok(report)

    @api.post("/preflight/network-intent/<profile_id>/impact")
    def preflight_network_intent_impact(profile_id):
        profile = network_intent.get_profile(profile_id)
        if profile is None:
            return error("NOT_FOUND", "Network intent profile not found", 404)
        denied = require_permission("network_intent.read", project_id=profile["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "preflight payload must be a JSON object", 400)
        revision_id = str(payload.get("revision_id") or "").strip() or None
        try:
            report = preflight.evaluate_intent_impact(profile_id, revision_id=revision_id)
        except PreflightNotFoundError as exc:
            return error("NOT_FOUND", str(exc), 404)
        return ok(report)

    @api.post("/preflight/pipelines/<pipeline_id>")
    def preflight_pipeline(pipeline_id):
        pipe = pipeline_service.get_pipeline(pipeline_id)
        if pipe is None:
            return error("NOT_FOUND", "Pipeline not found", 404)
        denied = require_permission("pipelines.read", project_id=pipe["project_id"])
        if denied is not None:
            return denied
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return error("INVALID_REQUEST", "preflight payload must be a JSON object", 400)
        revision_id = str(payload.get("revision_id") or "").strip() or None
        try:
            report = preflight.evaluate_pipeline_preflight(pipeline_id, revision_id=revision_id)
        except PreflightNotFoundError as exc:
            return error("NOT_FOUND", str(exc), 404)
        return ok(report)

    @api.get("/feature-flags")
    def list_feature_flags():
        project_id=str(request.args.get("project_id","")).strip() or None
        denied=require_permission("workspace.read",project_id=project_id,global_scope=project_id is None)
        if denied is not None:
            return denied
        return ok({"items":feature_flags.list_flags(project_id=project_id)})

    @api.get("/workers")
    def list_worker_heartbeats():
        denied=require_permission("workspace.read",global_scope=True)
        if denied is not None:
            return denied
        from lib.services.worker_monitor import WorkerMonitorService
        return ok(WorkerMonitorService(query.database).list_workers())

    ctx = ApiContext(
        auth=auth,
        login_limiter=login_limiter,
        security_posture=security_posture,
        project_repository=project_repository,
        lab_repository=lab_repository,
        pipeline_service=pipeline_service,
        infrastructure_automation=infrastructure_automation,
        preflight=preflight,
        change_orchestration=change_orchestration,
        feature_flags=feature_flags,
        identity=identity,
        change_requests=change_requests,
        topology_device_sync=topology_device_sync,
        drift_detection=drift_detection,
        deploy_readiness=deploy_readiness,
        project_knowledge=project_knowledge,
        evidence_search=evidence_search,
        oidc_identity=oidc_identity,
        integration_outbox=integration_outbox,
        firmware_compatibility=firmware_compatibility,
        user_layouts=user_layouts,
        establish_user_session=establish_user_session,
        ok=ok,
        error=error,
        require_permission=require_permission,
        idempotency_preflight=idempotency_preflight,
        idempotency_store_response=idempotency_store_response,
    )
    register_pipeline_routes(api, ctx)
    register_infrastructure_routes(api, ctx)
    register_security_routes(api, ctx)
    register_change_routes(api, ctx)
    register_knowledge_routes(api, ctx)

    return api

def create_query(database_path:str|Path)->DashboardQueryService:return DashboardQueryService(SQLiteDatabase(database_path))
