# Security Hardening & Compliance Operations Guide

## 1. Production / Sensitive Lab Hardening Checklist

1. **Disable Legacy Compatibility Surface:** Set `NETREGRESS_DISABLE_LEGACY_UI=1` so all non-`/api/v1/` legacy Jinja routes fail closed with `410 Gone` (`LEGACY_UI_DISABLED`).
2. **Configure Persistent Session Secret:** Export a high-entropy `NETREGRESS_SESSION_SECRET` (`>= 32` random bytes) in the systemd/service environment so restarts preserve session cryptography cleanly.
3. **Require Cookie Security Behind TLS Termination:** Enable `NETREGRESS_SESSION_COOKIE_SECURE=1` whenever serving behind HTTPS reverse proxies.
4. **Rotate Managed Device & Provider Credentials:** Rotate secrets periodically in the Credential Vault (`POST /api/v1/credentials/<id>/rotate`) without exposing plaintext secret material in topology exports or logs.
5. **Seal Cryptographic Audit Checkpoints Regularly:** From **Administration -> Security Posture** (or `POST /api/v1/security/audit-checkpoints` with `Idempotency-Key`), record chained SHA-256 checkpoints and verify `audit_chain.status == "VERIFIED"`.

## 2. Automated Static & Boundary Security Gate (`netregress-security-audit.v3`)

Execute locally or in CI:

```bash
python scripts/netregress_security_audit.py --strict
```

Checks enforced on every commit:
- **SQL Injection AST Scan:** Flags dynamic f-string / `%` / `+` SQL composition in `lib/` and `dashboard/`.
- **Unsafe Deserialization & Code Execution:** Blocks `pickle`/`marshal`/`eval`/`exec` and unguarded `yaml.load`.
- **Subprocess Safety:** Enforces `shell=False` and explicit `timeout=` budgets (`subprocess.run`).
- **API Route Authorization Audit:** Inspects every `@api.<method>` handler across `dashboard/api_v1.py` and `dashboard/routes/*.py` (`181` routes) to confirm explicit permission enforcement or public allow-list membership.
- **Frontend DOM XSS Audit:** Scans `frontend/src/**/*.{js,jsx}` for `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, and `javascript:` URIs.
