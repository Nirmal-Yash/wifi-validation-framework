"""Enterprise HTTPS connectors with SSRF/egress allowlisting, mTLS, and Vault secret resolution."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
import secrets
import ssl
import tempfile
from typing import Any, Callable, Mapping
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from lib.services.api_security import RequestSecurityError, validate_https_endpoint


class IntegrationConnectorError(RuntimeError):
    """Raised when an enterprise integration call fails validation or remote delivery."""


class EgressHttpClient:
    """Outbound HTTPS client enforcing egress allowlists, Vault credentials, optional mTLS, and audit logging."""

    def __init__(
        self,
        database: Any,
        *,
        credential_vault: Any | None = None,
        transport: Callable[[str, str, Mapping[str, str], bytes | None, ssl.SSLContext], tuple[int, bytes]] | None = None,
    ) -> None:
        self.database = database
        self.credential_vault = credential_vault
        self._transport = transport

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    def resolve_vault_secret(self, credential_id: str | None) -> tuple[str | None, str | None]:
        """Resolve (username, secret) transiently from CredentialVaultService without writing plaintext to DB."""
        if not credential_id or self.credential_vault is None:
            return None, None
        raw = self.credential_vault._get_raw(str(credential_id))
        if raw is None:
            return None, None
        secret = self.credential_vault.secret_store.get(raw["secret_reference"])
        return raw.get("username"), secret

    def _validate_target(self, url: str, allowed_host: str, *, allow_private_egress: bool) -> str:
        parsed = urlparse(str(url or "").strip())
        host = str(parsed.hostname or "").lower()
        clean_allowed = str(allowed_host or "").strip().lower()
        if not host or host != clean_allowed:
            raise IntegrationConnectorError(
                f"Outbound URL host {host!r} is not on endpoint egress allowlist {clean_allowed!r}"
            )
        if allow_private_egress:
            if parsed.scheme.lower() not in {"https", "http"} or parsed.username or parsed.password:
                raise IntegrationConnectorError("Invalid private egress URL format or embedded credentials")
            return parsed.geturl()
        try:
            return validate_https_endpoint(str(url))
        except RequestSecurityError as exc:
            raise IntegrationConnectorError(str(exc)) from exc

    def _audit_egress(
        self,
        *,
        connector_type: str,
        endpoint_id: str,
        url: str,
        status_code: int | None,
        success: bool,
        detail: str = "",
    ) -> None:
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT INTO audit_events(
                    audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at
                ) VALUES(?,?,?,?,?,?,?)""",
                (
                    "AUD-" + secrets.token_hex(12),
                    f"connector:{connector_type.lower()}",
                    "INTEGRATION_CALL",
                    "INTEGRATION_ENDPOINT",
                    endpoint_id,
                    json.dumps(
                        {
                            "connector_type": connector_type,
                            "url": url,
                            "status_code": status_code,
                            "success": success,
                            "detail": detail[:240],
                        },
                        sort_keys=True,
                        separators=(",", ":"),
                    ),
                    self._now(),
                ),
            )

    def request(
        self,
        endpoint: Mapping[str, Any],
        *,
        method: str,
        path: str,
        headers: Mapping[str, str] | None = None,
        json_body: Mapping[str, Any] | None = None,
    ) -> tuple[int, dict[str, Any]]:
        base = str(endpoint.get("base_url") or "").rstrip("/")
        clean_path = "/" + str(path or "").lstrip("/")
        target_url = self._validate_target(
            f"{base}{clean_path}",
            str(endpoint.get("allowed_host") or ""),
            allow_private_egress=bool(endpoint.get("allow_private_egress")),
        )
        req_headers = {"Accept": "application/json", **dict(headers or {})}
        payload_bytes: bytes | None = None
        if json_body is not None:
            payload_bytes = json.dumps(dict(json_body), sort_keys=True, separators=(",", ":")).encode("utf-8")
            req_headers.setdefault("Content-Type", "application/json")

        ctx = ssl.create_default_context()
        temp_files: list[str] = []
        mtls_cred_id = endpoint.get("mtls_cert_credential_id")
        if mtls_cred_id:
            _, pem_bundle = self.resolve_vault_secret(str(mtls_cred_id))
            if pem_bundle:
                with tempfile.NamedTemporaryFile("w", encoding="utf-8", delete=False) as tf:
                    tf.write(pem_bundle)
                    cert_path = tf.name
                temp_files.append(cert_path)
                ctx.load_cert_chain(certfile=cert_path)

        status_code = 0
        try:
            if self._transport is not None:
                status_code, raw_bytes = self._transport(method.upper(), target_url, req_headers, payload_bytes, ctx)
            else:
                req = Request(target_url, data=payload_bytes, method=method.upper(), headers=req_headers)
                with urlopen(req, timeout=15, context=ctx) as resp:  # nosec - validated against allowlist & validate_https_endpoint
                    status_code = int(getattr(resp, "status", 200))
                    raw_bytes = resp.read()
        except HTTPError as exc:
            err_body = exc.read().decode("utf-8", "replace")
            self._audit_egress(
                connector_type=str(endpoint["connector_type"]),
                endpoint_id=str(endpoint["endpoint_id"]),
                url=target_url,
                status_code=exc.code,
                success=False,
                detail=err_body,
            )
            raise IntegrationConnectorError(f"HTTP {exc.code} from {endpoint['name']}: {err_body[:200]}") from exc
        except (URLError, OSError, IntegrationConnectorError) as exc:
            self._audit_egress(
                connector_type=str(endpoint["connector_type"]),
                endpoint_id=str(endpoint["endpoint_id"]),
                url=target_url,
                status_code=None,
                success=False,
                detail=str(exc),
            )
            raise IntegrationConnectorError(f"Connector transport error for {endpoint['name']}: {exc}") from exc
        finally:
            for p in temp_files:
                try:
                    os.unlink(p)
                except OSError:
                    pass

        self._audit_egress(
            connector_type=str(endpoint["connector_type"]),
            endpoint_id=str(endpoint["endpoint_id"]),
            url=target_url,
            status_code=status_code,
            success=200 <= status_code < 300,
        )
        if not 200 <= status_code < 300:
            raise IntegrationConnectorError(f"Unexpected status {status_code} from {endpoint['name']}")
        parsed_body: dict[str, Any] = {}
        if raw_bytes:
            try:
                decoded = json.loads(raw_bytes.decode("utf-8"))
                parsed_body = decoded if isinstance(decoded, dict) else {"result": decoded}
            except ValueError:
                parsed_body = {"raw": raw_bytes.decode("utf-8", "replace")}
        return status_code, parsed_body


