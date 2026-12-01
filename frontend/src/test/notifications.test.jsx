import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationBellDrawer, NotificationProvider, useNotifications } from "@/components/notifications";
import { PreflightConfirmDialog } from "@/components/preflight-dialog";

function TriggerHarness() {
  const { notify } = useNotifications();
  return (
    <div>
      <button
        type="button"
        onClick={() => notify({ title: "Config revision #4 published", description: "Assigned to Lab Alpha", tone: "success", category: "CONFIG" })}
      >
        Emit Config Update
      </button>
      <NotificationBellDrawer />
    </div>
  );
}

describe("Notification toast stack & Preflight confirmation dialog", () => {
  afterEach(() => cleanup());

  it("renders accessible toasts, tracks unread badge count, and clears unread when bell sheet opens", async () => {
    render(
      <NotificationProvider>
        <TriggerHarness />
      </NotificationProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Emit Config Update" }));
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByText("Config revision #4 published")).toBeTruthy();
    const bell = screen.getByRole("button", { name: /Activity notifications \(1 unread\)/ });
    fireEvent.click(bell);
    expect(await screen.findByText("Activity & Configuration Log")).toBeTruthy();
    expect(screen.getAllByText("Assigned to Lab Alpha").length).toBeGreaterThanOrEqual(1);
  });

  it("blocks confirmation on BLOCKED preflight report and renders diff & flaky advisories", () => {
    const onConfirm = vi.fn();
    const report = {
      status: "BLOCKED",
      ready: false,
      checks: [
        { code: "CREDENTIAL_REVOKED", category: "CREDENTIAL", status: "BLOCK", title: "Revoked credential", detail: "Router SSH revoked.", remediation: "Rotate secret" },
      ],
      impact: {
        summary: "Targets Lab Alpha",
        affected_labs: [{ lab_id: "lab-1" }],
        affected_devices: [{ device_id: "d1", name: "Core Router", device_type: "ROUTER" }],
        affected_pipelines: [],
        affected_ansible_plans: [],
        active_locks: [],
        diff: { added_count: 1, changed_count: 1, removed_count: 0, changes: [{ change: "MODIFIED", path: "psk_password", before: "[REDACTED]", after: "[REDACTED]" }] },
      },
      advisories: { flaky_tests: [{ test_id: "wifi.assoc", pass_count: 2, fail_count: 1, sample_size: 3 }], expiring_waivers: [] },
    };
    render(
      <PreflightConfirmDialog
        open
        onOpenChange={() => {}}
        report={report}
        onConfirm={onConfirm}
      />
    );
    expect(screen.getByText("Revoked credential")).toBeTruthy();
    expect(screen.getByText("Core Router (ROUTER)")).toBeTruthy();
    expect(screen.getByText("psk_password")).toBeTruthy();
    expect(screen.getByText(/wifi\.assoc/)).toBeTruthy();
    const confirmBtn = screen.getByRole("button", { name: "Blocked by pre-flight" });
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.click(confirmBtn);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("fails closed when pre-flight fails to load or returns null report", () => {
    const onConfirm = vi.fn();
    render(
      <PreflightConfirmDialog
        open
        onOpenChange={() => {}}
        report={null}
        error={new Error("Backend unreachable")}
        onConfirm={onConfirm}
      />
    );
    const unavailableBtn = screen.getByRole("button", { name: "Pre-flight unavailable" });
    expect(unavailableBtn.disabled).toBe(true);
    fireEvent.click(unavailableBtn);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
