import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AppShell } from "@/components/AppShell";
import { AppProvider } from "@/context";
import { KpiPerformancePage } from "@/pages/KpiPerformancePage";
import { OverviewPage } from "@/pages/OverviewPage";
import { PipelinePage } from "@/pages/PipelinePage";
import { RecoveryPage } from "@/pages/RecoveryPage";
import { SourcesPage } from "@/pages/SourcesPage";
import { SystemsPage } from "@/pages/SystemsPage";
import type { OverviewBlock, OverviewResponse } from "@/lib/types";

const BOOKS = ["Sunnova", "SunPower", "GoodLeap", "PosiGen"];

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
  DashboardCharts: ({ block }: { block?: { queried?: boolean; exception_note?: string } }) => (
    <div>{block?.queried === false ? block.exception_note || "Not Available" : "Portfolio charts"}</div>
  ),
  CoverageAndTables: ({ block }: { block?: { queried?: boolean } }) => (
    <div>{block?.queried === false ? "Not Available" : "Portfolio coverage"}</div>
  ),
}));

function overview(originator: string): OverviewResponse {
  const base = originator === "Sunnova" ? 100 : originator === "SunPower" ? 20 : originator === "GoodLeap" ? 7 : 4;
  const block = {
    queried: true,
    provisional: originator !== "Sunnova",
    kpis: {
      population: "residential",
      label: `${originator} book`,
      unit: originator === "PosiGen" ? "pids" : originator === "Sunnova" ? "dataloggers" : "sites",
      expected: base,
      input_present: originator === "SunPower" ? 0 : 10,
      input_unknown: originator === "SunPower" ? 20 : 0,
      input_absent: 0,
      input_not_applicable: 0,
      snowflake_present: 0,
      snowflake_unknown: originator === "Sunnova" ? 0 : 1,
      snowflake_absent: 0,
      snowflake_not_applicable: 0,
      reporting: originator === "Sunnova" ? 40 : 0,
      reporting_rate: originator === "Sunnova" ? 0.4 : originator === "SunPower" ? 0.25 : null,
      pipeline_gaps: originator === "Sunnova" ? 5 : null,
      unmapped: null,
      input_of_expected: originator === "SunPower" ? null : 0.5,
      snowflake_of_expected: originator === "Sunnova" ? 0.4 : null,
      downstream_status: originator === "Sunnova" || originator === "SunPower" ? "available" : "unavailable",
      pipeline_gap_status: originator === "Sunnova" ? "available" : "unavailable",
    },
    stages: [],
    status_distribution: [],
    groups: [],
    group_kind: "oem",
    group_title: "Upstream communication rate by OEM",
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
  const commercial = {
    ...block,
    queried: false,
    exception_note: "Not Available. Commercial sites were not queried.",
    kpis: { ...block.kpis, population: "commercial", label: "Commercial sites", unit: "sites", expected: 0 },
  } as OverviewBlock;
  return {
    data_mode: "live",
    snapshot_at: "2026-12-02T18:05:00Z",
    snapshot_label: originator,
    note: "",
    active_population: "residential",
    reporting_period: { start: "2026-11-22", end: "2026-11-28", downstream_supported: originator === "Sunnova", label: "2026-11-22 to 2026-11-28" },
    banner: { residential_expected: block.kpis.expected, commercial_expected: null, commercial_queried: false, commercial_unit: "sites" },
    active: block,
    residential: block,
    commercial,
    recovery: {
      provisional: true,
      data_mode: "live",
      rule: "Not queried.",
      disclaimer: "Recovery classes were not read from Snowflake.",
      residential: {
        population: "residential",
        label: originator,
        expected: null,
        opportunities: null,
        counts: { backend: null, remote: null, truck_roll: null, needs_investigation: null },
        verified_restores: null,
        provisional: true,
        data_mode: "live",
      },
      commercial: {
        population: "commercial",
        label: "Commercial",
        expected: null,
        opportunities: null,
        counts: { backend: null, remote: null, truck_roll: null, needs_investigation: null },
        verified_restores: null,
        provisional: true,
        data_mode: "live",
      },
    },
    options: { originators: BOOKS, oems: ["Enphase"], financial_accounts: [], finance_types: ["Lease"], funds: [], statuses: [], windows: [] },
  };
}

function kpiPayload(originator: string) {
  const metric = { label: "Rate", provisional: true, mock: false, value: null, numerator: 0, denominator: 0, detail: "Not Available" };
  const block = {
    queried: true,
    label: originator || "Commercial sites",
    unit: "sites",
    configured_dataloggers: originator === "SunPower" ? 20 : 4,
    distinct_financial_accounts: 0,
    definition: originator ? `${originator} stays separate.` : "Not Available. Commercial sites were not queried.",
    metrics: { upstream_communication_rate: metric, downstream_reporting_rate: metric },
    trends: { upstream_communication_rate: [], downstream_reporting_rate: [] },
    dimensions: { oem: [], finance_type: [], financial_account: [] },
    dataloggers: [],
  };
  return {
    data_mode: "live" as const,
    provisional: true,
    disclaimer: "",
    rule: "",
    residential: block,
    commercial: { ...block, queried: false, label: "Commercial sites", definition: "Not Available. Commercial sites were not queried." },
    options: overview("Sunnova").options,
    meta: { snapshot_at: "2026-12-02T18:05:00Z" },
  };
}

function pipelinePayload(originator: string) {
  const trap = {
    label: originator,
    queried: false,
    stage_walk_gaps: null,
    expected_minus_snowflake_present: null,
    warning: "Not Available",
  };
  return {
    total: 0,
    page: 1,
    page_size: 8,
    rows: [],
    options: overview("Sunnova").options,
    meta: { snapshot_at: "2026-12-02T18:05:00Z" },
    trap: { residential: trap, commercial: { ...trap, label: "Commercial" } },
  };
}

function recoveryPayload() {
  const block = {
    population: "residential",
    label: "Recovery",
    expected: null,
    opportunities: null,
    counts: { backend: null, remote: null, truck_roll: null, needs_investigation: null },
    verified_restores: null,
    provisional: true,
    data_mode: "live" as const,
    cases: [],
  };
  return {
    data_mode: "live" as const,
    queried: false,
    evaluated: false,
    provisional: true,
    rule: "Not queried.",
    disclaimer: "Recovery classes were not read from Snowflake.",
    residential: block,
    commercial: { ...block, population: "commercial", label: "Commercial" },
    books: [],
    options: overview("Sunnova").options,
    meta: { snapshot_at: "2026-12-02T18:05:00Z" },
  };
}

function respond(path: string | null) {
  if (!path) return { data: null, error: null, loading: false };
  const params = new URLSearchParams(path.split("?")[1] || "");
  const originator = params.get("originator") || "";
  if (path.includes("/api/overview")) {
    if (params.get("population") === "commercial") {
      if (originator) return { data: null, error: "commercial request included an originator", loading: false };
      const base = overview("Sunnova");
      return { data: { ...base, active_population: "commercial" }, error: null, loading: false };
    }
    if (!BOOKS.includes(originator)) return { data: null, error: "missing originator", loading: false };
    return { data: overview(originator), error: null, loading: false };
  }
  if (path.includes("/api/kpi-performance")) {
    if (params.get("population") === "commercial") {
      return { data: kpiPayload(""), error: originator ? "commercial request included an originator" : null, loading: false };
    }
    if (!BOOKS.includes(originator)) return { data: null, error: "missing originator", loading: false };
    return { data: kpiPayload(originator), error: null, loading: false };
  }
  if (path.includes("/api/pipeline")) {
    if (!BOOKS.includes(originator)) return { data: null, error: "missing originator", loading: false };
    return { data: pipelinePayload(originator), error: null, loading: false };
  }
  if (path.includes("/api/recovery")) {
    if (params.get("population") === "commercial") {
      return { data: recoveryPayload(), error: originator ? "commercial request included an originator" : null, loading: false };
    }
    if (!BOOKS.includes(originator)) return { data: null, error: "missing originator", loading: false };
    return { data: recoveryPayload(), error: null, loading: false };
  }
  if (path.includes("/api/systems")) {
    if (params.get("population") === "commercial") {
      return { data: { total: 0, page: 1, page_size: 25, rows: [] }, error: originator ? "commercial request included an originator" : null, loading: false };
    }
    if (!BOOKS.includes(originator)) return { data: null, error: "missing originator", loading: false };
    return { data: { total: 0, page: 1, page_size: 25, rows: [] }, error: null, loading: false };
  }
  if (path.includes("/api/sources")) {
    return {
      data: {
        data_mode: "live",
        sources: BOOKS.map((book) => ({ originator: book, population: "residential", grain: "records", identity: book, stages: [] })),
        checklist: [],
        open_questions: [],
        sql: [],
      },
      error: null,
      loading: false,
    };
  }
  return { data: { total: 0, page: 1, page_size: 25, rows: [] }, error: null, loading: false };
}

function UrlProbe() {
  const { search } = useLocation();
  return <output aria-label="page-url">{search}</output>;
}

function Harness({ entry }: { entry: string }) {
  return (
    <MemoryRouter initialEntries={[entry]}>
      <AppProvider>
        <AppShell>
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/residential" element={<SystemsPage mode="residential" />} />
            <Route path="/commercial" element={<SystemsPage mode="commercial" />} />
            <Route path="/gaps" element={<PipelinePage />} />
            <Route path="/recovery" element={<RecoveryPage />} />
            <Route path="/kpi-performance" element={<KpiPerformancePage />} />
            <Route path="/explorer" element={<SystemsPage mode="explorer" />} />
            <Route path="/sources" element={<SourcesPage />} />
          </Routes>
        </AppShell>
        <UrlProbe />
      </AppProvider>
    </MemoryRouter>
  );
}

function side(name: string) {
  const link = screen.getAllByRole("link", { name }).find((item) => item.closest("nav"));
  if (!link) throw new Error(`missing sidebar link ${name}`);
  return link;
}

function card(name: string) {
  return screen.getAllByRole("button", { name: new RegExp(name) }).find((button) => button.hasAttribute("aria-pressed"));
}

function searchParams() {
  return new URLSearchParams(screen.getByLabelText("page-url").textContent || "");
}

function requested(prefix: string) {
  return api.useApi.mock.calls
    .map(([path]) => (path == null ? "" : String(path)))
    .filter((path) => path.includes(prefix));
}

describe("portfolio selection", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
    api.useApi.mockImplementation(respond);
    api.downloadCsv.mockReset();
  });

  it("keeps All Portfolios as the default and restores a residential book after Commercial", () => {
    render(<Harness entry="/" />);

    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "true");
    for (const name of BOOKS) expect(card(name)).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("link", { name: /Commercial sites/ })).toBeInTheDocument();
    expect(screen.getByTestId("fleet-comparative")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reporting Performance" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Areas Requiring Attention" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recovery Opportunities" })).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();
    expect(screen.queryByTestId("portfolio-selector")).not.toBeInTheDocument();
    expect(searchParams().getAll("originator")).toEqual([]);
    expect(requested("/api/overview").every((path) => path.includes("population=residential") && BOOKS.some((book) => path.includes(`originator=${book}`)))).toBe(true);
    expect(requested("/api/overview").some((path) => path.includes("population=commercial"))).toBe(false);

    fireEvent.click(side("Residential"));
    expect(screen.queryByRole("link", { name: /Commercial sites/ })).not.toBeInTheDocument();
    expect(screen.getByTestId("fleet-comparative")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reporting Performance" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Areas Requiring Attention" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recovery Opportunities" })).toBeInTheDocument();
    expect(screen.queryByTestId("portfolio-selector")).not.toBeInTheDocument();
    expect(searchParams().get("fleet_type")).toBe("residential");
    expect(searchParams().getAll("originator")).toEqual([]);

    fireEvent.click(card("Sunnova")!);
    expect(card("Sunnova")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("fleet-comparative")).not.toBeInTheDocument();
    expect(screen.getByTestId("kpi-row")).toBeInTheDocument();
    fireEvent.click(card("Sunnova")!);
    expect(card("Sunnova")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("fleet-comparative")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();

    fireEvent.click(card("SunPower")!);
    const beforeCommercial = api.useApi.mock.calls.length;
    fireEvent.click(within(screen.getByRole("group", { name: "Dashboard" })).getByRole("link", { name: "Commercial" }));
    expect(screen.queryByTestId("portfolio-selector")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sunnova|SunPower|GoodLeap|PosiGen/ })).not.toBeInTheDocument();
    expect(screen.getByTestId("commercial-dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("commercial-dashboard")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("commercial-dashboard")).toHaveTextContent("Commercial sites were not queried");
    expect(searchParams().get("originator")).toBe("SunPower");
    expect(searchParams().get("fleet_type")).toBe("commercial");
    const commercialCalls = api.useApi.mock.calls.slice(beforeCommercial).map(([path]) => String(path || "")).filter(Boolean);
    expect(commercialCalls.some((path) => path.includes("population=residential"))).toBe(false);
    expect(commercialCalls.filter((path) => path.includes("/api/overview")).every((path) => path.includes("population=commercial") && !path.includes("originator="))).toBe(true);

    fireEvent.click(within(screen.getByRole("group", { name: "Dashboard" })).getByRole("link", { name: "Residential" }));
    expect(card("SunPower")).toHaveAttribute("aria-pressed", "true");
    expect(card("Sunnova")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("link", { name: /Commercial sites/ })).not.toBeInTheDocument();
    expect(screen.getByTestId("kpi-row")).toBeInTheDocument();
    expect(searchParams().get("originator")).toBe("SunPower");
  });

  it("shares one portfolio across the sidebar, the dropdown, and requests", () => {
    render(<Harness entry="/?oem=Enphase&window=30" />);
    fireEvent.click(card("Sunnova")!);
    expect(searchParams().get("oem")).toBe("Enphase");
    expect(searchParams().get("window")).toBe("30");

    fireEvent.click(side("KPI Performance"));
    expect(screen.getByTestId("portfolio-selector")).toHaveTextContent("Sunnova");
    expect(screen.getByTestId("active-portfolio")).toHaveTextContent("Sunnova");
    expect(screen.getByRole("button", { name: /Reporting Period/ })).toHaveTextContent("Last 30 days");
    expect(searchParams().get("originator")).toBe("Sunnova");
    expect(searchParams().get("oem")).toBe("Enphase");
    expect(searchParams().get("window")).toBe("30");
    expect(screen.queryByRole("heading", { name: "Portfolio Cards" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("portfolio-selector"));
    const allOption = screen.getByRole("option", { name: "All Portfolios" });
    expect(allOption.querySelector("img")).toBeNull();
    expect(screen.getByRole("option", { name: "Sunnova" }).querySelector("img")).toHaveAttribute("src", "/logos/portfolios/sunnova.svg");
    expect(screen.getByRole("option", { name: "SunPower" }).querySelector("img")).toHaveAttribute("src", "/logos/portfolios/sunpower.svg");
    expect(screen.getByRole("option", { name: "GoodLeap" }).querySelector("img")).toHaveAttribute("src", "/logos/portfolios/goodleap.svg");
    expect(screen.getByRole("option", { name: "PosiGen" }).querySelector("img")).toHaveAttribute("src", "/logos/portfolios/posigen.png");
    fireEvent.click(screen.getByRole("option", { name: "SunPower" }));

    expect(screen.getByTestId("portfolio-selector")).toHaveTextContent("SunPower");
    expect(screen.getByTestId("portfolio-note")).toHaveTextContent("OEM does not apply to SunPower sites");
    expect(searchParams().get("originator")).toBe("SunPower");
    expect(searchParams().get("oem")).toBeNull();
    expect(searchParams().get("window")).toBe("30");
    expect(screen.getByRole("button", { name: /Reporting Period/ })).toHaveTextContent("Last 30 days");
    const kpiCalls = requested("/api/kpi-performance");
    expect(kpiCalls.some((path) => path.includes("originator=SunPower"))).toBe(true);
    expect(kpiCalls.every((path) => path.includes("originator="))).toBe(true);

    api.downloadCsv.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(api.downloadCsv.mock.calls.length).toBeGreaterThan(0);
    expect(api.downloadCsv.mock.calls.every((call) => String(call[0]).includes("originator=SunPower"))).toBe(true);

    fireEvent.click(side("Residential"));
    expect(card("SunPower")).toHaveAttribute("aria-pressed", "true");
    expect(card("Sunnova")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("portfolio-selector")).not.toBeInTheDocument();
    expect(searchParams().get("window")).toBe("30");

    for (const label of ["Pipeline Gaps", "Recovery Opportunities", "System Explorer", "Data Sources"]) {
      fireEvent.click(side(label));
      expect(screen.getByTestId("portfolio-selector")).toHaveTextContent("SunPower");
      expect(screen.getByTestId("active-portfolio")).toHaveTextContent("SunPower");
      expect(screen.getByRole("button", { name: /Reporting Period/ })).toHaveTextContent("Last 30 days");
      expect(screen.queryByRole("heading", { name: "Portfolio Cards" })).not.toBeInTheDocument();
    }
    const tableCalls = requested("/api/systems").concat(requested("/api/pipeline"));
    expect(tableCalls.some((path) => path.includes("originator=SunPower"))).toBe(true);
    expect(tableCalls.filter((path) => !path.includes("population=commercial")).every((path) => path.includes("originator="))).toBe(true);
  });

  it("opens All Portfolios without a Sunnova request and honors a direct SunPower URL", () => {
    const view = render(<Harness entry="/kpi-performance" />);
    expect(screen.getByTestId("portfolio-selector")).toHaveTextContent("All Portfolios");
    expect(screen.getByTestId("active-portfolio")).toHaveTextContent("All Portfolios");
    expect(screen.getByTestId("per-book-kpi")).toBeInTheDocument();
    const allKpi = requested("/api/kpi-performance");
    const bare = allKpi.filter((path) => !BOOKS.some((book) => path.includes(`originator=${book}`)));
    expect(bare).toEqual([]);
    for (const book of BOOKS) expect(allKpi.some((path) => path.includes(`originator=${book}`))).toBe(true);
    expect(api.useApi.mock.calls.some((call) => String(call[0] || "") === "/api/kpi-performance")).toBe(false);

    view.unmount();
    api.useApi.mockClear();
    render(<Harness entry="/kpi-performance?originator=SunPower&window=14" />);
    expect(screen.getByTestId("portfolio-selector")).toHaveTextContent("SunPower");
    expect(screen.getByTestId("active-portfolio")).toHaveTextContent("SunPower");
    expect(screen.getByRole("button", { name: /Reporting Period/ })).toHaveTextContent("Last 14 days");
    const direct = requested("/api/kpi-performance");
    expect(direct.some((path) => path.includes("originator=SunPower"))).toBe(true);
    expect(direct.every((path) => path.includes("originator=SunPower"))).toBe(true);
    expect(searchParams().get("originator")).toBe("SunPower");
    expect(searchParams().get("window")).toBe("14");
  });

  it("keeps a portfolio chosen on Pipeline Gaps when the sidebar opens Overview", () => {
    render(<Harness entry="/gaps?originator=PosiGen&window=14" />);
    expect(screen.getByTestId("portfolio-selector")).toHaveTextContent("PosiGen");
    expect(screen.queryByTestId("per-book-pipeline")).not.toBeInTheDocument();
    fireEvent.click(side("Overview"));
    expect(card("PosiGen")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("fleet-comparative")).not.toBeInTheDocument();
    expect(screen.getByTestId("kpi-row")).toBeInTheDocument();
    expect(searchParams().get("originator")).toBe("PosiGen");
    expect(searchParams().get("window")).toBe("14");
    expect(screen.getByRole("button", { name: /Reporting Period/ })).toHaveTextContent("Last 14 days");
  });
});
