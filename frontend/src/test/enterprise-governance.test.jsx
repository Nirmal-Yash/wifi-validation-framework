import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api";
import ChangesPage from "@/pages/changes";
import ChangeDetailPage from "@/pages/change";
import DriftPage from "@/pages/drift";
import DriftDetailPage from "@/pages/drift-detail";
import KnowledgePage from "@/pages/knowledge";
import KnowledgeDocPage from "@/pages/knowledge-doc";
import AuditPage from "@/pages/audit";
import LoginPage from "@/pages/auth";
import { GlobalSearch } from "@/components/global-search";

vi.mock("@/api", () => ({
  api: {
    workspaceLabs: vi.fn(),
    topologies: vi.fn(),
    configurationProfiles: vi.fn(),
    changeRequests: vi.fn(),
    createChangeRequest: vi.fn(),
    getChangeRequest: vi.fn(),
    changeTimeline: vi.fn(),
    transitionChangeRequest: vi.fn(),
    driftRecords: vi.fn(),
    operationsOverview: vi.fn(),
    reconcileDrift: vi.fn(),
    driftRecord: vi.fn(),
    resolveDriftRecord: vi.fn(),
    knowledgeDocuments: vi.fn(),
    projectOnboarding: vi.fn(),
    searchEvidence: vi.fn(),
    createKnowledgeDocument: vi.fn(),
    getKnowledgeDocument: vi.fn(),
    createKnowledgeRevision: vi.fn(),
    publishKnowledgeRevision: vi.fn(),
    auditEvents: vi.fn(),
    exportAuditEvents: vi.fn(),
    createSecurityAuditCheckpoint: vi.fn(),
    oidcProviders: vi.fn(),
    startOidcAuthorize: vi.fn(),
    devices: vi.fn(),
  },
}));

const mockWorkspace = {
  activeOrganizationId: "org-1",
  activeProjectId: "project-1",
  activeLabId: "lab-1",
  selectedOrganization: { organization_id: "org-1", name: "Acme Corp" },
  selectedProject: { project_id: "project-1", name: "Core Campus" },
  selectedLab: { lab_id: "lab-1", name: "HQ Lab" },
  organizations: [{ organization_id: "org-1", name: "Acme Corp" }],
  projects: [{ project_id: "project-1", name: "Core Campus" }],
  labs: [{ lab_id: "lab-1", name: "HQ Lab" }],
  selectOrganization: vi.fn(),
  selectProject: vi.fn(),
  selectLab: vi.fn(),
};

vi.mock("@/components/workspace-context", () => ({
  useWorkspace: () => mockWorkspace,
  useWorkspaceOptional: () => mockWorkspace,
}));

const mockNotify = vi.fn();
vi.mock("@/components/notifications", () => ({
  useNotifications: () => ({ notify: mockNotify }),
}));

const ownerUser = {
  username: "approver-user",
  role: "OWNER",
  permissions: [
    "workspace.read",
    "changes.read",
    "changes.manage",
    "changes.approve",
    "drift.read",
    "drift.manage",
    "knowledge.read",
    "knowledge.manage",
    "knowledge.publish",
    "users.manage",
    "audit.export",
    "devices.read",
    "runs.read",
  ],
};