def verify_webhook_hmac(secret: str, raw_body: bytes, signature_header: str | None) -> bool:
    """Constant-time verification of `sha256=<hex>` webhook signature headers."""
    if not secret or not signature_header:
        return False
    provided = str(signature_header).strip()
    if provided.startswith("sha256="):
        provided = provided[7:]
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, provided)


class ServiceNowConnector:
    """ServiceNow ITSM Change Management, Security Incident, and CMDB CI synchronization."""

    def __init__(self, http_client: EgressHttpClient) -> None:
        self.http = http_client

    def _auth_headers(self, endpoint: Mapping[str, Any]) -> dict[str, str]:
        import base64

        username, secret = self.http.resolve_vault_secret(endpoint.get("credential_id"))
        if username and secret:
            token = base64.b64encode(f"{username}:{secret}".encode("utf-8")).decode("ascii")
            return {"Authorization": f"Basic {token}"}
        if secret:
            return {"Authorization": f"Bearer {secret}"}
        return {}

    def dispatch_event(self, endpoint: Mapping[str, Any], event_type: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        headers = self._auth_headers(endpoint)
        cfg = endpoint.get("config") or {}
        if event_type in {"CHANGE_READY_FOR_APPROVAL", "CHANGE_DEPLOYED"}:
            body = {
                "short_description": f"[NetRegress] {payload.get('title', payload.get('change_id', 'Change'))}",
                "description": json.dumps(dict(payload), sort_keys=True),
                "category": "Network",
                "assignment_group": cfg.get("assignment_group", "Network Operations"),
                "correlation_id": str(payload.get("change_id") or ""),
                "risk": str(payload.get("risk_level") or "Moderate"),
            }
            _status, res = self.http.request(endpoint, method="POST", path="/api/sn_chg_rest/change", headers=headers, json_body=body)
            return res
        if event_type == "DRIFT_SECURITY":
            body = {
                "short_description": f"[NetRegress Security Drift] {payload.get('device_id', 'device')}",
                "description": json.dumps(dict(payload), sort_keys=True),
                "urgency": "1",
                "impact": "1",
                "category": "Security",
                "correlation_id": str(payload.get("drift_id") or ""),
            }
            _status, res = self.http.request(endpoint, method="POST", path="/api/now/table/incident", headers=headers, json_body=body)
            return res
        body = {
            "name": payload.get("device_name") or payload.get("device_id"),
            "firmware_version": payload.get("firmware_version"),
            "model_number": payload.get("hardware_model"),
            "location": payload.get("location"),
        }
        _status, res = self.http.request(endpoint, method="POST", path="/api/now/table/cmdb_ci_netgear", headers=headers, json_body=body)
        return res


class SplunkHecConnector:
    """Splunk HTTP Event Collector forwarder for immutable Audit, Drift, and Preflight events."""

    def __init__(self, http_client: EgressHttpClient) -> None:
        self.http = http_client

    def dispatch_event(self, endpoint: Mapping[str, Any], event_type: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        _, token = self.http.resolve_vault_secret(endpoint.get("credential_id"))
        headers = {"Authorization": f"Splunk {token}"} if token else {}
        cfg = endpoint.get("config") or {}
        event_envelope = {
            "sourcetype": cfg.get("sourcetype", "netregress:governance"),
            "index": cfg.get("index", "netops"),
            "source": "netregress-control-plane",
            "event": {
                "event_type": event_type,
                **dict(payload),
            },
        }
        _status, res = self.http.request(endpoint, method="POST", path="/services/collector/event", headers=headers, json_body=event_envelope)
        return res


class CatalystCenterConnector:
    """Cisco Catalyst Center (DNA Center) live inventory & SWIM firmware matrix synchronizer."""

    def __init__(self, http_client: EgressHttpClient) -> None:
        self.http = http_client

    def fetch_inventory_and_swim(self, endpoint: Mapping[str, Any]) -> dict[str, Any]:
        import base64

        username, secret = self.http.resolve_vault_secret(endpoint.get("credential_id"))
        auth_headers: dict[str, str] = {}
        if username and secret:
            basic = base64.b64encode(f"{username}:{secret}".encode("utf-8")).decode("ascii")
            auth_headers["Authorization"] = f"Basic {basic}"
        elif secret:
            auth_headers["Authorization"] = f"Bearer {secret}"

        _st, token_res = self.http.request(endpoint, method="POST", path="/dna/system/api/v1/auth/token", headers=auth_headers, json_body={})
        dna_token = str(token_res.get("Token") or secret or "")
        api_headers = {"X-Auth-Token": dna_token} if dna_token else auth_headers
        _s1, inv_res = self.http.request(endpoint, method="GET", path="/dna/intent/api/v1/network-device", headers=api_headers)
        _s2, swim_res = self.http.request(endpoint, method="GET", path="/dna/intent/api/v1/image/importation", headers=api_headers)
        return {
            "devices": list(inv_res.get("response") or inv_res.get("devices") or []),
            "images": list(swim_res.get("response") or swim_res.get("images") or []),
        }


class WebhookAlertConnector:
    """PagerDuty Events v2 and Slack Incoming Webhook dispatcher."""

    def __init__(self, http_client: EgressHttpClient) -> None:
        self.http = http_client

    def dispatch_event(self, endpoint: Mapping[str, Any], event_type: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        connector_type = str(endpoint.get("connector_type") or "").upper()
        _, secret = self.http.resolve_vault_secret(endpoint.get("credential_id"))
        if connector_type == "PAGERDUTY":
            body = {
                "routing_key": secret or "",
                "event_action": "resolve" if event_type == "DRIFT_RESOLVED" else "trigger",
                "dedup_key": str(payload.get("drift_id") or payload.get("entity_id") or "netregress"),
                "payload": {
                    "summary": f"[NetRegress] {event_type}: {payload.get('device_id') or payload.get('change_id') or ''}",
                    "severity": "critical" if event_type == "DRIFT_SECURITY" else "warning",
                    "source": "netregress",
                    "custom_details": dict(payload),
                },
            }
            _st, res = self.http.request(endpoint, method="POST", path="/v2/enqueue", json_body=body)
            return res
        cfg = endpoint.get("config") or {}
        webhook_path = str(cfg.get("webhook_path") or "/services/webhook")
        body = {
            "text": f"*NetRegress {event_type}*: `{payload.get('entity_id') or payload.get('drift_id') or payload.get('change_id') or 'event'}`",
        }
        _st, res = self.http.request(endpoint, method="POST", path=webhook_path, json_body=body)
        return res
