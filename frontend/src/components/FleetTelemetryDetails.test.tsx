import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { AppProvider, useApp } from "@/context";
import { OverviewPage } from "@/pages/OverviewPage";
import type { OverviewBlock, OverviewResponse, SystemRow } from "@/lib/types";

const api = vi.hoisted(() => ({
  useApi: vi.fn(),
  downloadCsv: vi.fn(),
}));

vi.mock("@/lib/api", () => api);
vi.mock("@/auth", () => ({
  useAuth: () => ({
    status: "authenticated",
    user: null,
    config: null,
    error: null,
    signIn: async () => undefined,
    signOut: async () => undefined,
  }),
}));
vi.mock("@/components/DashboardCharts", () => ({
  DashboardCharts: () => <div>Portfolio charts</div>,
  CoverageAndTables: () => <div>Portfolio coverage</div>,
}));

function overview(originator: string): OverviewResponse {
  const block = {
    queried: true,
    provisional: originator !== "Sunnova",
    kpis: {
      population: "residential",
      label: `${originator} book`,
      unit: "dataloggers",
      expected: 100,
      input_present: 10,
      input_unknown: 0,
      input_absent: 0,
      input_not_applicable: 0,
      snowflake_present: 0,
      snowflake_unknown: 0,
      snowflake_absent: 0,
      snowflake_not_applicable: 0,
      reporting: 40,
      reporting_rate: 0.4,
      pipeline_gaps: 5,
      unmapped: null,
      input_of_expected: 0.5,
      snowflake_of_expected: 0.4,
      downstream_status: "available",
      pipeline_gap_status: "available",
    },
    stages: [],
    status_distribution: [],
    groups: [],
    group_kind: "oem",
    group_title: "",
    oems: [],
    freshness: [],
    spear: {
      applicable: false,
      applicable_systems: 0,
      configured: 0,
      simulating: 0,
      configured_not_simulating: 0,
      not_configured: 0,
      rate: null,
      by_originator: [],
      note: "",
    },
    exceptions: [],
    exception_count: null,
  } as OverviewBlock;
  return {
    data_mode: "mock",
    snapshot_at: "2026-12-02T18:05:00Z",
    snapshot_label: originator,
    note: "",
    active_population: "residential",
    reporting_period: { start: "2026-11-22", end: "2026-11-28", downstream_supported: true, label: "2026-11-22 to 2026-11-28" },
    banner: { residential_expected: 100, commercial_expected: null, commercial_queried: false },
    active: block,
    residential: block,
    commercial: { ...block, queried: false },
    recovery: {
      provisional: true,
      data_mode: "mock",
      rule: "Not queried.",
      disclaimer: "Recovery classes were not read from Snowflake.",
      residential: {
        population: "residential",
        label: originator,
        expected: null,
        opportunities: 0,
        counts: { backend: null, remote: null, truck_roll: null, needs_investigation: null },
        verified_restores: null,
        provisional: true,
        data_mode: "mock",
      },
      commercial: {
        population: "commercial",
        label: "Commercial",
        expected: null,
        opportunities: null,
        counts: { backend: null, remote: null, truck_roll: null, needs_investigation: null },
        verified_restores: null,
        provisional: true,
        data_mode: "mock",
      },
    },
    options: { originators: ["Sunnova"], oems: ["Enphase"], financial_accounts: [], finance_types: ["Lease"], funds: [], statuses: [], windows: [] },
  };
}

