import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {api,clearCsrfToken} from "../api";

const response=(payload,status=200,contentType="application/json")=>({
 status,ok:status>=200&&status<300,
 headers:{get:()=>contentType},
 json:async()=>payload,
});
const success=data=>response({data});
const failure=(code,message,status)=>response({error:{code,message,details:{}}},status);

describe("Runner API session and CSRF client",()=>{
 beforeEach(()=>{clearCsrfToken();});
 afterEach(()=>{clearCsrfToken();vi.unstubAllGlobals();});

 it("sends mutations with an in-memory CSRF token and idempotency key",async()=>{
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(success({csrf_token:"csrf-in-memory"}))
   .mockResolvedValueOnce(success({process_id:1,status:"STARTED"}));
  vi.stubGlobal("fetch",fetchMock);
  await api.launch({firmware_version:"v1.0",tests:[]});
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const [csrfUrl,csrfInit]=fetchMock.mock.calls[0];
  const [launchUrl,launchInit]=fetchMock.mock.calls[1];
  expect(csrfUrl).toBe("/api/v1/auth/csrf");
  expect(csrfInit.method).toBe("GET");
  expect(launchUrl).toBe("/api/v1/runs");
  expect(launchInit.credentials).toBe("same-origin");
  expect(launchInit.cache).toBe("no-store");
  expect(launchInit.headers["X-CSRF-Token"]).toBe("csrf-in-memory");
  expect(launchInit.headers["Idempotency-Key"]).toBeTruthy();
  expect(localStorage.getItem("csrf-in-memory")).toBeNull();
 });

 it("refreshes CSRF once after CSRF_REQUIRED and preserves the idempotency key",async()=>{
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(success({csrf_token:"stale-csrf"}))
   .mockResolvedValueOnce(failure("CSRF_REQUIRED","refresh required",403))
   .mockResolvedValueOnce(success({csrf_token:"fresh-csrf"}))
   .mockResolvedValueOnce(success({process_id:2,status:"STARTED"}));
  vi.stubGlobal("fetch",fetchMock);
  await api.launch({firmware_version:"v1.0",tests:[]});
  expect(fetchMock).toHaveBeenCalledTimes(4);
  const firstMutation=fetchMock.mock.calls[1][1].headers;
  const retryMutation=fetchMock.mock.calls[3][1].headers;
  expect(firstMutation["X-CSRF-Token"]).toBe("stale-csrf");
  expect(retryMutation["X-CSRF-Token"]).toBe("fresh-csrf");
  expect(retryMutation["Idempotency-Key"]).toBe(firstMutation["Idempotency-Key"]);
 });

 it("sends an authenticated heartbeat without persisting browser credentials",async()=>{
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(success({csrf_token:"csrf-activity"}))
   .mockResolvedValueOnce(success({active:true}));
  vi.stubGlobal("fetch",fetchMock);
  await api.activity();
  expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/auth/activity");
  expect(fetchMock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe("csrf-activity");
  expect(fetchMock.mock.calls[1][1].credentials).toBe("same-origin");
 });

 it("broadcasts session expiry after a protected endpoint returns 401",async()=>{
  const fetchMock=vi.fn().mockResolvedValueOnce(failure("UNAUTHENTICATED","session expired",401));
  vi.stubGlobal("fetch",fetchMock);
  const listener=vi.fn();
  window.addEventListener("netregress:auth-expired",listener);
  await expect(api.runs()).rejects.toMatchObject({status:401,code:"UNAUTHENTICATED"});
  expect(listener).toHaveBeenCalledTimes(1);
  window.removeEventListener("netregress:auth-expired",listener);
 });

 it("exposes the release-gate and waiver endpoints",async()=>{
  const fetchMock=vi.fn().mockResolvedValueOnce(success({accepted:false,issues:[]})).mockResolvedValueOnce(success({items:[]})).mockResolvedValueOnce(success({summary:{total:0},items:[]}));
  vi.stubGlobal("fetch",fetchMock);
  await api.releaseGate("run 1","base/1");
  await api.waivers();
  await api.syncQueue(25);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/runs/run%201/release-gate?baseline_run_id=base%2F1");
  expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/waivers");
  expect(fetchMock.mock.calls[2][0]).toBe("/api/v1/sync/queue?limit=25");
 });
 it("exposes the credential, configuration and performance policy API routes",async()=>{
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(success({items:[]}))
   .mockResolvedValueOnce(success({items:[]}))
   .mockResolvedValueOnce(success({items:[]}))
   .mockResolvedValueOnce(success({items:[]}))
   .mockResolvedValueOnce(success({items:[]}));
  vi.stubGlobal("fetch",fetchMock);
  await api.credentials("project 1","ap/01");
  await api.configurationSchemas("project 1");
  await api.configurationProfiles("project 1");
  await api.performancePolicies("project 1");
  await api.performanceAssignments("project 1");
  expect(fetchMock.mock.calls.map(call=>call[0])).toEqual([
   "/api/v1/credentials?project_id=project+1&device_id=ap%2F01",
   "/api/v1/configuration/schemas?project_id=project+1",
   "/api/v1/configuration/profiles?project_id=project+1",
   "/api/v1/performance/policies?project_id=project+1",
   "/api/v1/performance/assignments?project_id=project+1",
  ]);
 });

 it("exposes the Project/Lab device inventory endpoints",async()=>{
  const device={device_id:"dev-1",project_id:"project 1",lab_id:"lab 1"};
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(success({items:[device]}))
   .mockResolvedValueOnce(success(device))
   .mockResolvedValueOnce(success({csrf_token:"device-csrf"}))
   .mockResolvedValueOnce(success(device))
   .mockResolvedValueOnce(success({...device,name:"Updated"}));
  vi.stubGlobal("fetch",fetchMock);
  await api.devices("project 1","lab 1");
  await api.device("device/1");
  await api.createDevice({project_id:"project 1",lab_id:"lab 1"});
  await api.updateDevice("device/1",{name:"Updated"});
  expect(fetchMock.mock.calls.map(call=>call[0])).toEqual([
   "/api/v1/devices?project_id=project+1&lab_id=lab+1&status=ACTIVE",
   "/api/v1/devices/device%2F1",
   "/api/v1/auth/csrf",
   "/api/v1/devices",
   "/api/v1/devices/device%2F1",
  ]);
  expect(fetchMock.mock.calls[3][1].headers["X-CSRF-Token"]).toBe("device-csrf");
  expect(fetchMock.mock.calls[4][1].method).toBe("PATCH");
 });

 it("rejects non-JSON proxy errors instead of interpreting them as API data",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(response(null,502,"text/html")));
  await expect(api.health()).rejects.toMatchObject({status:502,code:"INVALID_API_RESPONSE"});
 });
});


 it("retains the Tauri login session in memory through identity and first workspace requests",async()=>{
  vi.resetModules();
  const previousTauri=window.__TAURI__;
  window.__TAURI__={core:{invoke:vi.fn().mockResolvedValue("http://127.0.0.1:43210")}};
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(success({
    session_id:"opaque-desktop-test-session",
    csrf_token:"unused-for-desktop",
    username:"owner",
    role:"OWNER",
   }))
   .mockResolvedValueOnce(success({username:"owner",role:"OWNER",projects:["*"]}))
   .mockResolvedValueOnce(success({items:[]}));
  vi.stubGlobal("fetch",fetchMock);
  try{
   const desktopApi=await import("../api");
   await desktopApi.api.login("owner","local-test-password");
   const identity=await desktopApi.api.me();
   const organizations=await desktopApi.api.workspaceOrganizations();

   expect(identity.username).toBe("owner");
   expect(organizations.items).toEqual([]);
   expect(fetchMock).toHaveBeenCalledTimes(3);
   expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:43210/api/v1/auth/login");
   expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
   expect(fetchMock.mock.calls[1][0]).toBe("http://127.0.0.1:43210/api/v1/auth/me");
   expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer opaque-desktop-test-session");
   expect(fetchMock.mock.calls[2][0]).toBe("http://127.0.0.1:43210/api/v1/workspace/organizations");
   expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe("Bearer opaque-desktop-test-session");
   expect(window.localStorage.getItem("opaque-desktop-test-session")).toBeNull();
   desktopApi.clearDesktopSession();
  }finally{
   if(previousTauri===undefined)delete window.__TAURI__;
   else window.__TAURI__=previousTauri;
  }
 });

 it("decodes RFC 5987 UTF-8 filenames and attaches CSRF tokens in rawDownloadPost responses",async()=>{
  const headers={
   get:name=>{
    const key=String(name||"").toLowerCase();
    if(key==="content-disposition")return"attachment; filename=\"fallback.zip\"; filename*=UTF-8''topo%20export.gns3project";
    if(key==="x-netregress-conversion-report")return"{\"nodes\":2}";
    return null;
   },
  };
  const blobValue=new Blob(["zip-bytes"],{type:"application/zip"});
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(success({csrf_token:"csrf-download"}))
   .mockResolvedValueOnce({status:200,ok:true,headers,blob:async()=>blobValue});
  vi.stubGlobal("fetch",fetchMock);
  const payload=new FormData();
  payload.append("project_id","project-1");
  const result=await api.convertNativeTopology(payload);
  expect(result.filename).toBe("topo export.gns3project");
  expect(result.report).toBe("{\"nodes\":2}");
  expect(result.blob).toBe(blobValue);
  expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/topologies/convert/native");
  expect(fetchMock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe("csrf-download");
 });