describe("Enterprise governance UI pages (Changes, Drift, Knowledge Vault, Audit, OIDC, Search)", () => {
  let queryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    api.workspaceLabs.mockResolvedValue({ items: [{ lab_id: "lab-1", name: "HQ Lab", status: "ACTIVE" }] });
    api.topologies.mockResolvedValue({ items: [{ profile_id: "top-1", name: "HQ Twin", latest_revision_id: "trev-1" }] });
    api.configurationProfiles.mockResolvedValue({ items: [{ profile_id: "cfg-1", name: "Switch Baseline" }] });
    api.devices.mockResolvedValue({ items: [{ device_id: "dev-1", name: "Core-RTR-01", vendor: "Cisco" }] });
  });

  afterEach(() => {
    cleanup();
    queryClient?.clear();
  });

  const wrap = (node) => render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);

  it("renders ChangesPage list, filter bar, and creates a new ChangeRequest", async () => {
    api.changeRequests.mockResolvedValue({
      items: [
        {
          change_id: "cr-101",
          project_id: "project-1",
          lab_id: "lab-1",
          title: "Enable 802.1X on Campus Access",
          change_type: "CONFIGURATION",
          status: "READY_FOR_APPROVAL",
          created_by: "netops-alice",
          updated_at: "2026-12-09T10:00:00Z",
        },
      ],
    });
    api.createChangeRequest.mockResolvedValue({ change_id: "cr-102", status: "DRAFT" });

    wrap(<ChangesPage user={ownerUser} />);
    expect(await screen.findByText("Enable 802.1X on Campus Access")).toBeTruthy();
    expect(screen.getByText("cr-101")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "New Change Request" }));
    fireEvent.change(await screen.findByPlaceholderText("e.g. Upgrade Core APs to 23.05.3"), {
      target: { value: "Upgrade Core IOS-XE to 17.12.2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create ChangeRequest" }));
    await waitFor(() =>
      expect(api.createChangeRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          project_id: "project-1",
          lab_id: "lab-1",
          title: "Upgrade Core IOS-XE to 17.12.2",
        }),
      ),
    );
  });

  it("renders ChangeDetailPage TraceabilityTimeline and requires justification on peer approval", async () => {
    api.getChangeRequest.mockResolvedValue({
      change_id: "cr-101",
      project_id: "project-1",
      lab_id: "lab-1",
      title: "Enable 802.1X on Campus Access",
      change_type: "CONFIGURATION",
      status: "READY_FOR_APPROVAL",
      risk_score: { score: 68, level: "HIGH", factors: ["security_domain"] },
      created_by: "netops-alice",
      created_at: "2026-12-09T09:00:00Z",
      linked_runs: [{ run_id: "run-50", status: "PASSED", created_at: "2026-12-09T09:30:00Z" }],
    });
    api.changeTimeline.mockResolvedValue({
      items: [
        { step: "CREATED", status: "COMPLETED", title: "ChangeRequest Created", timestamp: "2026-12-09T09:00:00Z", href: "/changes/cr-101" },
        { step: "REGRESSION", status: "PASSED", title: "Covering Regression run-50", timestamp: "2026-12-09T09:30:00Z", href: "/runs/run-50" },
      ],
    });
    api.transitionChangeRequest.mockResolvedValue({ status: "APPROVED" });

    wrap(<ChangeDetailPage changeId="cr-101" user={ownerUser} />);
    expect(await screen.findByText("Covering Regression run-50")).toBeTruthy();
    expect(screen.getByText("68/100 (HIGH)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const reasonBox = await screen.findByPlaceholderText("Provide audit justification…");
    fireEvent.change(reasonBox, { target: { value: "Peer reviewed regression output and ACL diff." } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.transitionChangeRequest).toHaveBeenCalledWith(
        "cr-101",
        expect.objectContaining({
          status: "APPROVED",
          require_peer_approval: true,
          comment: "Peer reviewed regression output and ACL diff.",
        }),
      ),
    );
  });

  it("renders DriftPage, bulk ignores cosmetic drift with mandatory note, and renders DriftDetailPage DiffViewer", async () => {
    api.driftRecords.mockResolvedValue({
      items: [
        {
          drift_id: "drf-cos-1",
          project_id: "project-1",
          lab_id: "lab-1",
          device_id: "dev-1",
          severity: "COSMETIC",
          status: "OPEN",
          occurrence_count: 3,
          drift_fields: [{ field: "banner_motd", expected: "A", observed: "B" }],
          detected_at: "2026-12-09T10:00:00Z",
        },
        {
          drift_id: "drf-sec-2",
          project_id: "project-1",
          lab_id: "lab-1",
          device_id: "dev-2",
          severity: "SECURITY",
          status: "OPEN",
          occurrence_count: 1,
          drift_fields: [{ field: "acl.vty", expected: "deny any", observed: "permit any" }],
          detected_at: "2026-12-09T10:05:00Z",
        },
      ],
    });
    api.operationsOverview.mockResolvedValue({ soc_metrics: { mttd_seconds: 24, mttr_seconds: 120 } });
    api.resolveDriftRecord.mockResolvedValue({ status: "IGNORED" });

    wrap(<DriftPage user={ownerUser} />);
    expect(await screen.findByText("dev-1")).toBeTruthy();
    expect(screen.getByText("dev-2")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select drift drf-cos-1" }));
    fireEvent.click(screen.getByRole("button", { name: /Ignore selected cosmetic \(1\)/ }));
    const noteBox = await screen.findByPlaceholderText("Provide audit justification…");
    fireEvent.change(noteBox, { target: { value: "Approved maintenance MOTD tweak." } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.resolveDriftRecord).toHaveBeenCalledWith("drf-cos-1", { status: "IGNORED", note: "Approved maintenance MOTD tweak." }));

    cleanup();
    api.driftRecord.mockResolvedValue({
      drift_id: "drf-sec-2",
      project_id: "project-1",
      lab_id: "lab-1",
      device_id: "dev-2",
      severity: "SECURITY",
      status: "RESOLVED",
      resolved_by: "system",
      resolution_note: "Auto-closed after observation matched baseline.",
      occurrence_count: 1,
      expected_sha256: "aaaa1111",
      observed_sha256: "bbbb2222",
      drift_fields: [{ field: "acl.vty", expected: "deny any", observed: "permit any" }],
      detected_at: "2026-12-09T10:05:00Z",
    });

    wrap(<DriftDetailPage driftId="drf-sec-2" user={ownerUser} />);
    expect(await screen.findByText(/Closed automatically by closed-loop reconciler/)).toBeTruthy();
    expect(screen.getByText("deny any")).toBeTruthy();
    expect(screen.getByText("permit any")).toBeTruthy();
  });

  it("renders KnowledgePage ADR template and KnowledgeDocPage immutable publish confirmation", async () => {
    api.knowledgeDocuments.mockResolvedValue({
      items: [{ doc_id: "doc-1", project_id: "project-1", title: "ADR-001 VLAN Segregation", slug: "adr-001", doc_type: "ADR", created_by: "secops", updated_at: "2026-12-09T08:00:00Z" }],
    });
    api.projectOnboarding.mockResolvedValue({ completed_steps: 5, total_steps: 7 });

    wrap(<KnowledgePage user={ownerUser} />);
    expect(await screen.findByText(/5 \/ 7 steps completed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Architecture Decision Records/ }));
    expect(await screen.findByText("ADR-001 VLAN Segregation")).toBeTruthy();

    cleanup();
    api.getKnowledgeDocument.mockResolvedValue({
      doc_id: "doc-1",
      project_id: "project-1",
      topology_profile_id: "top-1",
      doc_type: "ADR",
      slug: "adr-001",
      title: "ADR-001 VLAN Segregation",
      created_by: "secops",
      stale: false,
      revisions: [
        {
          revision_id: "krev-1",
          revision_number: 1,
          status: "DRAFT",
          adr_status: "PROPOSED",
          content_md: "## Context\nIsolate guest Wi-Fi.",
          created_by: "secops",
          created_at: "2026-12-09T08:00:00Z",
        },
      ],
    });
    api.publishKnowledgeRevision.mockResolvedValue({ revision_id: "krev-1", status: "PUBLISHED" });

    wrap(<KnowledgeDocPage docId="doc-1" user={ownerUser} />);
    expect(await screen.findByRole("button", { name: "Publish revision" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Publish revision" }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish immutable revision" }));
    await waitFor(() => expect(api.publishKnowledgeRevision).toHaveBeenCalledWith("doc-1", { revision_id: "krev-1" }));
  });

  it("renders AuditPage hash-chain verification banner and triggers CSV/JSON export", async () => {
    api.auditEvents.mockResolvedValue({
      total: 1,
      items: [
        {
          audit_id: "evt-1",
          occurred_at: "2026-12-09T10:15:00Z",
          actor_username: "approver-user",
          action: "CHANGE_REQUEST_APPROVED",
          resource_type: "CHANGE_REQUEST",
          resource_id: "cr-101",
          integrity_hash: "99aabbccddeeff0011223344",
          details: { comment: "Peer approved", trace_id: "tr-9001" },
        },
      ],
      chain_integrity: {
        status: "VERIFIED",
        verified: true,
        total_events: 1,
        checkpoint_count: 1,
        latest_chain_sha256: "99aabbccddeeff0011223344",
        reason: "All sequential audit hashes verified.",
      },
    });
    api.exportAuditEvents.mockResolvedValue({ blob: new Blob(["audit_id\nevt-1\n"], { type: "text/csv" }), filename: "audit.csv" });

    wrap(<AuditPage user={ownerUser} />);
    expect(await screen.findByText(/Chain integrity: VERIFIED/)).toBeTruthy();
    expect(screen.getByText(/cr-101/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(api.exportAuditEvents).toHaveBeenCalledWith("csv", {}));
  });

  it("renders dynamic OIDC PKCE SSO buttons on LoginPage when providers are configured", async () => {
    api.oidcProviders.mockResolvedValue({
      items: [
        { provider_id: "entra-prod", provider_type: "ENTRA_ID", display_name: "Corp Entra" },
        { provider_id: "google-corp", provider_type: "GOOGLE", display_name: "Workspace" },
      ],
    });
    wrap(<LoginPage onLogin={vi.fn()} />);
    expect(await screen.findByText(/Sign in with Corp Entra \(Microsoft Entra ID\)/)).toBeTruthy();
    expect(screen.getByText(/Sign in with Workspace \(Google\)/)).toBeTruthy();
  });

  it("supports 3-tab filtering (Pages / Evidence / Entities) in GlobalSearch", async () => {
    api.searchEvidence.mockResolvedValue({
      items: [{ entity_type: "KNOWLEDGE_DOC", entity_id: "doc-1", title: "VLAN Runbook", snippet: "trunk ports" }],
    });
    api.changeRequests.mockResolvedValue({
      items: [{ change_id: "cr-101", title: "Core ACL Fix", change_type: "CONFIGURATION", status: "DRAFT" }],
    });
    api.driftRecords.mockResolvedValue({ items: [] });

    wrap(
      <GlobalSearch
        navigationItems={[{ key: "changes", label: "Change Requests", group: "Validate", href: "/changes" }]}
        workspace={mockWorkspace}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search pages, evidence, and entities" }));
    expect(await screen.findByRole("tab", { name: "Pages" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Evidence/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Entities" })).toBeTruthy();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Core" } });
    fireEvent.click(screen.getByRole("tab", { name: "Entities" }));
    expect(await screen.findByText(/Core ACL Fix/)).toBeTruthy();
  });
});
