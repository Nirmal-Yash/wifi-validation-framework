#!/usr/bin/env python3
"""Fail-closed source security audit for NetRegress Python, API and Frontend paths."""
from __future__ import annotations

import argparse
import ast
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PRODUCTION_ROOTS = ("lib", "dashboard", "regression", "scripts", "ci_tests")
SECRET_PATTERNS = (
    re.compile(r"""(?i)password\s*[:=]\s*['"][^'"]{8,}['"]"""),
    re.compile(r"""(?i)(api[_-]?key|access[_-]?token|secret)\s*[:=]\s*['"][^'"]{12,}['"]"""),
)
FRONTEND_XSS_PATTERNS = (
    ("FRONTEND_XSS_SINK", re.compile(r"dangerouslySetInnerHTML|\.(?:innerHTML|outerHTML)\s*=|document\.write\s*\(")),
    ("FRONTEND_DYNAMIC_EVAL", re.compile(r"(?<![.\w])(?:eval|Function)\s*\(")),
)
SAFE_YAML_LOADERS = {"SafeLoader", "CSafeLoader", "StrictSafeLoader"}
PUBLIC_API_HANDLERS = frozenset({
    "health",
    "readiness",
    "setup_status",
    "setup_owner",
    "login",
    "logout",
    "csrf_token",
    "me",
    "activity",
    "accept_invitation",
    "complete_password_reset",
    "list_native_topology_codecs",
    "list_public_oidc_providers",
    "oidc_authorize",
    "oidc_callback",
    "servicenow_integration_webhook",
})
SAFE_SQL_INTERP_NAMES = frozenset({"placeholders", "table", "baseline_table", "where_clause", "scope_sql", "clauses"})


class AuditVisitor(ast.NodeVisitor):
    def __init__(self, path: str, findings: list[dict]):
        self.path = path
        self.findings = findings

    def visit_Call(self, node: ast.Call) -> None:
        for keyword in node.keywords:
            if keyword.arg == "shell" and isinstance(keyword.value, ast.Constant) and keyword.value.value is True:
                self.findings.append({
                    "severity": "MEDIUM",
                    "code": "SHELL_TRUE",
                    "path": self.path,
                    "line": node.lineno,
                })

        func = node.func
        func_name = func.id if isinstance(func, ast.Name) else (func.attr if isinstance(func, ast.Attribute) else "")
        module_name = func.value.id if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) else ""

        if func_name in {"eval", "exec"} and isinstance(func, ast.Name):
            self.findings.append({
                "severity": "HIGH",
                "code": "UNSAFE_DYNAMIC_EXEC",
                "path": self.path,
                "line": node.lineno,
            })

        if module_name in {"pickle", "marshal"} and func_name in {"load", "loads"}:
            self.findings.append({
                "severity": "HIGH",
                "code": "UNSAFE_DESERIALIZATION",
                "path": self.path,
                "line": node.lineno,
            })

        if module_name == "yaml" and func_name == "load":
            loader_kw = next((kw.value for kw in node.keywords if kw.arg == "Loader"), None)
            loader_name = (
                loader_kw.id if isinstance(loader_kw, ast.Name)
                else (loader_kw.attr if isinstance(loader_kw, ast.Attribute) else "")
            )
            if loader_name not in SAFE_YAML_LOADERS:
                self.findings.append({
                    "severity": "HIGH",
                    "code": "UNSAFE_YAML_LOAD",
                    "path": self.path,
                    "line": node.lineno,
                })

        if func_name in {"execute", "executemany", "executescript"} and node.args:
            sql_arg = node.args[0]
            if isinstance(sql_arg, ast.JoinedStr):
                head = sql_arg.values[0].value if sql_arg.values and isinstance(sql_arg.values[0], ast.Constant) else ""
                expr_names = {
                    v.value.id for v in sql_arg.values
                    if isinstance(v, ast.FormattedValue) and isinstance(v.value, ast.Name)
                }
                all_named = all(
                    isinstance(v.value, ast.Name) and v.value.id in SAFE_SQL_INTERP_NAMES
                    for v in sql_arg.values if isinstance(v, ast.FormattedValue)
                )
                if not str(head).lstrip().upper().startswith("PRAGMA ") and not (expr_names and all_named):
                    self.findings.append({
                        "severity": "HIGH",
                        "code": "SQL_STRING_INTERPOLATION",
                        "path": self.path,
                        "line": node.lineno,
                    })
            elif isinstance(sql_arg, ast.BinOp) and isinstance(sql_arg.op, ast.Mod):
                self.findings.append({
                    "severity": "HIGH",
                    "code": "SQL_STRING_INTERPOLATION",
                    "path": self.path,
                    "line": node.lineno,
                })
            elif (
                isinstance(sql_arg, ast.Call)
                and isinstance(sql_arg.func, ast.Attribute)
                and sql_arg.func.attr == "format"
            ):
                self.findings.append({
                    "severity": "HIGH",
                    "code": "SQL_STRING_INTERPOLATION",
                    "path": self.path,
                    "line": node.lineno,
                })

        if module_name == "subprocess" and func_name == "run":
            if not any(kw.arg == "timeout" for kw in node.keywords):
                self.findings.append({
                    "severity": "MEDIUM",
                    "code": "SUBPROCESS_NO_TIMEOUT",
                    "path": self.path,
                    "line": node.lineno,
                })

        self.generic_visit(node)


