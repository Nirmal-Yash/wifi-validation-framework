import React from "react";
import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {describe,expect,it,vi} from "vitest";
import {api} from "../api";
import {ArtifactLink,MetricSampleTable,StatusBadge} from "../components/ui";
import {mean,summarizeRunOutcomes,validSamples} from "../utils";

describe("StatusBadge",()=>{
  it("renders a human-readable semantic state",()=>{
    render(<StatusBadge value="LAB_FAILED"/>);
    expect(screen.getByText("Lab Failed")).toBeTruthy();
  });
  it("makes missing states explicit",()=>{
    render(<StatusBadge value={null}/>);
    expect(screen.getByText("Not recorded")).toBeTruthy();
  });
});

describe("Run outcome representation",()=>{
  it("does not treat warnings or pytest PASS as plain validation outcomes",()=>{
    const summary=summarizeRunOutcomes([
      {lifecycle_status:"RUNNING",business_outcome:null},
      {lifecycle_status:"COMPLETED",business_outcome:"VALIDATED"},
      {lifecycle_status:"COMPLETED",business_outcome:"VALIDATED_WITH_WARNINGS"},
      {lifecycle_status:"FAILED",business_outcome:"REJECTED"},
      {lifecycle_status:"LAB_FAILED",business_outcome:"UNVALIDATED"},
      {business_outcome:"PASS"},
    ]);
    expect(summary).toMatchObject({
      active:1,validated:1,validatedWithWarnings:1,rejected:1,unvalidated:1,
      missingOutcome:2,needsReview:2,
    });
  });
  it("does not infer active or successful Runs from missing lifecycle fields",()=>{
    expect(summarizeRunOutcomes([{}, {lifecycle_status:"COMPLETED"}])).toMatchObject({
      active:0,validated:0,validatedWithWarnings:0,rejected:0,unvalidated:0,needsReview:0,
    });
  });
});

describe("Registry measurement policy",()=>{
 it("uses the configured aggregate and decision value rather than labeling every metric as a mean",()=>{
  render(<MetricSampleTable metric={{name:"latency",unit:"ms",authoritative:true,measurement_policy:{aggregate:"p95",minimum_samples:3,eligible_samples:4,decision_value:19.5,status:"READY"},samples:[{value:10,status:"VALID"},{value:15,status:"VALID"},{value:20,status:"VALID"},{value:20,status:"VALID"}]}}/>);
  expect(screen.getByText("P95 decision value:")).toBeTruthy();
  expect(screen.getByText(/19.5 ms/)).toBeTruthy();
 });
});

describe("Metric sample representation",()=>{
  it("includes only valid, finite, non-warm-up numeric samples in summary statistics",()=>{
    const samples=[
      {status:"VALID",value:2},
      {status:"valid",value:"4.5"},
      {status:"VALID",value:100,warmup:true},
      {status:"INVALID",value:8},
      {status:"VALID",value:null},
      {status:"VALID",value:""},
      {status:"VALID",value:Infinity},
    ];
    expect(validSamples(samples).map(sample=>Number(sample.value))).toEqual([2,4.5]);
    expect(mean([2,null,"",NaN,"4"])).toBe(3);
    expect(mean([null,"",NaN])).toBeNull();
  });
});

describe("ArtifactLink",()=>{
  it("downloads verified artifacts via authenticated api.downloadArtifact blob flow",async()=>{
    const spy=vi.spyOn(api,"downloadArtifact").mockResolvedValue({
      blob:new Blob(["pcap-bytes"]),
      filename:"capture.pcap",
    });
    const origCreate=URL.createObjectURL;
    const origRevoke=URL.revokeObjectURL;
    URL.createObjectURL=vi.fn(()=>"blob:mock-url");
    URL.revokeObjectURL=vi.fn();
    try{
      render(<ArtifactLink artifact={{artifact_id:"art-99",display_name:"capture.pcap",downloadable:true}}/>);
      fireEvent.click(screen.getByRole("button",{name:"Download"}));
      await waitFor(()=>expect(spy).toHaveBeenCalledWith("art-99"));
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    }finally{
      spy.mockRestore();
      URL.createObjectURL=origCreate;
      URL.revokeObjectURL=origRevoke;
    }
  });
});
