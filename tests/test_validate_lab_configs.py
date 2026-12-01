"""Tests for scripts/validate_lab_configs.py .env loading and secret validation."""
from pathlib import Path
import shutil

from scripts import validate_lab_configs


def _copy_lab_configs(tmp_path: Path) -> Path:
    repo_root = Path(__file__).resolve().parents[1]
    configs_dir = tmp_path / "configs"
    configs_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(repo_root / "configs" / "devices.yaml", configs_dir / "devices.yaml")
    shutil.copy2(repo_root / "configs" / "test_params.yaml", configs_dir / "test_params.yaml")
    return tmp_path


def _clear_wifi_env(monkeypatch):
    for key in (
        "WIFI_ROUTER1_PASSWORD",
        "WIFI_ROUTER2_PASSWORD",
        "WIFI_AP_HOST_PASSWORD",
        "WIFI_CLIENT_VM_PASSWORD",
        "WIFI_MONITOR_VM_PASSWORD",
        "WIFI_TEST_PSK",
    ):
        monkeypatch.delenv(key, raising=False)


def test_validate_loads_dotenv_passwords(tmp_path, monkeypatch):
    _clear_wifi_env(monkeypatch)
    root = _copy_lab_configs(tmp_path)
    (root / ".env").write_text(
        "\n".join(
            [
                "WIFI_ROUTER1_PASSWORD=router1-secret",
                "WIFI_ROUTER2_PASSWORD=router2-secret",
                'WIFI_AP_HOST_PASSWORD="ap-secret"',
                "WIFI_CLIENT_VM_PASSWORD='client-secret'",
                "WIFI_MONITOR_VM_PASSWORD=monitor-secret",
                "WIFI_TEST_PSK=Test@12345",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    assert validate_lab_configs.validate(root=root) == []


def test_validate_rejects_empty_or_whitespace_dotenv_values(tmp_path, monkeypatch):
    _clear_wifi_env(monkeypatch)
    root = _copy_lab_configs(tmp_path)
    (root / ".env").write_text(
        "\n".join(
            [
                "WIFI_ROUTER1_PASSWORD=",
                "WIFI_ROUTER2_PASSWORD=   ",
                "WIFI_AP_HOST_PASSWORD=ap-secret",
                "WIFI_CLIENT_VM_PASSWORD=client-secret",
                "WIFI_MONITOR_VM_PASSWORD=monitor-secret",
                "WIFI_TEST_PSK=Test@12345",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    errs = validate_lab_configs.validate(root=root)
    assert any("WIFI_ROUTER1_PASSWORD is not set" in err for err in errs)
    assert any("WIFI_ROUTER2_PASSWORD is not set" in err for err in errs)


def test_validate_preserves_explicit_process_env_over_dotenv(tmp_path, monkeypatch):
    _clear_wifi_env(monkeypatch)
    monkeypatch.setenv("WIFI_ROUTER1_PASSWORD", "explicit-override")
    root = _copy_lab_configs(tmp_path)
    (root / ".env").write_text(
        "\n".join(
            [
                "WIFI_ROUTER1_PASSWORD=",
                "WIFI_ROUTER2_PASSWORD=router2-secret",
                "WIFI_AP_HOST_PASSWORD=ap-secret",
                "WIFI_CLIENT_VM_PASSWORD=client-secret",
                "WIFI_MONITOR_VM_PASSWORD=monitor-secret",
                "WIFI_TEST_PSK=Test@12345",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    assert validate_lab_configs.validate(root=root) == []
    assert validate_lab_configs.os.getenv("WIFI_ROUTER1_PASSWORD") == "explicit-override"
