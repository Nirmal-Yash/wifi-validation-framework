from __future__ import annotations

import json
import pytest

from lib.native_topology.cml import CMLTopologyCodec
from lib.native_topology.gns3 import GNS3TopologyCodec
from lib.services.native_topology_conversion import (
    NativeTopologyConversionError,
    NativeTopologyConversionService,
)
from tests.test_native_topology_codecs import CML_SOURCE, GNS3_SOURCE


def _gns3_switch_template():
    value = json.loads(GNS3_SOURCE)
    nodes = value["topology"]["nodes"]
    nodes[1]["name"] = "SW1"
    nodes[1]["node_type"] = "ethernet_switch"
    nodes[1]["template_id"] = "ethernet_switch"
    nodes[1]["ports"] = [{"adapter_number": 0, "port_number": 0, "name": "Ethernet0"}]
    nodes[0]["ports"] = [{"adapter_number": 0, "port_number": 0, "name": "GigabitEthernet0/0"}]
    return json.dumps(value, separators=(",", ":")).encode()


def test_cml_to_gns3_template_conversion_transfers_layout_and_reports_losses():
    target = _gns3_switch_template()
    result = NativeTopologyConversionService().convert(
        CML_SOURCE, target,
        source_filename="source.yaml",
        target_template_filename="destination.gns3",
    )
    decoded = GNS3TopologyCodec().decode(result.content, result.filename)
    report = result.report
    assert report["source"]["format_id"] == "CML_LAB"
    assert report["output"]["format_id"] == "GNS3_PROJECT"
    assert report["counts"]["nodes_mapped"] == 2
    assert report["counts"]["links_mapped"] == 1
    assert report["codec_read_back"] == "DESTINATION_CODEC_VERIFIED"
    assert any(item["category"] == "CONFIGURATION" for item in report["losses"])
    assert any(item["category"] == "DEVICE_MODEL_AND_IMAGE" for item in report["losses"])
    source_decoded = CMLTopologyCodec().decode(CML_SOURCE, "source.yaml")
    source_positions = {item["label"]: (item["x"], item["y"]) for item in source_decoded.presentation["nodes"]}
    output_positions = {item["label"]: (item["x"], item["y"]) for item in decoded.presentation["nodes"]}
    # CML defaults to 1000x620 while GNS3_SOURCE sets 1200x800; layout is scaled proportionally.
    assert output_positions["R1"] == pytest.approx((source_positions["R1"][0] * 1.2, round(source_positions["R1"][1] / 620 * 800)))
    assert output_positions["SW1"] == pytest.approx((source_positions["SW1"][0] * 1.2, round(source_positions["SW1"][1] / 620 * 800)))


def test_conversion_requires_bijective_semantic_node_mapping():
    target = _gns3_switch_template()
    source = CMLTopologyCodec().decode(CML_SOURCE, "source.yaml")
    destination = GNS3TopologyCodec().decode(target, "destination.gns3")
    src_ids = [item["id"] for item in source.topology_definition["nodes"]]
    dst_id = destination.topology_definition["nodes"][0]["id"]
    with pytest.raises(NativeTopologyConversionError, match="one-to-one"):
        NativeTopologyConversionService().convert(
            CML_SOURCE, target, source_filename="source.yaml",
            target_template_filename="destination.gns3",
            mapping={"nodes": {src_ids[0]: dst_id, src_ids[1]: dst_id}},
        )


def test_conversion_refuses_node_type_or_link_endpoint_mismatch():
    value = json.loads(_gns3_switch_template())
    value["topology"]["nodes"][1]["node_type"] = "dynamips"
    value["topology"]["nodes"][1]["template_id"] = "c7200"
    bad_template = json.dumps(value, separators=(",", ":")).encode()
    with pytest.raises(NativeTopologyConversionError, match="node type mismatch"):
        NativeTopologyConversionService().convert(
            CML_SOURCE, bad_template, source_filename="source.yaml",
            target_template_filename="bad.gns3",
        )


def test_conversion_refuses_same_format_and_unsafe_filename():
    with pytest.raises(NativeTopologyConversionError, match="different"):
        NativeTopologyConversionService().convert(
            CML_SOURCE, CML_SOURCE, source_filename="source.yaml",
            target_template_filename="destination.yaml",
        )
    with pytest.raises(NativeTopologyConversionError, match="filename"):
        NativeTopologyConversionService().convert(
            CML_SOURCE, _gns3_switch_template(), source_filename="../source.yaml",
            target_template_filename="destination.gns3",
        )


def test_native_import_is_atomic_on_downstream_failure_and_preview_reports_fields(tmp_path):
    from datetime import datetime, timezone
    from lib.repositories import SQLiteDatabase
    from lib.services.native_topology_interop import (
        NativeTopologyInteropError,
        NativeTopologyInteropService,
    )
    from lib.services.topology_presentation import TopologyPresentationService
    from lib.services.topology_studio import TopologyStudioService

    db = SQLiteDatabase(tmp_path / "atomic-import.sqlite")
    db.initialize()
    now_iso = datetime.now(timezone.utc).isoformat()
    with db.transaction(immediate=True) as conn:
        conn.execute(
            "INSERT INTO organizations(organization_id,slug,name,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            ("org-nat", "org-nat", "Nat Org", "ACTIVE", now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO projects(project_id,organization_id,slug,name,status,created_at,updated_at,governance_mode) VALUES(?,?,?,?,?,?,?,?)",
            ("proj-nat", "org-nat", "proj-nat", "Nat Project", "ACTIVE", now_iso, now_iso, "STANDARD"),
        )

    studio = TopologyStudioService(db)
    presentation = TopologyPresentationService(db)
    interop = NativeTopologyInteropService(db, topology_studio=studio, topology_presentation=presentation)

    preview = interop.preview_file(filename="lab.gns3", content=_gns3_switch_template())
    assert preview["report"]["format_id"] == "GNS3_PROJECT"
    assert "node.x" in preview["report"]["editable_in_canvas"]
    assert "qemu_disk_images" in preview["report"]["unsupported_for_export"]

    # Force a failure on the final presentation step and verify the entire import rolls back!
    def boom(*_args, **_kwargs):
        raise ValueError("simulated presentation failure")

    presentation.create_revision = boom  # type: ignore[method-assign]
    with pytest.raises(NativeTopologyInteropError, match="simulated presentation failure"):
        interop.import_file(
            project_id="proj-nat",
            name="Atomic Rollback Test",
            filename="lab.gns3",
            content=_gns3_switch_template(),
            actor="tester",
        )

    with db.connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM topology_profiles").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM topology_revisions").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM topology_source_artifacts").fetchone()[0] == 0

