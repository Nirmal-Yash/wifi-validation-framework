import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { api } from "@/api";

const ROOT = path.resolve(__dirname, "../../..");
const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function extractTopLevelFlowKeys(flowBody) {
  const keys = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let buf = "";
  for (let i = 0; i < flowBody.length; i += 1) {
    const ch = flowBody[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === "{") {
      depth += 1;
      buf = "";
    } else if (ch === "}") {
      depth -= 1;
      buf = "";
    } else if (depth === 0) {
      if (ch === ":") {
        const key = buf.trim().toLowerCase();
        if (HTTP_METHODS.has(key)) keys.push(key.toUpperCase());
        buf = "";
      } else if (ch === "," || ch === " ") {
        buf = ch === "," ? "" : buf;
      } else {
        buf += ch;
      }
    }
  }
  return keys;
}

function extractOpenApiOperations(specText) {
  const ops = new Set();
  const lines = specText.split(/\r?\n/);
  let inPaths = false;
  let currentPath = null;
  for (const line of lines) {
    if (/^paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    if (inPaths && /^\S/.test(line)) {
      break;
    }
    if (!inPaths) continue;

    const inlineMatch = line.match(/^  (\/[^:\s]*):\s*(\{.+\})\s*$/);
    if (inlineMatch) {
      const normPath = inlineMatch[1].replace(/\{[^}]+\}/g, ":param");
      currentPath = null;
      for (const method of extractTopLevelFlowKeys(inlineMatch[2].slice(1, -1))) {
        ops.add(`${method} ${normPath}`);
      }
      continue;
    }

    const pathMatch = line.match(/^  (\/[^:\s]*):\s*$/);
    if (pathMatch) {
      currentPath = pathMatch[1].replace(/\{[^}]+\}/g, ":param");
      continue;
    }
    const methodMatch = line.match(/^    (get|post|put|patch|delete):/);
    if (methodMatch && currentPath) {
      ops.add(`${methodMatch[1].toUpperCase()} ${currentPath}`);
    }
  }
  return ops;
}

function readBalancedArgs(text, openParenIdx) {
  let depth = 1;
  let inSingle = false;
  let inDouble = false;
  for (let i = openParenIdx + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\" && (inSingle || inDouble)) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) return text.slice(openParenIdx + 1, i);
      }
    }
  }
  return null;
}

function splitTopLevelFirstArg(argsText) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < argsText.length; i += 1) {
    const ch = argsText[i];
    if (ch === "\\" && (inSingle || inDouble)) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "(" || ch === "{" || ch === "[") depth += 1;
      else if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
      else if (ch === "," && depth === 0) {
        return [argsText.slice(0, i), argsText.slice(i + 1)];
      }
    }
  }
  return [argsText, ""];
}

function normalizeClientExpression(expr) {
  const pathWithoutQuery = expr.split("+query(")[0];
  const pieces = [];
  const tokenRegex = /"([^"]+)"|encode\([^)]+\)/g;
  let m;
  while ((m = tokenRegex.exec(pathWithoutQuery)) !== null) {
    pieces.push(m[1] !== undefined ? m[1] : ":param");
  }
  return pieces.join("").replace(/\/+/g, "/");
}

function extractClientOperations(apiText) {
  const calls = [];
  const lines = apiText.split(/\r?\n/);
  const fnRegex = /\b(request|rawRequest|rawDownload|rawDownloadPost)\(/g;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/ensureCsrf/.test(line) || line.trim().startsWith("async function")) continue;
    fnRegex.lastIndex = 0;
    let m;
    while ((m = fnRegex.exec(line)) !== null) {
      const fnName = m[1];
      const openIdx = m.index + fnName.length;
      const argsText = readBalancedArgs(line, openIdx);
      if (!argsText) continue;
      const [pathExpr, optPart] = splitTopLevelFirstArg(argsText);
      const methodMatch = optPart.match(/method\s*:\s*"(GET|POST|PUT|PATCH|DELETE)"/i);
      const method = fnName === "rawDownloadPost" ? "POST" : (methodMatch ? methodMatch[1].toUpperCase() : "GET");
      const normPath = normalizeClientExpression(pathExpr);
      if (normPath.startsWith("/")) {
        calls.push({ method, path: normPath, line: i + 1 });
      }
    }
    const dlMatch = line.match(/artifactDownloadUrl:.*=>.*"\s*\+\s*encode\(id\)\s*\+\s*"([^"]+)"/);
    if (dlMatch) {
      calls.push({ method: "GET", path: `/artifacts/:param${dlMatch[1]}`, line: i + 1 });
    }
  }
  return calls;
}

describe("Frontend api.js vs docs/openapi.yaml contract parity", () => {
  it("maps every frontend API client endpoint and HTTP method to a documented OpenAPI route", () => {
    const specText = fs.readFileSync(path.join(ROOT, "docs", "openapi.yaml"), "utf8");
    const apiText = fs.readFileSync(path.join(ROOT, "frontend", "src", "api.js"), "utf8");
    const specOps = extractOpenApiOperations(specText);
    const clientOps = extractClientOperations(apiText);

    expect(specOps.size).toBeGreaterThan(100);
    expect(clientOps.length).toBeGreaterThan(100);

    const undocumented = clientOps.filter((op) => !specOps.has(`${op.method} ${op.path}`));
    expect(undocumented).toEqual([]);
  });

  it("executes unmocked api.js requests cleanly with query params and Idempotency-Key on mutating verbs", async () => {
    const fetchMock = vi.fn(async (url) => ({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => (String(url).includes("/auth/csrf") ? { data: { csrf_token: "csrf-123" } } : { data: { items: [] } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await api.pipelines("proj-1", "lab-1");
      expect(fetchMock).toHaveBeenCalledWith("/api/v1/pipelines?project_id=proj-1&lab_id=lab-1", expect.anything());

      await api.providerRegistry();
      await api.nativeTopologyCodecs();
      await api.labProvisioningPlan("lab-1");
      await api.provisionLab("lab-1");

      await api.updateDevice("dev-1", { name: "Updated AP" });
      const patchCall = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith("/devices/dev-1") && init?.method === "PATCH");
      expect(patchCall).toBeTruthy();
      expect(patchCall[1].headers["Idempotency-Key"]).toBeTruthy();

      await api.revokeCredential("cred-1");
      const deleteCall = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith("/credentials/cred-1") && init?.method === "DELETE");
      expect(deleteCall).toBeTruthy();
      expect(deleteCall[1].headers["Idempotency-Key"]).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