const row = {
  data_mode: "mock",
  population: "residential",
  population_label: "Sunnova dataloggers",
  originator: "Sunnova",
  system_id: "SYS-SN-001",
  record_kind: "datalogger",
  financial_account_id: "FA-SN-001",
  contract_number: null,
  site_id: null,
  site_key: null,
  pid: null,
  oem_id: null,
  oem_display: "Enphase",
  oem_verified: true,
  finance_type: "Lease",
  finance_type_verified: true,
  fund: "TEP 8-A",
  fund_verified: true,
  reporting_status: "REPORTING",
  status_reason: "",
  pipeline_gap: false,
  pipeline_gap_detail: null,
  chip_status: "REPORTING",
  measurement_state: "present",
  measurement_value: 1,
  measurement_evidence: "",
  last_measurement_on: "2026-11-28",
  last_ingested_on: null,
  decoy_as_of_date: null,
  window_days: 7,
  expected: true,
  expected_reason: null,
  estimate_only: false,
  asset_status: "In Service",
  account_status: "Open",
  commercial_status: null,
  asset_owner: null,
  ssm_id: null,
  meter_serial: "M-SN-001",
  data_source_id: 1,
  oem_mapped: { state: "present", evidence: "" },
  source_reported: { state: "present", evidence: "" },
  in_pdr_share: { state: "present", evidence: "" },
  in_snowflake_fact: { state: "present", evidence: "" },
  spear_configured: { state: "unknown", evidence: "" },
  spear_simulating: { state: "unknown", evidence: "" },
  billing_r: { state: "unknown", evidence: "" },
  extra_stages: [],
  notes: [],
} as SystemRow;

function systemsPayload(path: string) {
  const params = new URLSearchParams(path.split("?")[1] || "");
  return {
    data_mode: "mock",
    total: 80,
    unfiltered_total: 200,
    page: Number(params.get("page") || 1),
    page_size: Number(params.get("page_size") || 25),
    rows: [row],
    detail_message: null,
    search_fields: [
      { id: "all", label: "All Fields", available: true },
      { id: "system_id", label: "System ID", available: true },
      { id: "serial", label: "Datalogger Serial Number", available: true },
      { id: "site_id", label: "Site ID (unavailable)", available: false },
      { id: "pid", label: "PID (unavailable)", available: false },
      { id: "financial_account", label: "Financial Account", available: true },
      { id: "oem_id", label: "OEM ID (unavailable)", available: false },
    ],
    sortable: ["system_id", "oem_display", "reporting_status", "meter_serial"],
    table_filters: [
      { id: "oem", label: "OEM", available: true, reason: null, options: [{ value: "Enphase", label: "Enphase" }, { value: "SolarEdge", label: "SolarEdge" }] },
      { id: "finance_type", label: "Finance Type", available: true, reason: null, options: [{ value: "Lease", label: "Lease" }] },
      { id: "last_measurement", label: "Last Measurement", available: false, reason: "Not Available. There is no validated bucket list.", options: [] },
    ],
  };
}

function Probe() {
  const { openSystemId } = useApp();
  const [params] = useSearchParams();
  return <div data-testid="probe">{`${openSystemId || "closed"}|${params.toString()}`}</div>;
}

