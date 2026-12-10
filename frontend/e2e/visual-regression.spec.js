import { expect, test } from "@playwright/test";

async function mockApi(page) {
  await page.route("**/api/v1/**", async (route) => {
    const url = route.request().url();
    const ok = (data) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data }),
      });

    if (url.includes("/auth/me")) {
      return ok({
        authenticated: true,
        username: "admin",
        role: "OWNER",
        permissions: ["*"],
      });
    }
    if (url.includes("/auth/csrf")) return ok({ csrf_token: "pw-csrf-token" });
    if (url.includes("/workspace/organizations")) {
      return ok({ items: [{ organization_id: "org-1", slug: "acme", name: "Acme", status: "ACTIVE" }] });
    }
    if (url.includes("/workspace/projects") && !url.includes("/labs") && !url.includes("/members")) {
      return ok({
        items: [{ project_id: "proj-1", organization_id: "org-1", slug: "core", name: "Core Net", status: "ACTIVE", governance_mode: "CONTROLLED" }],
      });
    }
    if (url.includes("/labs")) {
      return ok({
        items: [{ lab_id: "lab-1", project_id: "proj-1", name: "GNS3 Lab", provider_id: "gns3", runtime_state: "READY", status: "ACTIVE", topology_version: 1 }],
      });
    }
    if (url.includes("/readiness")) {
      return ok({ status: "ready", summary: "All runtime checks passed", checks: [{ check_id: "db", status: "PASS", message: "SQLite v43" }] });
    }
    if (url.includes("/workers")) {
      return ok({ items: [], summary: { total: 0, active: 0, stale: 0, degraded: 0 } });
    }
    if (url.includes("/operations-overview")) {
      return ok({
        executive_summary: { total_devices: 4, active_runs: 0, open_drifts: 0, open_changes: 0, pass_rate_7d: 100 },
        scoped_operations: {},
      });
    }
    if (url.includes("/topologies/native/codecs")) {
      return ok({ items: [{ format_id: "GNS3_PROJECT", label: "GNS3 (.gns3)" }] });
    }
    return ok({ items: [], total: 0, page: 1, pages: 1 });
  });
}

const ROUTES = ["/", "/getting-started", "/docs", "/topologies", "/workspace", "/readiness"];

test.describe("Multi-viewport layout & zero-console-error browser QA", () => {
  for (const path of ROUTES) {
    test(`renders ${path} cleanly without horizontal overflow or runtime errors`, async ({ page }) => {
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });

      await mockApi(page);
      await page.goto(path, { waitUntil: "networkidle" });
      await expect(page.locator("main")).toBeVisible();

      const overflowInfo = await page.evaluate(() => {
        const vw = window.innerWidth;
        const sw = document.documentElement.scrollWidth;
        if (sw <= vw + 2) return { overflow: false };
        const offenders = [];
        for (const el of document.querySelectorAll("*")) {
          const r = el.getBoundingClientRect();
          if (r.right > vw + 2) {
            offenders.push({ tag: el.tagName, cls: el.className, right: Math.round(r.right), vw });
            if (offenders.length >= 5) break;
          }
        }
        return { overflow: true, sw, vw, offenders };
      });
      expect(overflowInfo, JSON.stringify(overflowInfo)).toEqual({ overflow: false });

      // Verify dark/light theme toggle works cleanly without breaking layout
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      const darkOverflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth + 2;
      });
      expect(darkOverflow).toBe(false);
      expect(errors).toEqual([]);
    });
  }
});
