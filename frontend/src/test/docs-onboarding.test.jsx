import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api";
import GettingStartedPage from "@/pages/getting-started";
import DocsPage from "@/pages/docs";
import { HelpDrawerButton } from "@/components/help-drawer";
import { NetRegressLogo } from "@/components/brand-logo";

vi.mock("@/api", () => ({
  api: {
    workspaceOrganizations: vi.fn(),
    devices: vi.fn(),
    credentials: vi.fn(),
    topologies: vi.fn(),
    runs: vi.fn(),
    baselines: vi.fn(),
    knowledgeDocuments: vi.fn(),
    projectOnboarding: vi.fn(),
  },
}));

vi.mock("@/components/workspace-context", () => ({
  useWorkspace: () => ({
    activeOrganizationId: "org-1",
    activeProjectId: "proj-1",
    activeLabId: "lab-1",
    selectedProject: { name: "Campus Wi-Fi" },
    selectedLab: { name: "RF Lab 1", provider_id: "gns3", runtime_state: "READY" },
  }),
}));

vi.mock("@/router", () => ({ navigate: vi.fn() }));

describe("Custom brand logo, Getting Started onboarding, Docs & Help drawer", () => {
  let queryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    api.workspaceOrganizations.mockResolvedValue({ items: [{ organization_id: "org-1" }] });
    api.devices.mockResolvedValue({ items: [{ device_id: "dev-1" }] });
    api.credentials.mockResolvedValue({ items: [{ credential_id: "cred-1", status: "ACTIVE", verification_status: "VERIFIED" }] });
    api.topologies.mockResolvedValue({ items: [{ profile_id: "topo-draft", status: "ACTIVE", published_revision_count: 0 }] });
    api.runs.mockResolvedValue({ items: [{ run_id: "run-failed", lifecycle: "COMPLETED", outcome: "FAIL", environment_health: "HEALTHY" }] });
    api.baselines.mockResolvedValue({ items: [] });
    api.knowledgeDocuments.mockResolvedValue({ items: [] });
    api.projectOnboarding.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
    queryClient?.clear();
  });

  it("renders new 3-node chevron SVG brand logo cleanly", () => {
    const { container } = render(<NetRegressLogo size={36} />);
    const svg = container.querySelector("svg.nr-logo");
    expect(svg).toBeTruthy();
    expect(svg.querySelectorAll("circle").length).toBe(3);
  });

  it("renders live 7-step Getting Started checklist and interactive Welcome Tour dialog", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <GettingStartedPage />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.getByText(/4\/7 complete/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Interactive Welcome Tour" }));
    expect(await screen.findByText("Deterministic Wi-Fi & Network Validation")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Organization -> Project -> Lab Isolation")).toBeTruthy();
  });

  it("renders searchable production Docs manual and HelpDrawer SOP guide", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <DocsPage />
      </QueryClientProvider>
    );
    expect(screen.getByRole("img", { name: /NetRegress four-tier local-first system architecture/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter documentation sections"), { target: { value: "rbac" } });
    expect(screen.getByRole("button", { name: /RBAC Roles/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /3\. Topology Studio/ })).toBeNull();

    cleanup();
    render(<HelpDrawerButton routeName="dashboard" />);
    fireEvent.click(screen.getByRole("button", { name: "Help and documentation drawer" }));
    expect(await screen.findByText(/top header workspace bar/)).toBeTruthy();
  });

  it("distinguishes failed onboarding API probes from empty resources and unverified credentials", async () => {
    api.devices.mockRejectedValue(new Error("Device service down"));
    api.credentials.mockResolvedValue({ items: [{ credential_id: "cred-1", status: "ACTIVE", verification_status: "UNVERIFIED" }] });
    render(
      <QueryClientProvider client={queryClient}>
        <GettingStartedPage />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.getByText(/1 unable to verify/)).toBeTruthy());
    expect(screen.getByText(/Unable to verify Device inventory/)).toBeTruthy();
    expect(screen.getByText(/0 verified yet/)).toBeTruthy();
  });
});
