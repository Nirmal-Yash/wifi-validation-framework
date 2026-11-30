import {describe,it,expect} from "vitest";
import {
 findPipelineCycle,
 layoutPipelineGraph,
 normalizePipelineSteps,
 validatePipelineGraph,
 wouldCreatePipelineCycle,
} from "../pipeline-graph";

const steps=[
 {key:"prepare",type:"WIFI_LAB_PROVISION"},
 {key:"validate",type:"VALIDATION_RUN",depends_on:[{step_key:"prepare",outcome:"SUCCESS"}]},
 {key:"recover",type:"PROVIDER_RECONCILE",depends_on:[{step_key:"prepare",outcome:"FAILURE"}]},
 {key:"report",type:"VALIDATION_RUN",depends_on:[{step_key:"validate",outcome:"COMPLETED"}]},
];

describe("pipeline dependency graph",()=>{
 it("keeps historical definitions sequential",()=>{
  expect(normalizePipelineSteps([{key:"one"},{key:"two"},{key:"three"}]).map(s=>s.depends_on)).toEqual([
   [],[{step_key:"one",outcome:"SUCCESS"}],[{step_key:"two",outcome:"SUCCESS"}]
  ]);
 });
 it("preserves explicit parallel roots and conditional edges",()=>{
  const normalized=normalizePipelineSteps([{key:"a",depends_on:[]},{key:"b",depends_on:[]}]);
  expect(normalized.map(s=>s.depends_on)).toEqual([[],[]]);
 });
 it("places dependencies before their children and exposes all edges",()=>{
  const graph=layoutPipelineGraph(steps);
  expect(graph.positions.prepare.x).toBeLessThan(graph.positions.validate.x);
  expect(graph.positions.prepare.x).toBeLessThan(graph.positions.recover.x);
  expect(graph.positions.validate.x).toBeLessThan(graph.positions.report.x);
  expect(graph.edges.map(edge=>edge.outcome)).toEqual(["SUCCESS","FAILURE","COMPLETED"]);
 });
 it("detects cycles and blocks cyclic edge additions before backend submission",()=>{
  expect(findPipelineCycle(steps)).toBeNull();
  expect(wouldCreatePipelineCycle(steps,"report","prepare")).toBe(true);
  expect(wouldCreatePipelineCycle(steps,"prepare","prepare")).toBe(true);
  expect(wouldCreatePipelineCycle(steps,"recover","report")).toBe(false);

  const cyclic=[
   {key:"a",type:"WIFI_LAB_PROVISION",depends_on:[{step_key:"b",outcome:"SUCCESS"}]},
   {key:"b",type:"VALIDATION_RUN",depends_on:[{step_key:"a",outcome:"SUCCESS"}]},
  ];
  const validation=validatePipelineGraph(cyclic);
  expect(validation.valid).toBe(false);
  expect(validation.cycle).toBeTruthy();
  expect(validation.errors.join(" ")).toContain("Cycle detected");
 });
 it("reports duplicate keys and unknown prerequisite references",()=>{
  const bad=[
   {key:"dup",type:"WIFI_LAB_PROVISION",depends_on:[{step_key:"missing_node",outcome:"SUCCESS"}]},
   {key:"dup",type:"VALIDATION_RUN",depends_on:[]},
  ];
  const validation=validatePipelineGraph(bad);
  expect(validation.valid).toBe(false);
  expect(validation.duplicateKeys).toEqual(["dup"]);
  expect(validation.unknownDependencies).toEqual(["dup -> missing_node"]);
 });
});
