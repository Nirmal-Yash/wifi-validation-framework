# Security Architecture & Hardening Controls

> **Reconciliation Note:** This document defines the implemented standalone runtime security model and supersedes exploratory SaaS sections in [SECURITY_AND_SAAS.md](../SECURITY_AND_SAAS.md).

## 1. Identity, Session & Transport Boundary

- **Authentication:** Passwords hashed via Werkzeug scrypt/PBKDF2 (`AuthManager.password_hash`); per-session SHA-256 session tokens stored in `user_sessions` (`IdentityStore`).
- **Browser Transport:** `HttpOnly`, `SameSite=Lax` cookies with `X-CSRF-Token` synchronizer validation (`CsrfService`) for every state-changing `/api/v1/` mutation and explicit idle-timeout enforcement.
- **Tauri Desktop Transport:** Exact `Origin: tauri://localhost` + loopback IP verification with in-memory bearer session tokens (cookie persistence bypassed cleanly).
- **Persistent Login Rate Limiting (`lib/services/api_security.py`):** `LoginRateLimiter` persists sliding-window attempts and lockout counters into SQLite `auth_rate_limits` so throttling survives backend process restarts.

## 2. Authorization & SQLite Trigger Defense-in-Depth

- **RBAC (`IdentityStore`):** Fine-grained permissions evaluated at `GLOBAL` and `PROJECT` scopes; `/security/posture` requires `audit.read` (global) and `/security/audit-checkpoints` requires `audit.read` + `users.manage` (global).
- **Database Triggers (`alembic/` & `schema_contract.py`):** Append-only `audit_events`, immutable `security_audit_checkpoints`, write-once published revisions, and cross-project foreign-scope triggers prevent privilege escalation or silent tampering even below the API tier.

## 3. Cryptographic Audit Checkpoints & Runtime Posture (`SecurityPostureService`)

- **`security_audit_checkpoints` (Migration `20261130_26` / Schema v36):** Chains `audit_events` row-by-row with canonical SHA-256 digests (`GENESIS_CHAIN_HASH` -> `chk_*`), protected by `BEFORE UPDATE` / `BEFORE DELETE` abort triggers.
- **Live Verification (`verify_audit_chain`):** Recomputes hashes from genesis through every sealed checkpoint and returns `NO_CHECKPOINTS`, `VERIFIED`, or `TAMPER_DETECTED`.
- **Credential Vault & Secret Scrubbing:** `CredentialVaultService` exposes write-only `secret_reference` tokens; `scrub_secrets()` redacts Bearer/Basic headers, password/PSK key-values, and PEM private keys before diagnostics or logs leave the backend.
- **HTTP Headers (`apply_security_headers`):** Enforces `object-src 'none'`, `script-src 'self'`, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.
