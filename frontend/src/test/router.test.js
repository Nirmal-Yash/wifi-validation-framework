import {describe,expect,it,vi} from "vitest";
import {navigate,routeFor} from "../router";

describe("routeFor & navigate traversal",()=>{
  it("maps every static workspace, operations, governance, and doc route",()=>{
    const cases=[
      ["/",{name:"dashboard"}],
      ["/runs",{name:"runs"}],
      ["/regressions",{name:"regressions"}],
      ["/performance",{name:"performance"}],
      ["/telemetry",{name:"telemetry"}],
      ["/lab-health",{name:"lab-health"}],
      ["/artifacts",{name:"artifacts"}],
      ["/baselines",{name:"baselines"}],
      ["/operations",{name:"operations"}],
      ["/readiness",{name:"readiness"}],
      ["/workspace",{name:"workspace"}],
      ["/credentials",{name:"credentials"}],
      ["/configuration",{name:"configuration"}],
      ["/devices",{name:"devices"}],
      ["/topologies",{name:"topologies"}],
      ["/network-intent",{name:"network-intent"}],
      ["/pipelines",{name:"pipelines"}],
      ["/infrastructure",{name:"infrastructure"}],
      ["/administration",{name:"administration"}],
      ["/getting-started",{name:"getting-started"}],
      ["/docs",{name:"docs"}],
      ["/activate",{name:"account-access",mode:"activate"}],
      ["/reset-password",{name:"account-access",mode:"reset"}],
    ];
    for(const [path,expected] of cases){
      expect(routeFor(path)).toEqual(expected);
      expect(routeFor(path==="/"?"/":path+"/")).toEqual(expected);
    }
  });

  it("maps run and test detail routes including encoded IDs and query strings",()=>{
    expect(routeFor("/runs/run-123")).toEqual({name:"run",runId:"run-123"});
    expect(routeFor("/runs/run%20alpha/tests/result%2F7")).toEqual({name:"test",runId:"run alpha",testResultId:"result/7"});
    expect(routeFor("/runs/?launch=1")).toEqual({name:"runs"});
  });

  it("returns not-found for unknown paths and malformed run subpaths",()=>{
    expect(routeFor("/unknown-page")).toEqual({name:"not-found"});
    expect(routeFor("/runs/run-123/extra/invalid")).toEqual({name:"not-found"});
    expect(routeFor("/runs/run-123/tests")).toEqual({name:"not-found"});
  });

  it("navigates via pushState, fires popstate, and avoids redundant history entries",()=>{
    window.history.replaceState({},"","/");
    const onPop=vi.fn();
    window.addEventListener("popstate",onPop);
    const pushSpy=vi.spyOn(window.history,"pushState");
    navigate("/runs?launch=1");
    expect(window.location.pathname).toBe("/runs");
    expect(window.location.search).toBe("?launch=1");
    expect(onPop).toHaveBeenCalledTimes(1);
    expect(pushSpy).toHaveBeenCalledTimes(1);
    navigate("/runs?launch=1");
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(onPop).toHaveBeenCalledTimes(2);
    window.removeEventListener("popstate",onPop);
    pushSpy.mockRestore();
  });
});