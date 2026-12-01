"""Shared deterministic .env bootstrap helper with symlink and permission checks."""
from __future__ import annotations

import os
import stat
import sys
from pathlib import Path


def load_dotenv_safe(env_path: str | Path | None = None, *, project_root: Path | None = None, warn_insecure: bool = True) -> list[str]:
    """Load variables from a local regular .env file without overriding explicit environment values."""
    root = project_root or Path(__file__).resolve().parent.parent
    target = Path(env_path) if env_path is not None else (root / ".env")
    if target.is_symlink():
        return [f"{target.name}: .env must be a regular file, not a symlink"]
    if not target.is_file():
        return []
    if warn_insecure and os.name != "nt":
        try:
            if stat.S_IMODE(target.stat().st_mode) & 0o077:
                print(
                    f"Warning: {target} permissions should be 0600 (owner-readable only).",
                    file=sys.stderr,
                )
        except OSError:
            pass
    try:
        from dotenv import load_dotenv
        load_dotenv(dotenv_path=target, override=False)
        return []
    except ImportError:
        pass
    for raw_line in target.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value
    return []
