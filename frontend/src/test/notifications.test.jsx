import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationBellDrawer, NotificationProvider, useNotifications } from "@/components/notifications";
import { OperationModeBar } from "@/components/operation-mode";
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
  afterEach(() => {
    cleanup();
    try { window.sessionStorage?.clear(); } catch {}
  });

  it("renders accessible toasts, tracks unread badge count without auto-marking all read on open, and supports Mark read & keyboard filter tabs", async () => {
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
    expect(await screen.findByText("Session Activity & Configuration Log")).toBeTruthy();
    expect(screen.getAllByText("Assigned to Lab Alpha").length).toBeGreaterThanOrEqual(1);
    // Unread count remains 1 until operator acknowledges (bell is hidden behind modal sheet while open)
    expect(screen.getByRole("button", { name: /Activity notifications \(1 unread\)/, hidden: true })).toBeTruthy();
    const allTab = screen.getByRole("tab", { name: "All" });
    fireEvent.keyDown(allTab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Config & Topology" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(screen.getByRole("button", { name: "Activity notifications", hidden: true })).toBeTruthy();
  });

  it("renders accurate StatusBadge and gates confirmation across READY, WARNING, BLOCKED, and error states", () => {
    const onConfirm = vi.fn();
    const onRetry = vi.fn();
    const makeReport = (status) => ({
      status,
      ready: status !== "BLOCKED",
      checks: [
        { code: "CHECK_1", category: "CREDENTIAL", status: status === "BLOCKED" ? "BLOCK" : status === "WARNING" ? "WARN" : "PASS", title: "Sample check", detail: "Check detail", remediation: "Fix" },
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
    });

    // 1. READY -> badge says Ready, confirm enabled
    const { rerender } = render(
      <PreflightConfirmDialog open onOpenChange={() => {}} report={makeReport("READY")} onConfirm={onConfirm} />
    );
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.queryByText("Not recorded")).toBeNull();
    const readyBtn = screen.getByRole("button", { name: "Proceed" });
    expect(readyBtn.disabled).toBe(false);
    fireEvent.click(readyBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    // 2. WARNING -> badge says Warning, requires explicit warning acknowledgement
    rerender(
      <PreflightConfirmDialog open onOpenChange={() => {}} report={makeReport("WARNING")} onConfirm={onConfirm} />
    );
    expect(screen.getByText("Warning")).toBeTruthy();
    const warnBtn = screen.getByRole("button", { name: "Proceed" });
    expect(warnBtn.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(warnBtn.disabled).toBe(false);

    // 3. BLOCKED -> badge says Blocked, confirm disabled
    rerender(
      <PreflightConfirmDialog open onOpenChange={() => {}} report={makeReport("BLOCKED")} onConfirm={onConfirm} />
    );
    expect(screen.getByText("Blocked")).toBeTruthy();
    expect(screen.getByText("Core Router (ROUTER)")).toBeTruthy();
    expect(screen.getByText("psk_password")).toBeTruthy();
    expect(screen.getByText(/wifi\.assoc/)).toBeTruthy();
    const confirmBtn = screen.getByRole("button", { name: "Blocked by pre-flight" });
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    // 4. Error / missing report -> confirm disabled and Retry pre-flight available
    rerender(
      <PreflightConfirmDialog
        open
        onOpenChange={() => {}}
        report={null}
        error={new Error("Backend unreachable")}
        onRetry={onRetry}
        onConfirm={onConfirm}
      />
    );
    const unavailableBtn = screen.getByRole("button", { name: "Pre-flight unavailable" });
    expect(unavailableBtn.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Retry pre-flight" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("supports arrow-key roving focus across OperationModeBar tabs", () => {
    function ModeHarness() {
      const [mode, setMode] = React.useState("a");
      return (
        <OperationModeBar
          activeMode={mode}
          onModeChange={setMode}
          modes={[
            { id: "a", label: "Mode A" },
            { id: "b", label: "Mode B", disabled: true },
            { id: "c", label: "Mode C" },
          ]}
        />
      );
    }
    render(<ModeHarness />);
    const tabA = screen.getByRole("tab", { name: "Mode A" });
    fireEvent.keyDown(tabA, { key: "ArrowRight" });
    const tabC = screen.getByRole("tab", { name: "Mode C" });
    expect(tabC.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabC);
  });

  it("isolates persisted notifications per signed-in user scopeKey", () => {
    window.sessionStorage.clear();
    function TriggerNotify({ label }) {
      const { notify } = useNotifications();
      return <button type="button" onClick={() => notify({ title: label, tone: "info" })}>{label}</button>;
    }
    const { rerender } = render(
      <NotificationProvider key="alice" scopeKey="alice">
        <TriggerNotify label="Alice private event" />
        <NotificationBellDrawer />
      </NotificationProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Alice private event" }));
    expect(screen.getByRole("button", { name: /Activity notifications \(1 unread\)/ })).toBeTruthy();

    rerender(
      <NotificationProvider key="bob" scopeKey="bob">
        <TriggerNotify label="Bob event" />
        <NotificationBellDrawer />
      </NotificationProvider>
    );
    expect(screen.queryByRole("button", { name: /Activity notifications \(1 unread\)/ })).toBeNull();
    expect(screen.queryByText("Alice private event")).toBeNull();
  });
});
