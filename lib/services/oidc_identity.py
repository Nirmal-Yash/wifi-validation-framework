"""Enterprise OIDC (Microsoft Entra ID / Google / Generic) Authorization Code + PKCE service."""
from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
import secrets
import ssl
from typing import Any, Callable, Mapping
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from lib.services.api_security import RequestSecurityError, validate_https_endpoint

_PROVIDER_TYPES = frozenset({"ENTRA_ID", "GOOGLE", "GENERIC_OIDC"})


class OidcError(ValueError):
    """OIDC configuration, token validation, or authentication error."""


class OidcNotFound(LookupError):
    """Requested OIDC provider or auth state was not found."""


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padded = segment + "=" * ((4 - len(segment) % 4) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def verify_rs256_jwt(
    token: str,
    *,
    jwks_keys: list[Mapping[str, Any]],
    expected_issuer: str,
    expected_audience: str,
    expected_nonce: str | None = None,
    now_epoch: int | None = None,
) -> dict[str, Any]:
    """Strictly verify RS256 OIDC ID/access token against JWKS without accepting alg=none or HMAC."""
    parts = str(token or "").split(".")
    if len(parts) != 3:
        raise OidcError("OIDC ID token is not a valid 3-part JWS")
    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        signature = _b64url_decode(sig_b64)
    except Exception as exc:
        raise OidcError("OIDC ID token encoding is malformed") from exc

    alg = str(header.get("alg") or "")
    if alg != "RS256":
        raise OidcError(f"Unsupported or disallowed JWT algorithm {alg!r}; only RS256 is accepted")

    kid = header.get("kid")
    candidates = [k for k in jwks_keys if not kid or k.get("kid") == kid]
    if not candidates:
        raise OidcError("No matching RSA signing key found in OIDC JWKS")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    verified = False
    for jwk in candidates:
        if str(jwk.get("kty") or "") != "RSA":
            continue
        try:
            n_int = int.from_bytes(_b64url_decode(str(jwk["n"])), "big")
            e_int = int.from_bytes(_b64url_decode(str(jwk["e"])), "big")
            pub_key = rsa.RSAPublicNumbers(e_int, n_int).public_key()
            pub_key.verify(signature, signing_input, padding.PKCS1v15(), hashes.SHA256())
            verified = True
            break
        except (InvalidSignature, KeyError, ValueError):
            continue
    if not verified:
        raise OidcError("OIDC ID token signature verification failed")

    now_ts = int(now_epoch if now_epoch is not None else datetime.now(timezone.utc).timestamp())
    exp = claims.get("exp")
    if not isinstance(exp, (int, float)) or int(exp) <= now_ts - 30:
        raise OidcError("OIDC ID token has expired")
    nbf = claims.get("nbf")
    if isinstance(nbf, (int, float)) and int(nbf) > now_ts + 60:
        raise OidcError("OIDC ID token is not yet valid")

    iss = str(claims.get("iss") or "").rstrip("/")
    if iss != str(expected_issuer or "").rstrip("/"):
        raise OidcError(f"OIDC token issuer mismatch: {iss!r}")

    aud = claims.get("aud")
    aud_list = list(aud) if isinstance(aud, list) else [aud]
    if expected_audience not in aud_list:
        raise OidcError("OIDC token audience mismatch")

    if expected_nonce is not None and str(claims.get("nonce") or "") != expected_nonce:
        raise OidcError("OIDC token nonce mismatch")

    return claims


class OidcIdentityService:
    """Backend-anchored OIDC PKCE workflow supporting Entra ID, Google, and local fallback."""

    def __init__(
        self,
        database: Any,
        *,
        credential_vault: Any | None = None,
        http_get: Callable[[str], Mapping[str, Any]] | None = None,
        http_post_form: Callable[[str, Mapping[str, str]], Mapping[str, Any]] | None = None,
        allow_insecure_test_urls: bool = False,
    ) -> None:
        self.database = database
        self.credential_vault = credential_vault
        self.allow_insecure_test_urls = bool(allow_insecure_test_urls)
        self._http_get = http_get or self._default_http_get
        self._http_post_form = http_post_form or self._default_http_post_form
        self._discovery_cache: dict[str, dict[str, Any]] = {}

    @staticmethod
    def _now() -> datetime:
        return datetime.now(timezone.utc)

    def _validate_url(self, url: str) -> str:
        text_url = str(url or "").strip()
        if self.allow_insecure_test_urls and text_url.startswith(("http://127.0.0.1", "https://127.0.0.1", "https://localhost")):
            return text_url
        try:
            return validate_https_endpoint(text_url)
        except RequestSecurityError as exc:
            raise OidcError(str(exc)) from exc

    @staticmethod
    def _default_http_get(url: str) -> Mapping[str, Any]:
        req = Request(url, method="GET", headers={"Accept": "application/json"})
        ctx = ssl.create_default_context()
        try:
            with urlopen(req, timeout=10, context=ctx) as resp:  # nosec - URL validated via validate_https_endpoint
                return json.loads(resp.read().decode("utf-8"))
        except (HTTPError, URLError, ValueError, OSError) as exc:
            raise OidcError(f"OIDC metadata request failed: {exc}") from exc

    @staticmethod
    def _default_http_post_form(url: str, data: Mapping[str, str]) -> Mapping[str, Any]:
        encoded = urlencode(dict(data)).encode("utf-8")
        req = Request(
            url,
            data=encoded,
            method="POST",
            headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        )
        ctx = ssl.create_default_context()
        try:
            with urlopen(req, timeout=10, context=ctx) as resp:  # nosec - URL validated via validate_https_endpoint
                return json.loads(resp.read().decode("utf-8"))
        except (HTTPError, URLError, ValueError, OSError) as exc:
            raise OidcError(f"OIDC token exchange failed: {exc}") from exc

    @staticmethod
    def _serialize_provider(row: Any, *, include_config: bool = True) -> dict[str, Any]:
        item = {
            "provider_id": row["provider_id"],
            "provider_type": row["provider_type"],
            "display_name": row["display_name"],
            "issuer_url": row["issuer_url"],
            "enabled": bool(row["enabled"]),
            "default_role_id": row["default_role_id"],
            "scopes": row["scopes"],
        }
        if include_config:
            try:
                domains = json.loads(row["allowed_domains_json"] or "[]")
            except ValueError:
                domains = []
            item.update({
                "client_id": row["client_id"],
                "client_secret_credential_id": row["client_secret_credential_id"],
                "tenant_id": row["tenant_id"],
                "allowed_domains": domains,
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                "created_by": row["created_by"],
            })
        return item

    def list_public_providers(self) -> list[dict[str, Any]]:
        with self.database.connection() as conn:
            rows = conn.execute(
                "SELECT * FROM oidc_providers WHERE enabled = 1 ORDER BY display_name COLLATE NOCASE"
            ).fetchall()
        return [
            {
                "provider_id": r["provider_id"],
                "provider_type": r["provider_type"],
                "display_name": r["display_name"],
                "issuer_url": r["issuer_url"],
            }
            for r in rows
        ]

    def list_providers(self) -> list[dict[str, Any]]:
        with self.database.connection() as conn:
            rows = conn.execute("SELECT * FROM oidc_providers ORDER BY created_at DESC").fetchall()
        return [self._serialize_provider(r) for r in rows]

    def get_provider(self, provider_id: str) -> dict[str, Any]:
        with self.database.connection() as conn:
            row = conn.execute(
                "SELECT * FROM oidc_providers WHERE provider_id = ?",
                (provider_id,),
            ).fetchone()
        if row is None:
            raise OidcNotFound(f"OIDC provider not found: {provider_id}")
        return self._serialize_provider(row)

    def create_provider(self, payload: Mapping[str, Any], *, actor: str) -> dict[str, Any]:
        ptype = str(payload.get("provider_type") or "").strip().upper()
        if ptype not in _PROVIDER_TYPES:
            raise OidcError("provider_type must be ENTRA_ID, GOOGLE, or GENERIC_OIDC")
        display_name = str(payload.get("display_name") or "").strip()[:120]
        client_id = str(payload.get("client_id") or "").strip()[:256]
        issuer_url = str(payload.get("issuer_url") or "").strip().rstrip("/")
        tenant_id = str(payload.get("tenant_id") or "").strip()[:128] or None
        if ptype == "GOOGLE" and not issuer_url:
            issuer_url = "https://accounts.google.com"
        if ptype == "ENTRA_ID" and not issuer_url and tenant_id:
            issuer_url = f"https://login.microsoftonline.com/{tenant_id}/v2.0"
        if not all((display_name, client_id, issuer_url)):
            raise OidcError("display_name, client_id, and issuer_url are required")
        self._validate_url(issuer_url)
        provider_id = str(payload.get("provider_id") or f"oidc_{secrets.token_hex(8)}").strip()[:64]
        allowed_domains = payload.get("allowed_domains") or []
        if not isinstance(allowed_domains, list):
            raise OidcError("allowed_domains must be an array")
        clean_domains = [str(d).strip().lower() for d in allowed_domains if str(d).strip()]
        default_role = str(payload.get("default_role_id") or "global_viewer").strip()[:64]
        scopes = str(payload.get("scopes") or "openid email profile").strip()[:256]
        cred_id = str(payload.get("client_secret_credential_id") or "").strip()[:128] or None
        enabled = 1 if payload.get("enabled", True) else 0
        now = self._now().isoformat()
        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT INTO oidc_providers(
                    provider_id, provider_type, display_name, issuer_url, client_id,
                    client_secret_credential_id, tenant_id, allowed_domains_json,
                    default_role_id, scopes, enabled, created_at, updated_at, created_by
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    provider_id, ptype, display_name, issuer_url, client_id,
                    cred_id, tenant_id, json.dumps(clean_domains),
                    default_role, scopes, enabled, now, now, str(actor or "owner")[:128],
                ),
            )
        return self.get_provider(provider_id)

    def fetch_discovery(self, provider: Mapping[str, Any]) -> dict[str, Any]:
        issuer = str(provider["issuer_url"]).rstrip("/")
        if issuer in self._discovery_cache:
            return self._discovery_cache[issuer]
        well_known = self._validate_url(f"{issuer}/.well-known/openid-configuration")
        doc = dict(self._http_get(well_known))
        for required_key in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
            if not doc.get(required_key):
                raise OidcError(f"OIDC discovery document missing {required_key}")
            self._validate_url(str(doc[required_key]))
        self._discovery_cache[issuer] = doc
        return doc

    def start_authorization(self, provider_id: str, *, redirect_uri: str) -> dict[str, Any]:
        provider = self.get_provider(provider_id)
        if not provider["enabled"]:
            raise OidcError("OIDC provider is disabled")
        discovery = self.fetch_discovery(provider)
        state = _b64url_encode(secrets.token_bytes(24))
        verifier = _b64url_encode(secrets.token_bytes(48))
        nonce = _b64url_encode(secrets.token_bytes(24))
        challenge = _b64url_encode(hashlib.sha256(verifier.encode("ascii")).digest())
        expires_at = (self._now() + timedelta(minutes=10)).isoformat()

        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT INTO oidc_auth_states(
                    state_id, provider_id, code_verifier, nonce, redirect_uri, expires_at
                ) VALUES(?,?,?,?,?,?)""",
                (state, provider_id, verifier, nonce, str(redirect_uri), expires_at),
            )

        query = urlencode({
            "response_type": "code",
            "client_id": provider["client_id"],
            "redirect_uri": redirect_uri,
            "scope": provider["scopes"],
            "state": state,
            "nonce": nonce,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        })
        sep = "&" if "?" in str(discovery["authorization_endpoint"]) else "?"
        return {
            "provider_id": provider_id,
            "state": state,
            "authorization_url": f"{discovery['authorization_endpoint']}{sep}{query}",
            "expires_at": expires_at,
        }

    def _resolve_client_secret(self, provider: Mapping[str, Any]) -> str | None:
        cred_id = provider.get("client_secret_credential_id")
        if not cred_id or self.credential_vault is None:
            return None
        try:
            raw = self.credential_vault._get_raw(str(cred_id))
            if raw and self.credential_vault.secret_store is not None:
                return self.credential_vault.secret_store.get(raw["secret_reference"])
        except Exception:
            return None
        return None

    def complete_callback(
        self,
        provider_id: str,
        *,
        code: str,
        state: str,
        redirect_uri: str | None = None,
        identity_store: Any,
    ) -> dict[str, Any]:
        provider = self.get_provider(provider_id)
        if not provider["enabled"]:
            raise OidcError("OIDC provider is disabled")
        now_dt = self._now()
        with self.database.transaction(immediate=True) as conn:
            row = conn.execute(
                "SELECT * FROM oidc_auth_states WHERE state_id = ? AND provider_id = ?",
                (state, provider_id),
            ).fetchone()
            if row is None:
                raise OidcError("OIDC state not found or invalid")
            if row["consumed_at"] is not None:
                raise OidcError("OIDC state has already been consumed")
            if datetime.fromisoformat(row["expires_at"]) <= now_dt:
                raise OidcError("OIDC authorization state has expired")
            effective_redirect = redirect_uri or row["redirect_uri"]
            conn.execute(
                "UPDATE oidc_auth_states SET consumed_at = ? WHERE state_id = ?",
                (now_dt.isoformat(), state),
            )

        discovery = self.fetch_discovery(provider)
        token_url = self._validate_url(str(discovery["token_endpoint"]))
        form_data = {
            "grant_type": "authorization_code",
            "client_id": provider["client_id"],
            "code": str(code),
            "redirect_uri": str(effective_redirect),
            "code_verifier": str(row["code_verifier"]),
        }
        secret = self._resolve_client_secret(provider)
        if secret:
            form_data["client_secret"] = secret
        token_resp = dict(self._http_post_form(token_url, form_data))
        id_token = str(token_resp.get("id_token") or "")
        if not id_token:
            raise OidcError("OIDC token endpoint did not return id_token")

        jwks_url = self._validate_url(str(discovery["jwks_uri"]))
        jwks_doc = dict(self._http_get(jwks_url))
        jwks_keys = list(jwks_doc.get("keys") or [])
        claims = verify_rs256_jwt(
            id_token,
            jwks_keys=jwks_keys,
            expected_issuer=str(discovery.get("issuer") or provider["issuer_url"]),
            expected_audience=provider["client_id"],
            expected_nonce=str(row["nonce"]),
        )

        sub = str(claims.get("sub") or claims.get("oid") or "").strip()
        email = str(claims.get("email") or claims.get("preferred_username") or "").strip().lower()
        if not sub:
            raise OidcError("OIDC token claims missing subject identifier")

        allowed_domains = [str(d).lower() for d in (provider.get("allowed_domains") or [])]
        if allowed_domains:
            domain = email.split("@", 1)[-1] if "@" in email else ""
            hd = str(claims.get("hd") or domain).lower()
            if hd not in allowed_domains and domain not in allowed_domains:
                raise OidcError("Authenticated identity domain is not allowlisted for this OIDC provider")

        issuer = str(claims.get("iss") or provider["issuer_url"]).rstrip("/")
        now_iso = now_dt.isoformat()
        username: str | None = None
        with self.database.transaction(immediate=True) as conn:
            existing_link = conn.execute(
                "SELECT * FROM user_identities WHERE issuer = ? AND subject = ?",
                (issuer, sub),
            ).fetchone()
            if existing_link is not None:
                username = str(existing_link["username"])
                conn.execute(
                    "UPDATE user_identities SET last_login_at = ?, email = ? WHERE identity_id = ?",
                    (now_iso, email or existing_link["email"], existing_link["identity_id"]),
                )

        if username is None and email:
            with self.database.connection() as conn:
                matched_user = conn.execute(
                    "SELECT username, status FROM users WHERE lower(email) = ?",
                    (email,),
                ).fetchone()
            if matched_user is not None:
                username = str(matched_user["username"])

        if username is None:
            candidate_base = (email.split("@", 1)[0] if "@" in email else f"oidc_{sub[:12]}")
            clean_base = "".join(c if c.isalnum() or c in "._-" else "_" for c in candidate_base)[:48] or "oidc_user"
            username = f"{clean_base}_{secrets.token_hex(3)}" if identity_store.get_user(clean_base) else clean_base
            role_id = provider.get("default_role_id") or "global_viewer"
            role_name = role_id.split("_", 1)[-1].upper()
            if role_name not in {"OWNER", "ADMIN", "OPERATOR", "VIEWER"}:
                role_name = "VIEWER"
            with self.database.transaction(immediate=True) as conn:
                conn.execute(
                    """INSERT INTO users(
                        username, email, display_name, password_hash, status, workspace_scope,
                        created_at, updated_at, created_by, activated_at
                    ) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                    (
                        username,
                        email or None,
                        str(claims.get("name") or email or username)[:120],
                        "",
                        "ACTIVE",
                        "MEMBERSHIP",
                        now_iso,
                        now_iso,
                        f"oidc:{provider_id}",
                        now_iso,
                    ),
                )
                conn.execute(
                    """INSERT OR IGNORE INTO role_assignments(
                        username, role_id, scope_type, scope_id, created_at, created_by
                    ) VALUES(?,?,'GLOBAL','*',?,?)""",
                    (username, f"global_{role_name.lower()}", now_iso, f"oidc:{provider_id}"),
                )

        with self.database.transaction(immediate=True) as conn:
            conn.execute(
                """INSERT OR IGNORE INTO user_identities(
                    identity_id, username, provider_id, issuer, subject, email, last_login_at, created_at
                ) VALUES(?,?,?,?,?,?,?,?)""",
                ("oid_" + secrets.token_hex(10), username, provider_id, issuer, sub, email or None, now_iso, now_iso),
            )
            conn.execute(
                """INSERT INTO audit_events(
                    audit_id, actor_username, action, resource_type, resource_id, details_json, occurred_at
                ) VALUES(?,?,?,?,?,?,?)""",
                (
                    "AUD-" + secrets.token_hex(12),
                    username,
                    "OIDC_LOGIN_SUCCEEDED",
                    "USER_IDENTITY",
                    sub,
                    json.dumps({"provider_id": provider_id, "provider_type": provider["provider_type"], "issuer": issuer}, sort_keys=True),
                    now_iso,
                ),
            )

        user_row = identity_store.get_user(username)
        return {
            "username": username,
            "user": user_row,
            "provider_id": provider_id,
            "issuer": issuer,
            "subject": sub,
            "email": email,
        }
