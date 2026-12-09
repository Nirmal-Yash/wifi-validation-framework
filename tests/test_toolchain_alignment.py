from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys

from scripts.verify_toolchain_alignment import verify_alignment


ROOT = Path(__file__).resolve().parents[1]


def test_toolchain_and_packaging_alignment_is_valid():
    report = verify_alignment(ROOT)
    assert report["aligned"] is True, report["errors"]


def test_desktop_backend_healthcheck_reports_structured_json():
    proc = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "netregress_desktop_backend.py"), "--healthcheck"],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    payload = json.loads(proc.stdout)
    assert isinstance(payload["checks"], list)
    assert any(c["check_id"] == "python_modules" for c in payload["checks"])
    assert any(c["check_id"] == "loopback_bind" for c in payload["checks"])
