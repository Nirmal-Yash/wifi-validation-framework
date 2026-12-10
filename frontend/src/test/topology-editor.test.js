import { describe, expect, it } from "vitest";
import { autoLayoutTopology } from "../topology-editor";

const SAMPLE = {
  nodes: [
    { id: "c1", name: "sta-1", node_type: "station", x: 10, y: 10 },
    { id: "ap1", name: "ap-main", node_type: "access_point", x: 10, y: 10 },
    { id: "sw1", name: "sw-dist", node_type: "switch", x: 10, y: 10 },
    { id: "r1", name: "core-gw", node_type: "router", x: 10, y: 10 },
  ],
  links: [
    { id: "l1", source_node_id: "r1", target_node_id: "sw1" },
    { id: "l2", source_node_id: "sw1", target_node_id: "ap1" },
    { id: "l3", source_node_id: "ap1", target_node_id: "c1" },
  ],
};

describe("autoLayoutTopology", () => {
  it("orders semantic network tiers top-to-bottom in hierarchical mode", () => {
    const out = autoLayoutTopology(SAMPLE, { mode: "hierarchical" });
    const byId = Object.fromEntries(out.nodes.map((n) => [n.id, n]));
    expect(byId.r1.y).toBeLessThan(byId.sw1.y);
    expect(byId.sw1.y).toBeLessThan(byId.ap1.y);
    expect(byId.ap1.y).toBeLessThan(byId.c1.y);
  });

  it("supports layered and force layout modes without NaN or collisions", () => {
    for (const mode of ["layered", "force"]) {
      const out = autoLayoutTopology(SAMPLE, { mode });
      expect(out.nodes).toHaveLength(4);
      for (const n of out.nodes) {
        expect(Number.isFinite(n.x)).toBe(true);
        expect(Number.isFinite(n.y)).toBe(true);
      }
      for (let i = 0; i < out.nodes.length; i += 1) {
        for (let j = i + 1; j < out.nodes.length; j += 1) {
          const dist = Math.hypot(out.nodes[i].x - out.nodes[j].x, out.nodes[i].y - out.nodes[j].y);
          expect(dist).toBeGreaterThan(50);
        }
      }
    }
  });
});
