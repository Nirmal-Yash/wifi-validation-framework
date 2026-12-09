#!/usr/bin/env python3
"""Verify Node/npm, Rust, and Tauri toolchain alignment across repository configuration files."""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
_SEMVER_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")
_WORKFLOW_NODE_RE = re.compile(r'node-version:\s*["\']?(\d+\.\d+\.\d+)["\']?')
_RUST_TOOLCHAIN_RE = re.compile(r'channel\s*=\s*"(\d+\.\d+\.\d+)"')
_WORKFLOW_RUST_RE = re.compile(r'toolchain:\s*["\']?(\d+\.\d+\.\d+)["\']?')


def verify_alignment(root: Path = ROOT) -> dict[str, object]:
    errors: list[str] = []

    node_version_file = root / ".node-version"
    if not node_version_file.is_file():
        errors.append("Missing .node-version single source of truth")
        pinned_node = ""
    else:
        pinned_node = node_version_file.read_text(encoding="utf-8").strip()
        if not _SEMVER_RE.fullmatch(pinned_node):
            errors.append(f".node-version must contain an exact major.minor.patch pin, got {pinned_node!r}")

    npmrc = root / "frontend" / ".npmrc"
    if not npmrc.is_file() or "engine-strict=true" not in npmrc.read_text(encoding="utf-8"):
        errors.append("frontend/.npmrc must declare engine-strict=true")

    pkg_path = root / "frontend" / "package.json"
    pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
    engines_node = str((pkg.get("engines") or {}).get("node") or "")
    if not engines_node or (pinned_node and pinned_node not in engines_node):
        errors.append(f"frontend/package.json engines.node ({engines_node!r}) does not reference pinned Node {pinned_node!r}")

    dev_engines = pkg.get("devEngines") or {}
    if not dev_engines.get("packageManager"):
        errors.append("frontend/package.json must declare devEngines.packageManager")

    lock_path = root / "frontend" / "package-lock.json"
    if not lock_path.is_file():
        errors.append("frontend/package-lock.json is missing")
    else:
        lock_data = json.loads(lock_path.read_text(encoding="utf-8"))
        if str(lock_data.get("version") or "") != str(pkg.get("version") or ""):
            errors.append("frontend/package-lock.json root version mismatches package.json")

    for wf_rel in (".github/workflows/netregress-quality.yml", ".github/workflows/desktop-linux.yml"):
        wf_path = root / wf_rel
        if wf_path.is_file():
            wf_text = wf_path.read_text(encoding="utf-8")
            nodes = _WORKFLOW_NODE_RE.findall(wf_text)
            if not nodes:
                errors.append(f"{wf_rel} has no pinned node-version")
            for found in nodes:
                if pinned_node and found != pinned_node:
                    errors.append(f"{wf_rel} pins node-version={found!r} != .node-version {pinned_node!r}")

    rust_path = root / "rust-toolchain.toml"
    desktop_wf = root / ".github" / "workflows" / "desktop-linux.yml"
    if rust_path.is_file() and desktop_wf.is_file():
        rust_match = _RUST_TOOLCHAIN_RE.search(rust_path.read_text(encoding="utf-8"))
        wf_rust = _WORKFLOW_RUST_RE.findall(desktop_wf.read_text(encoding="utf-8"))
        if rust_match and wf_rust and rust_match.group(1) not in wf_rust:
            errors.append(
                f"rust-toolchain.toml ({rust_match.group(1)}) does not match desktop-linux.yml ({wf_rust})"
            )

    tauri_conf = root / "src-tauri" / "tauri.conf.json"
    if tauri_conf.is_file():
        conf = json.loads(tauri_conf.read_text(encoding="utf-8"))
        deb_deps = set(((conf.get("bundle") or {}).get("linux") or {}).get("deb", {}).get("depends") or [])
        required_deb = {"libwebkit2gtk-4.1-0", "libgtk-3-0", "openssh-client", "ca-certificates"}
        missing_deb = sorted(required_deb - deb_deps)
        if missing_deb:
            errors.append(f"src-tauri/tauri.conf.json bundle.linux.deb.depends missing: {missing_deb}")

    return {
        "aligned": len(errors) == 0,
        "pinned_node": pinned_node,
        "errors": errors,
    }


def main() -> int:
    report = verify_alignment(ROOT)
    print(json.dumps(report, indent=2))
    return 0 if report["aligned"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
