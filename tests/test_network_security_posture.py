"""Deterministic Networking & Security Validation Pack (Phase 2)."""
from __future__ import annotations

from lib.services.test_registry import TestRegistry


def evaluate_vlan_isolation(stdout: str, *, forbidden_subnet: str) -> bool:
    """Return True when cross-VLAN probe shows packet drop / unreachable."""
    text = (stdout or "").lower()
    return ("100% packet loss" in text or "0 received" in text or "unreachable" in text) and (
        forbidden_subnet.lower() not in text or "0 received" in text
    )


def evaluate_firewall_zone_drop(stdout: str) -> bool:
    text = (stdout or "").lower()
    return "refused" in text or "timed out" in text or "filtered" in text or "drop" in text


def evaluate_wifi_cipher_policy(iw_output: str) -> tuple[bool, list[str]]:
    """Reject weak legacy ciphers (WEP, TKIP) in observed BSS/station output."""
    text = (iw_output or "").upper()
    violations: list[str] = []
    for weak in ("WEP", "TKIP"):
        if weak in text:
            violations.append(weak)
    return (not violations and ("CCMP" in text or "GCMP" in text or "WPA2" in text or "WPA3" in text)), violations


def evaluate_routing_neighbors(neighbor_output: str, *, expected_peers: int = 1) -> bool:
    lines = [ln for ln in (neighbor_output or "").splitlines() if "full" in ln.lower() or "established" in ln.lower()]
    return len(lines) >= expected_peers


def evaluate_ssh_and_port_posture(ss_output: str, *, allowed_ports: set[int]) -> tuple[bool, list[int]]:
    exposed: list[int] = []
    for line in (ss_output or "").splitlines():
        parts = line.split()
        for token in parts:
            if ":" in token:
                port_str = token.rsplit(":", 1)[-1]
                if port_str.isdigit():
                    port = int(port_str)
                    if port not in allowed_ports:
                        exposed.append(port)
    return (not exposed), sorted(set(exposed))


def test_vlan_isolation_enforced():
    assert evaluate_vlan_isolation("3 packets transmitted, 0 received, 100% packet loss", forbidden_subnet="10.99.0.0/24")
    assert not evaluate_vlan_isolation("3 packets transmitted, 3 received, 0% packet loss", forbidden_subnet="10.99.0.0/24")


def test_firewall_zone_policy_drops_unauthorized_traffic():
    assert evaluate_firewall_zone_drop("connect to 10.20.0.10 port 445 timed out (policy DROP)")
    assert not evaluate_firewall_zone_drop("Connection to 10.20.0.10 445 port [tcp/microsoft-ds] succeeded!")


def test_weak_wifi_ciphers_rejected():
    ok, bad = evaluate_wifi_cipher_policy("RSN: Pairwise ciphers: CCMP; Authentication suites: PSK")
    assert ok and bad == []
    bad_ok, violations = evaluate_wifi_cipher_policy("WPA: Pairwise ciphers: TKIP; WEP-40")
    assert not bad_ok and set(violations) == {"TKIP", "WEP"}


def test_routing_neighbors_converged():
    assert evaluate_routing_neighbors("10.0.0.2   Full/DR   00:00:34\n10.0.0.3   Established", expected_peers=2)
    assert not evaluate_routing_neighbors("10.0.0.2   Init/DROther", expected_peers=1)


def test_management_ssh_and_port_posture():
    ok, exposed = evaluate_ssh_and_port_posture("LISTEN 0 128 0.0.0.0:22\nLISTEN 0 128 127.0.0.1:443", allowed_ports={22, 443})
    assert ok and exposed == []
    bad_ok, bad_ports = evaluate_ssh_and_port_posture("LISTEN 0 128 0.0.0.0:23", allowed_ports={22, 443})
    assert not bad_ok and bad_ports == [23]


def test_security_suite_registered_in_test_registry():
    registry = TestRegistry.default()
    for test_id in (
        "net.vlan.isolation",
        "sec.firewall.zone_drop",
        "sec.wifi.cipher_policy",
        "net.routing.adjacency",
        "sec.ssh.posture",
    ):
        definition = registry.get(test_id)
        assert definition.test_id == test_id