function latest(calls: string[], marker: string) {
  return [...calls].reverse().find((path) => path.includes(marker)) || "";
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("Fleet Telemetry Details search and local filters", () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    api.downloadCsv.mockReset();
    api.downloadCsv.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
    api.useApi.mockImplementation((path: string | null) => {
      calls.push(path || "");
      if (!path) return { data: null, error: null, loading: false };
      if (path.includes("/api/overview")) {
        const originator = new URLSearchParams(path.split("?")[1] || "").get("originator") || "Sunnova";
        return { data: overview(originator), error: null, loading: false };
      }
      if (path.includes("/api/systems")) return { data: systemsPayload(path), error: null, loading: false };
      return { data: null, error: null, loading: false };
    });
  });

  it("keeps table search, filters, sort, page, columns, and export off the dashboard", async () => {
    render(
      <MemoryRouter initialEntries={["/?originator=Sunnova&oem=Enphase"]}>
        <AppProvider>
          <Probe />
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Fleet Telemetry Details" })).toBeInTheDocument();
    expect(screen.getByText(/Dashboard · oem: Enphase/)).toBeInTheDocument();
    expect(screen.getAllByText("80 of 200 dataloggers")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Filters" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Search field" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Search field" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search telemetry records"), { target: { value: "SYS-SN-001" } });
    fireEvent.keyDown(screen.getByLabelText("Search telemetry records"), { key: "Enter" });

    await waitFor(() => {
      const params = new URLSearchParams(latest(calls, "/api/systems").split("?")[1]);
      expect(params.get("detail_q")).toBe("SYS-SN-001");
      expect(params.get("detail_q_field")).toBeNull();
      expect(params.get("originator")).toBe("Sunnova");
      expect(params.get("oem")).toBe("Enphase");
    });
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("detail_"))).toBe(true);

    const categories = screen.getByRole("listbox", { name: "Filter categories" });
    expect(within(categories).getByRole("option", { name: /Last Measurement/ })).toHaveAttribute("aria-disabled", "true");
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /^OEM/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Enphase" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "SolarEdge" }));
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Finance Type/ }));
    expect(within(categories).getByRole("option", { name: /Finance Type/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Lease" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      const params = new URLSearchParams(latest(calls, "/api/systems").split("?")[1]);
      expect(params.get("detail_oem")?.split("\u001f")).toEqual(["Enphase", "SolarEdge"]);
      expect(params.get("detail_finance_type")).toBe("Lease");
      expect(params.get("oem")).toBe("Enphase");
    });
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("detail_"))).toBe(true);
    expect(screen.getByText(/Dashboard · oem: Enphase/)).toBeInTheDocument();
    expect(screen.getByText(/Table · oem: Enphase/)).toBeInTheDocument();
    expect(screen.getByText(/Table · finance type: Lease/)).toBeInTheDocument();

    const table = screen.getByRole("table");
    expect(within(table).getByText("Last Ingestion").closest("button")).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: /^Status/ }));
    await waitFor(() => expect(new URLSearchParams(latest(calls, "/api/systems").split("?")[1]).get("sort")).toBe("reporting_status"));
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("sort=reporting_status"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "OEM" }));
    expect(within(screen.getByRole("table")).queryByRole("button", { name: /^OEM/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(new URLSearchParams(latest(calls, "/api/systems").split("?")[1]).get("page")).toBe("2"));
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("page=2"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const exported = new URLSearchParams(String(api.downloadCsv.mock.calls.at(-1)?.[0] || ""));
    expect(exported.get("detail")).toBe("1");
    expect(exported.has("page")).toBe(false);
    expect(exported.has("page_size")).toBe(false);
    expect(exported.get("originator")).toBe("Sunnova");
    expect(exported.get("oem")).toBe("Enphase");
    expect(exported.get("detail_oem")?.split("\u001f")).toEqual(["Enphase", "SolarEdge"]);
    expect(exported.get("detail_finance_type")).toBe("Lease");
    expect(exported.get("detail_q")).toBe("SYS-SN-001");
    expect(exported.get("window_days")).toBe("7");

    fireEvent.click(screen.getByRole("button", { name: "Open record SYS-SN-001" }));
    expect(screen.getByTestId("probe").textContent).toContain("SYS-SN-001");
    expect(screen.getByTestId("probe").textContent).toContain("originator=Sunnova");
    expect(screen.getByTestId("probe").textContent).toContain("oem=Enphase");
    expect(screen.getByTestId("probe").textContent).not.toContain("detail_");
    expect(latest(calls, "/api/overview")).not.toContain("detail_");

    fireEvent.click(screen.getByRole("button", { name: "Reset table filters" }));
    await waitFor(() => {
      const params = new URLSearchParams(latest(calls, "/api/systems").split("?")[1]);
      expect(params.get("detail_oem")).toBeNull();
      expect(params.get("detail_finance_type")).toBeNull();
      expect(params.get("detail_q")).toBe("SYS-SN-001");
      expect(params.get("originator")).toBe("Sunnova");
      expect(params.get("oem")).toBe("Enphase");
      expect(params.get("window_days")).toBe("7");
    });
    expect(screen.getByText(/Dashboard · oem: Enphase/)).toBeInTheDocument();
    expect(screen.queryByText(/Table ·/)).not.toBeInTheDocument();
    expect(screen.getByTestId("probe").textContent).toContain("originator=Sunnova");
  });

  it("opens the table filter panel from the table search and leaves dashboard requests unchanged", async () => {
    render(
      <MemoryRouter initialEntries={["/?originator=Sunnova&oem=Enphase"]}>
        <AppProvider>
          <Probe />
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Fleet Telemetry Details" })).toBeInTheDocument();
    await settle();
    const tableSearch = screen.getByLabelText("Search telemetry records");
    fireEvent.focus(tableSearch);
    await settle();
    expect(await screen.findByRole("dialog", { name: "Table filters" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog", { name: "Table filters" })).getByRole("option", { name: /Mapping Status/ })).not.toHaveAttribute("aria-disabled", "true");
    expect(within(screen.getByRole("dialog", { name: "Table filters" })).getByRole("listbox", { name: "Filter categories" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("dialog", { name: "Table filters" })).not.toBeInTheDocument();
    expect(tableSearch).toHaveFocus();
    fireEvent.click(tableSearch);
    await settle();
    const dialog = await screen.findByRole("dialog", { name: "Table filters" });
    expect(within(dialog).getByRole("listbox", { name: "Filter categories" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("heading", { name: "Search field" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("option", { name: /Portfolio/ })).toBeInTheDocument();
    const blocked = within(dialog).getByRole("option", { name: /Last Measurement/ });
    expect(blocked).toHaveAttribute("aria-disabled", "true");
    fireEvent.mouseEnter(blocked);
    expect(within(dialog).getAllByText(/no validated bucket list/i).length).toBeGreaterThan(0);
    expect(within(dialog).queryByRole("checkbox", { name: "Enphase" })).not.toBeInTheDocument();

    const oem = within(dialog).getByRole("option", { name: /^OEM/ });
    fireEvent.mouseEnter(oem);
    expect(within(dialog).getByRole("heading", { name: "OEM" })).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: "Enphase" })).toBeInTheDocument();
    expect(within(dialog).getByRole("listbox", { name: "Filter categories" }).querySelector("input[type='checkbox']")).toBeNull();
    fireEvent.mouseLeave(oem);
    expect(within(dialog).getByRole("checkbox", { name: "SolarEdge" })).toBeInTheDocument();
    fireEvent.focus(within(dialog).getByRole("option", { name: /Finance Type/ }));
    expect(within(dialog).getByRole("checkbox", { name: "Lease" })).toBeInTheDocument();
    fireEvent.mouseEnter(oem);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "SolarEdge" }));
    expect(latest(calls, "/api/systems")).not.toContain("detail_oem");
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("detail_"))).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      const params = new URLSearchParams(latest(calls, "/api/systems").split("?")[1]);
      expect(params.get("detail_oem")).toBe("SolarEdge");
      expect(params.get("oem")).toBe("Enphase");
      expect(params.get("originator")).toBe("Sunnova");
      expect(params.get("window_days")).toBe("7");
    });
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("detail_") && !path.includes("oem=SolarEdge"))).toBe(true);
    expect(screen.getByText(/Dashboard · oem: Enphase/)).toBeInTheDocument();
    expect(screen.getByText(/Table · oem: SolarEdge/)).toBeInTheDocument();
    expect(screen.getByTestId("probe").textContent).toContain("oem=Enphase");
    expect(screen.getByTestId("probe").textContent).not.toContain("detail_");

    fireEvent.click(screen.getByLabelText("Search telemetry records"));
    const reopened = await screen.findByRole("dialog", { name: "Table filters" });
    fireEvent.mouseEnter(within(reopened).getByRole("option", { name: /^OEM/ }));
    expect(within(reopened).getByRole("checkbox", { name: "SolarEdge" })).toBeChecked();
    expect(within(reopened).getByRole("checkbox", { name: "Enphase" })).not.toBeChecked();

    fireEvent.change(tableSearch, { target: { value: "M-SN" } });
    fireEvent.keyDown(tableSearch, { key: "Enter" });
    const typed = new URLSearchParams(latest(calls, "/api/systems").split("?")[1]);
    expect(typed.get("detail_q")).toBe("M-SN");
    expect(typed.get("detail_q_field")).toBeNull();
    expect(typed.get("detail_oem")).toBe("SolarEdge");
    expect(typed.get("oem")).toBe("Enphase");
    expect(screen.getByRole("dialog", { name: "Table filters" })).toBeInTheDocument();
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("detail_"))).toBe(true);

    fireEvent.keyDown(document, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("dialog", { name: "Table filters" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Search telemetry records")).toHaveFocus();
  });

  it("shows catalog choices when the table filter list did not load and keeps them off the overview", async () => {
    api.useApi.mockImplementation((path: string | null) => {
      calls.push(path || "");
      if (!path) return { data: null, error: null, loading: false };
      if (path.includes("/api/overview")) {
        const originator = new URLSearchParams(path.split("?")[1] || "").get("originator") || "Sunnova";
        return { data: overview(originator), error: null, loading: false };
      }
      if (path.includes("/api/systems")) {
        const { table_filters: _omitted, ...payload } = systemsPayload(path);
        return { data: payload, error: null, loading: false };
      }
      return { data: null, error: null, loading: false };
    });
    render(
      <MemoryRouter initialEntries={["/?originator=Sunnova&oem=Enphase"]}>
        <AppProvider>
          <Probe />
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Fleet Telemetry Details" })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Search telemetry records"));
    const dialog = await screen.findByRole("dialog", { name: "Table filters" });
    expect(within(dialog).getByRole("option", { name: /Mapping Status/ })).not.toHaveAttribute("aria-disabled", "true");
    expect(within(dialog).queryByText("Available financial funds")).not.toBeInTheDocument();
    fireEvent.mouseEnter(within(dialog).getByRole("option", { name: /^OEM/ }));
    expect(within(dialog).getByRole("checkbox", { name: "Enphase" })).toBeInTheDocument();
    fireEvent.mouseEnter(within(dialog).getByRole("option", { name: /Fund/ }));
    expect(within(dialog).getByRole("checkbox", { name: "TEP 8-A" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox", { name: /California|90210/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search telemetry records"), { target: { value: "enphase" } });
    expect(screen.queryByRole("listbox", { name: "Filter matches" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Table filters" })).toBeInTheDocument();
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("detail_"))).toBe(true);
    fireEvent.mouseEnter(within(dialog).getByRole("option", { name: /Portfolio/ }));
    expect(within(dialog).getByRole("checkbox", { name: /Sunnova/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: /GoodLeap/ })).toBeInTheDocument();
    fireEvent.mouseEnter(within(dialog).getByRole("option", { name: /Fleet Type/ }));
    expect(within(dialog).getByRole("checkbox", { name: "Residential" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox", { name: "Commercial" })).not.toBeInTheDocument();
    const blocked = within(dialog).getByRole("option", { name: /Last Measurement/ });
    expect(blocked).toHaveAttribute("aria-disabled", "true");
    fireEvent.mouseEnter(blocked);
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("option", { name: /Portfolio/ }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /SunPower/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => {
      expect(latest(calls, "/api/systems")).toContain("detail_originator=SunPower");
    });
    expect(calls.filter((path) => path.includes("/api/overview")).every((path) => !path.includes("detail_"))).toBe(true);
    expect(screen.getByTestId("probe").textContent).toContain("originator=Sunnova");
    expect(screen.getByTestId("probe").textContent).not.toContain("detail_");
    expect(screen.getByTestId("probe").textContent).not.toContain("SunPower");
  });

  it("keeps a mock search hit and does not present a synthetic id as a live monitor", async () => {
    const mockView = render(
      <MemoryRouter initialEntries={["/?originator=Sunnova"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("button", { name: "Open record SYS-SN-001" })).toBeInTheDocument();
    mockView.unmount();

    api.useApi.mockImplementation((path: string | null) => {
      calls.push(path || "");
      if (!path) return { data: null, error: null, loading: false };
      if (path.includes("/api/overview")) {
        return { data: { ...overview("Sunnova"), data_mode: "live" }, error: null, loading: false };
      }
      if (path.includes("/api/systems")) {
        return {
          data: {
            ...systemsPayload(path),
            data_mode: "live",
            total: 1,
            rows: [{ ...row, data_mode: "live", system_id: "a0P-live-1", financial_account_id: "0019000000abc", site_id: null, site_key: null }],
          },
          error: null,
          loading: false,
        };
      }
      return { data: null, error: null, loading: false };
    });
    const live = render(
      <MemoryRouter initialEntries={["/?originator=Sunnova"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("button", { name: "Open record a0P-live-1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open record SYS-SN-001" })).not.toBeInTheDocument();
    live.unmount();

    api.useApi.mockImplementation((path: string | null) => {
      if (!path) return { data: null, error: null, loading: false };
      if (path.includes("/api/overview")) {
        return { data: { ...overview("Sunnova"), data_mode: "live" }, error: null, loading: false };
      }
      if (path.includes("/api/systems")) {
        return {
          data: { ...systemsPayload(path), data_mode: "live", total: 1, rows: [{ ...row, data_mode: "live" }] },
          error: null,
          loading: false,
        };
      }
      return { data: null, error: null, loading: false };
    });
    render(
      <MemoryRouter initialEntries={["/?originator=Sunnova"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect((await screen.findAllByText("Live detail data not yet available.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Open record SYS-SN-001" })).not.toBeInTheDocument();
  });
});

describe("Fleet Telemetry Details states", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  });

  it("shows loading, empty, and error without calling the dashboard", async () => {
    api.useApi.mockImplementation((path: string | null) => {
      if (path?.includes("/api/overview")) {
        const originator = new URLSearchParams(path.split("?")[1] || "").get("originator") || "Sunnova";
        return { data: overview(originator), error: null, loading: false };
      }
      if (path?.includes("/api/systems")) return { data: null, error: null, loading: true };
      return { data: null, error: null, loading: false };
    });
    const view = render(
      <MemoryRouter initialEntries={["/?originator=Sunnova"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Fleet Telemetry Details" })).toBeInTheDocument();
    expect(screen.getAllByText("Loading…").length).toBeGreaterThan(0);

    api.useApi.mockImplementation((path: string | null) => {
      if (path?.includes("/api/overview")) {
        const originator = new URLSearchParams(path.split("?")[1] || "").get("originator") || "Sunnova";
        return { data: overview(originator), error: null, loading: false };
      }
      if (path?.includes("/api/systems")) {
        return {
          data: { ...systemsPayload(path), rows: [], total: 0, unfiltered_total: 200, detail_message: "No records match these filters." },
          error: null,
          loading: false,
        };
      }
      return { data: null, error: null, loading: false };
    });
    view.rerender(
      <MemoryRouter initialEntries={["/?originator=Sunnova"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("No records match these filters.")).toBeInTheDocument();

    api.useApi.mockImplementation((path: string | null) => {
      if (path?.includes("/api/overview")) {
        const originator = new URLSearchParams(path.split("?")[1] || "").get("originator") || "Sunnova";
        return { data: overview(originator), error: null, loading: false };
      }
      if (path?.includes("/api/systems")) return { data: null, error: "The detail read failed.", loading: false };
      return { data: null, error: null, loading: false };
    });
    view.rerender(
      <MemoryRouter initialEntries={["/?originator=Sunnova"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("The detail read failed.");
    expect(screen.getByRole("heading", { name: /Sunnova book/ })).toBeInTheDocument();
  });
});