def _audit_api_v1_routes(source: str, tree: ast.AST, findings: list[dict], *, path: str = "dashboard/api_v1.py") -> int:
    """Verify every Flask @api.<method> route checks permission or is explicitly allow-listed."""
    route_count = 0
    for node in ast.walk(tree):
        if not isinstance(node, ast.FunctionDef) or not node.decorator_list:
            continue
        is_api_route = any(
            isinstance(dec, ast.Call)
            and isinstance(dec.func, ast.Attribute)
            and isinstance(dec.func.value, ast.Name)
            and dec.func.value.id == "api"
            and dec.func.attr in {"get", "post", "put", "patch", "delete", "route"}
            for dec in node.decorator_list
        )
        if not is_api_route:
            continue
        route_count += 1
        if node.name in PUBLIC_API_HANDLERS:
            continue
        has_protected_decorator = any(
            isinstance(dec, ast.Name) and dec.id == "protected"
            for dec in node.decorator_list
        )
        if has_protected_decorator:
            continue
        segment = ast.get_source_segment(source, node) or ""
        if not any(
            marker in segment
            for marker in ("require_permission", "require(", "_scope(", "_permission(", "require_project_member")
        ):
            findings.append({
                "severity": "HIGH",
                "code": "API_ROUTE_MISSING_AUTHZ",
                "path": path,
                "line": node.lineno,
                "handler": node.name,
            })
    return route_count


def _audit_frontend(findings: list[dict]) -> int:
    frontend_root = ROOT / "frontend" / "src"
    if not frontend_root.exists():
        return 0
    scanned = 0
    for item in sorted(frontend_root.rglob("*.js*")):
        if "test" in item.parts or item.suffix not in {".js", ".jsx"}:
            continue
        rel = item.relative_to(ROOT).as_posix()
        text = item.read_text(encoding="utf-8")
        scanned += 1
        for line_no, line in enumerate(text.splitlines(), start=1):
            for code, pattern in FRONTEND_XSS_PATTERNS:
                if pattern.search(line):
                    findings.append({
                        "severity": "HIGH",
                        "code": code,
                        "path": rel,
                        "line": line_no,
                    })
    return scanned


def main() -> int:
    parser = argparse.ArgumentParser(description="NetRegress source security/readiness audit")
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()
    findings: list[dict] = []
    scanned = 0
    api_routes_checked = 0
    for root in PRODUCTION_ROOTS:
        base = ROOT / root
        if not base.exists():
            continue
        for item in sorted(base.rglob("*.py")):
            if any(part in {".venv", "venv", "__pycache__", "node_modules"} for part in item.parts):
                continue
            rel = item.relative_to(ROOT).as_posix()
            try:
                source = item.read_text(encoding="utf-8")
                tree = ast.parse(source, filename=rel)
            except (OSError, SyntaxError, UnicodeError) as exc:
                findings.append({"severity": "HIGH", "code": "PYTHON_SOURCE_INVALID", "path": rel, "detail": str(exc)})
                continue
            scanned += 1
            AuditVisitor(rel, findings).visit(tree)
            if rel == "dashboard/api_v1.py" or rel.startswith("dashboard/routes/"):
                api_routes_checked += _audit_api_v1_routes(source, tree, findings, path=rel)
            for pattern in SECRET_PATTERNS:
                if pattern.search(source):
                    findings.append({"severity": "HIGH", "code": "TRACKED_SECRET_PATTERN", "path": rel})
                    break

    frontend_files_scanned = _audit_frontend(findings)
    tools = {name: bool(shutil.which(name)) for name in ("bandit", "semgrep", "pip-audit")}
    report = {
        "schema_version": "netregress-security-audit.v3",
        "python_files_scanned": scanned,
        "frontend_files_scanned": frontend_files_scanned,
        "api_routes_checked": api_routes_checked,
        "external_scanners": tools,
        "finding_count": len(findings),
        "findings": findings,
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    high = any(item["severity"] in {"HIGH", "CRITICAL"} for item in findings)
    return 1 if args.strict and high else 0


if __name__ == "__main__":
    raise SystemExit(main())
