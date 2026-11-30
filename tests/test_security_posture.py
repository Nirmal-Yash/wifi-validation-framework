from __future__ import annotations

import json
import sqlite3
import subprocess
import sys
from pathlib import Path

from dashboard.app import create_app
from lib.repositories import SQLiteDatabase
from lib.services.api_security import LoginRateLimiter, scrub_secrets
from lib.services.identity import IdentityStore
from lib.services.security_posture import SecurityPostureService


def _bootstrap_owner(app):
    client = app.test_client()
    r = client.post(
        "/api/v1/setup/owner",
        json={"username": "owner", "password": "OwnerStrongPassword!123"},
    )
    assert r.status_code == 200, r.get_data(as_text=True)
    r = client.post(
        "/api/v1/auth/login",
        json={"username": "owner", "password": "OwnerStrongPassword!123"},
    )
    assert r.status_code == 200
    csrf = r.get_json()["data"]["csrf_token"]
    return client, csrf


def test_persistent_rate_limiter_survives_instance_restart(tmp_path):
    db = SQLiteDatabase(tmp_path / "ratelimit.db")
    db.initialize()
    limiter_one = LoginRateLimiter(window_seconds=60, max_attempts=3, database=db)
    assert limiter_one.allow("127.0.0.1:alice") is True
    assert limiter_one.allow("127.0.0.1:alice") is True
    assert limiter_one.allow("127.0.0.1:alice") is True
    assert limiter_one.allow("127.0.0.1:alice") is False

    # A new LoginRateLimiter instance (simulating backend restart) still blocks the key.
    limiter_two = LoginRateLimiter(window_seconds=60, max_attempts=3, database=db)
    assert limiter_two.allow("127.0.0.1:alice") is False
    stats = limiter_two.stats()
    assert stats["persistent"] is True
    assert stats["tracked_keys"] == 1
    assert stats["active_lockouts"] == 1
    assert stats["total_blocks"] >= 2


def test_audit_checkpoints_verify_and_detect_tampering(tmp_path):
    db = SQLiteDatabase(tmp_path / "audit.db")
    db.initialize()
    identity = IdentityStore(db)
    identity.record_audit("owner", "USER_INVITED", "USER", "bob", {"role": "viewer"})
    service = SecurityPostureService(db)

    initial = service.verify_audit_chain()
    assert initial["status"] == "NO_CHECKPOINTS"
    assert initial["verified"] is True

    checkpoint = service.record_audit_checkpoint("owner")
    assert checkpoint["event_count"] == 1
    assert len(checkpoint["chain_sha256"]) == 64

    verified = service.verify_audit_chain()
    assert verified["status"] == "VERIFIED"
    assert verified["verified"] is True
    assert verified["sealed_events"] == 1

    identity.record_audit("owner", "ROLE_UPDATED", "ROLE", "r1", {"ok": True})
    second = service.record_audit_checkpoint("owner")
    assert second["prev_checkpoint_id"] == checkpoint["checkpoint_id"]
    assert second["event_count"] == 2
    assert service.verify_audit_chain()["status"] == "VERIFIED"

    # Simulate direct database tampering bypassing the SQLite immutability trigger.
    with sqlite3.connect(db.path) as conn:
        conn.execute("DROP TRIGGER trg_audit_events_no_update")
        conn.execute("UPDATE audit_events SET resource_id='tampered' WHERE resource_id='bob'")
        conn.commit()

    tampered = service.verify_audit_chain()
    assert tampered["status"] == "TAMPER_DETECTED"
    assert tampered["verified"] is False


def test_security_posture_api_csp_and_legacy_disable(tmp_path, monkeypatch):
    monkeypatch.setenv("NETREGRESS_AUTH_REQUIRED", "1")
    monkeypatch.setenv("NETREGRESS_DISABLE_LEGACY_UI", "1")
    app = create_app(database_path=tmp_path / "posture.db")
    client, csrf = _bootstrap_owner(app)

    legacy = client.get("/api/results")
    assert legacy.status_code == 410
    assert legacy.get_json()["error"]["code"] == "LEGACY_UI_DISABLED"

    posture_resp = client.get("/api/v1/security/posture")
    assert posture_resp.status_code == 200
    csp = posture_resp.headers.get("Content-Security-Policy", "")
    assert "object-src 'none'" in csp
    assert "script-src 'self'" in csp
    assert "frame-ancestors 'none'" in csp

    data = posture_resp.get_json()["data"]
    assert data["rate_limiter"]["persistent"] is True
    assert any(c["check_id"] == "legacy_surface" and c["status"] == "PASS" for c in data["checks"])

    cp_resp = client.post(
        "/api/v1/security/audit-checkpoints",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": "sec-chk-0001"},
        json={},
    )
    assert cp_resp.status_code == 201
    assert cp_resp.get_json()["data"]["verified"] is True


def test_scrub_secrets_redacts_tokens_passwords_and_private_keys():
    sample = (
        "Authorization: Bearer tok_super_secret_123 password=MySecretPass! "
        "psk:wifi_key_999 -----BEGIN OPENSSH PRIVATE KEY-----\nABC\n-----END OPENSSH PRIVATE KEY-----"
    )
    scrubbed = scrub_secrets(sample, extra_secrets=("custom-vault-val",))
    assert "tok_super_secret_123" not in scrubbed
    assert "MySecretPass!" not in scrubbed
    assert "wifi_key_999" not in scrubbed
    assert "-----BEGIN OPENSSH PRIVATE KEY-----" not in scrubbed
    assert "[redacted]" in scrubbed
    assert "[redacted-private-key]" in scrubbed


def test_security_audit_v3_passes_strict():
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run(
        [sys.executable, str(root / "scripts" / "netregress_security_audit.py"), "--strict"],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stdout + "\n" + result.stderr
    payload = json.loads(result.stdout)
    assert payload["schema_version"] == "netregress-security-audit.v3"
    assert payload["api_routes_checked"] >= 181
    assert payload["frontend_files_scanned"] >= 40
    assert not [f for f in payload["findings"] if f["severity"] in {"HIGH", "CRITICAL"}]
