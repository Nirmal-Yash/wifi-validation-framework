from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
from typing import Any
from urllib.parse import parse_qs, urlparse

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
import pytest

from dashboard.app import create_app
from lib.repositories import SQLiteDatabase
from lib.security import AuthManager
from lib.services.oidc_identity import OidcError, OidcIdentityService, verify_rs256_jwt


def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _generate_rsa_jwk():
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    nums = private_key.public_key().public_numbers()
    n_bytes = nums.n.to_bytes((nums.n.bit_length() + 7) // 8, "big")
    e_bytes = nums.e.to_bytes((nums.e.bit_length() + 7) // 8, "big")
    jwk = {"kty": "RSA", "kid": "key-1", "use": "sig", "alg": "RS256", "n": _b64u(n_bytes), "e": _b64u(e_bytes)}
    return private_key, jwk


def _sign_jwt(private_key, claims: dict[str, Any], *, alg: str = "RS256", kid: str = "key-1") -> str:
    header_b64 = _b64u(json.dumps({"alg": alg, "typ": "JWT", "kid": kid}, separators=(",", ":")).encode())
    payload_b64 = _b64u(json.dumps(claims, separators=(",", ":")).encode())
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = private_key.sign(signing_input, padding.PKCS1v15(), hashes.SHA256()) if alg == "RS256" else b""
    return f"{header_b64}.{payload_b64}.{_b64u(sig)}"


def test_oidc_pkce_rs256_verification_and_audit_export(tmp_path):
    db_path = tmp_path / "oidc.sqlite"
    db = SQLiteDatabase(db_path)
    db.initialize()
    priv, jwk = _generate_rsa_jwk()
    now_epoch = int(datetime.now(timezone.utc).timestamp())

    # 1. Verify RS256 pinning rejects alg=none
    alg_none = _b64u(b'{"alg":"none"}') + "." + _b64u(json.dumps({"iss": "https://login.microsoftonline.com/t1/v2.0", "aud": "cli-1", "exp": now_epoch + 600}).encode()) + "."
    with pytest.raises(OidcError, match="RS256"):
        verify_rs256_jwt(alg_none, jwks_keys=[jwk], expected_issuer="https://login.microsoftonline.com/t1/v2.0", expected_audience="cli-1")

    # 2. Configure full OIDC provider against ephemeral discovery/token/JWKS handlers
    issuer = "https://login.microsoftonline.com/tenant-123/v2.0"
    captured_token_req: dict[str, Any] = {}

    def fake_get(url: str):
        if url.endswith("/.well-known/openid-configuration"):
            return {
                "issuer": issuer,
                "authorization_endpoint": "https://login.microsoftonline.com/tenant-123/oauth2/v2.0/authorize",
                "token_endpoint": "https://login.microsoftonline.com/tenant-123/oauth2/v2.0/token",
                "jwks_uri": "https://login.microsoftonline.com/tenant-123/discovery/v2.0/keys",
            }
        if url.endswith("/keys"):
            return {"keys": [jwk]}
        raise AssertionError(f"Unexpected GET {url}")

    def fake_post(url: str, form: dict[str, str]):
        captured_token_req.update(form)
        nonce = captured_token_req["expected_nonce"]
        token = _sign_jwt(
            priv,
            {
                "iss": issuer,
                "aud": "client-entra-1",
                "sub": "oid-user-99",
                "email": "netops@acme-corp.example",
                "name": "Alice NetOps",
                "nonce": nonce,
                "exp": now_epoch + 600,
                "iat": now_epoch,
            },
        )
        return {"id_token": token, "token_type": "Bearer"}

    app = create_app(db_path, auth_manager=AuthManager((), required=False))
    client = app.test_client()

    # Override OIDC service transport inside app blueprint cleanly via OidcIdentityService
    oidc = OidcIdentityService(db, http_get=fake_get, http_post_form=fake_post)
    with db.transaction(immediate=True) as conn:
        conn.execute(
            """INSERT INTO oidc_providers(
                provider_id, provider_type, display_name, issuer_url, client_id,
                allowed_domains_json, default_role_id, scopes, enabled, created_at, updated_at, created_by
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                "entra-prod", "ENTRA_ID", "Microsoft Entra ID", issuer, "client-entra-1",
                '["acme-corp.example"]', "global_operator", "openid email profile", 1,
                datetime.now(timezone.utc).isoformat(), datetime.now(timezone.utc).isoformat(), "owner",
            ),
        )

    # Check public list via HTTP API
    pub = client.get("/api/v1/auth/oidc/providers")
    assert pub.status_code == 200
    assert pub.get_json()["data"]["items"][0]["provider_id"] == "entra-prod"

    # Run PKCE start + callback through service sharing SQLite DB
    auth_start = oidc.start_authorization("entra-prod", redirect_uri="https://localhost:5050/api/v1/auth/oidc/entra-prod/callback")
    qs = parse_qs(urlparse(auth_start["authorization_url"]).query)
    assert qs["code_challenge_method"] == ["S256"]
    assert len(qs["code_challenge"][0]) >= 32
    captured_token_req["expected_nonce"] = qs["nonce"][0]

    from lib.services.identity import IdentityStore
    identity_store = IdentityStore(db)
    cb = oidc.complete_callback(
        "entra-prod",
        code="auth-code-xyz",
        state=auth_start["state"],
        identity_store=identity_store,
    )
    # Verify PKCE verifier sent matched challenge
    expected_challenge = _b64u(hashlib.sha256(captured_token_req["code_verifier"].encode("ascii")).digest())
    assert expected_challenge == qs["code_challenge"][0]
    assert cb["user"]["email"] == "netops@acme-corp.example"

    # Replay same consumed state fails closed
    with pytest.raises(OidcError, match="already been consumed"):
        oidc.complete_callback("entra-prod", code="auth-code-xyz", state=auth_start["state"], identity_store=identity_store)

    # Audit events API + CSV/JSON export
    aud_res = client.get("/api/v1/audit-events?action=OIDC_LOGIN_SUCCEEDED")
    assert aud_res.status_code == 200
    aud_data = aud_res.get_json()["data"]
    assert aud_data["total"] >= 1
    assert aud_data["items"][0]["integrity_hash"]
    exp_csv = client.get("/api/v1/audit-events/export?format=csv")
    assert exp_csv.status_code == 200
    assert b"OIDC_LOGIN_SUCCEEDED" in exp_csv.data
