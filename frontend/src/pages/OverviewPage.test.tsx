import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AppProvider } from "@/context";
import { OverviewPage } from "@/pages/OverviewPage";
import type { OverviewBlock, OverviewResponse } from "@/lib/types";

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

function overview(originator: string, request = ""): OverviewResponse {
  const params = new URLSearchParams(request.split("?")[1] || "");
  const windowDays = params.get("window_days");
  const base = originator === "Sunnova" ? 100 : originator === "SunPower" ? 20 : originator === "GoodLeap" ? 7 : 4;
  const expected = originator === "Sunnova" && windowDays === "14" ? 111 : base;
  const oemExpected = originator === "Sunnova" ? 40 : originator === "SunPower" ? 9 : originator === "GoodLeap" ? 3 : 2;
  const block = {
    queried: true,
    provisional: originator !== "Sunnova",
    kpis: {
      population: "residential",
      label: `${originator} book`,
      unit: originator === "PosiGen" ? "pids" : originator === "Sunnova" ? "dataloggers" : "sites",
      expected,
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
    oems: [{
      key: "Enphase",
      expected: oemExpected,
      reporting: 1,
      input_present: Math.max(1, Math.round(oemExpected * 0.3)),
      input_unknown: 0,
      snowflake_present: 0,
      snowflake_unknown: oemExpected,
      pipeline_gaps: 0,
      unmapped: 1,
      coverage: 0.3,
    }],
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
    data_mode: "live",
    snapshot_at: "2026-12-02T18:05:00Z",
    snapshot_label: originator,
    note: "",
    active_population: "residential",
    reporting_period: { start: "2026-11-22", end: "2026-11-28", downstream_supported: originator === "Sunnova", label: "2026-11-22 to 2026-11-28" },
    banner: { residential_expected: block.kpis.expected, commercial_expected: null, commercial_queried: false },
    active: block,
    residential: block,
    commercial: { ...block, queried: false },
    recovery: {
      provisional: true,
      data_mode: "live",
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
    options: { originators: ["Sunnova", "SunPower", "GoodLeap", "PosiGen"], oems: [], financial_accounts: [], finance_types: [], funds: [], statuses: [], windows: [] },
  };
}

function PageUrl() {
  const { search } = useLocation();
  return <output aria-label="page-url">{search}</output>;
}

function portfolioCard(name: string) {
  return screen.getAllByRole("button", { name: new RegExp(name) }).find((button) => button.hasAttribute("aria-pressed"));
}

describe("fleet overview default", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
    api.useApi.mockImplementation((path: string | null) => {
      if (!path || !path.includes("/api/overview")) {
        return { data: path ? { total: 0, page: 1, page_size: 25, rows: [] } : null, error: null, loading: false };
      }
      const originator = new URLSearchParams(path.split("?")[1] || "").get("originator");
      if (!originator) return { data: null, error: "missing originator", loading: false };
      return { data: overview(originator, path), error: null, loading: false };
    });
  });

  it("opens on the comparative view, selects a portfolio, and returns", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "true");
    for (const name of ["Sunnova", "SunPower", "GoodLeap", "PosiGen"]) {
      expect(screen.getByRole("button", { name: new RegExp(name) })).toHaveAttribute("aria-pressed", "false");
    }
    expect(screen.getByTestId("fleet-comparative")).toBeInTheDocument();
    expect(screen.queryByTestId("operational-dashboard")).not.toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
      "Portfolio Cards",
      "Reporting Performance",
      "Areas Requiring Attention",
      "Recovery Opportunities",
    ]);
    for (const title of ["Configured Population", "Telemetry Pipeline Coverage", "Reporting Status Distribution", "Reporting by OEM", "Exceptions", "Fleet Telemetry Details", "Expected Population"]) {
      expect(screen.queryByRole("heading", { name: title })).not.toBeInTheDocument();
    }
    expect(screen.getByTestId("SunPower-upstream")).toHaveTextContent("N/A");
    expect(screen.getByTestId("SunPower-upstream")).toHaveAttribute("data-bar", "unavailable");
    expect(screen.getByTestId("SunPower-upstream")).not.toHaveTextContent("0.0%");
    expect(screen.getByTestId("SunPower-upstream-track")).toHaveAttribute("data-track", "empty");
    expect(screen.getByTestId("Sunnova-upstream")).toHaveTextContent("50.0%");
    expect(screen.getByTestId("Sunnova-downstream")).toHaveTextContent("40.0%");
    expect(screen.getByTestId("GoodLeap-downstream")).toHaveTextContent("N/A");
    expect(screen.getByTestId("GoodLeap-downstream")).toHaveAttribute("data-bar", "unavailable");
    expect(screen.getByTestId("GoodLeap-downstream")).not.toHaveTextContent("0%");
    expect(screen.getByTestId("GoodLeap-downstream")).not.toHaveTextContent("0.0%");
    expect(screen.getByTestId("Sunnova-pipeline-attention")).toHaveTextContent("5");
    expect(screen.getByTestId("SunPower-missing-upstream-attention")).toHaveTextContent("N/A");
    expect(screen.getByTestId("recovery-backend")).toHaveTextContent("Not Available");
    for (const fabricated of ["2,317", "4,962", "1,204", "6,987", "6,954", "35,218"]) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
    expect(within(portfolioCard("Sunnova")!).getByText("100")).toBeInTheDocument();
    expect(within(portfolioCard("Sunnova")!).getByText("50.0%")).toBeInTheDocument();
    expect(within(portfolioCard("Sunnova")!).getByText("40.0%")).toBeInTheDocument();
    expect(within(portfolioCard("Sunnova")!).getByText("Integration")).toBeInTheDocument();
    expect(within(portfolioCard("Sunnova")!).getByText("Live")).toBeInTheDocument();
    expect(within(portfolioCard("SunPower")!).getByText("20")).toBeInTheDocument();
    expect(within(portfolioCard("SunPower")!).getByText("Not Available")).toBeInTheDocument();
    expect(within(portfolioCard("SunPower")!).getByText("25.0%")).toBeInTheDocument();
    expect(within(portfolioCard("SunPower")!).getByText("Provisional")).toBeInTheDocument();
    expect(screen.queryByText("Select a portfolio to open its records. Each population stays separate.")).not.toBeInTheDocument();
    expect(screen.queryByText("131")).not.toBeInTheDocument();
    const overviewCalls = api.useApi.mock.calls.map(([path]) => path).filter((path) => String(path || "").includes("/api/overview"));
    expect(overviewCalls.length).toBeGreaterThan(0);
    expect(overviewCalls.every((path) => String(path).includes("originator="))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /SunPower/ }));
    const sunpower = screen.getAllByRole("button", { name: /SunPower/ }).find((button) => button.getAttribute("aria-pressed") === "true");
    expect(sunpower).toBeTruthy();
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All Portfolios" }).className).not.toContain("bg-emerald-50/80");
    expect(sunpower?.className).toContain("bg-emerald-50/80");
    expect(screen.queryByTestId("operational-dashboard")).not.toBeInTheDocument();
    expect(screen.queryByTestId("fleet-comparative")).not.toBeInTheDocument();
    expect(screen.getByTestId("kpi-row")).toBeInTheDocument();
    expect(within(screen.getByTestId("kpi-row")).getAllByRole("article").map((card) => card.getAttribute("data-testid"))).toEqual([
      "kpi-expected",
      "kpi-upstream",
      "kpi-downstream",
      "kpi-pipeline",
      "kpi-unmapped",
      "kpi-missing",
    ]);
    expect(screen.getByTestId("kpi-row").className).toContain("grid-cols-1");
    expect(screen.getByTestId("kpi-row").className).toContain("sm:grid-cols-2");
    expect(screen.getByTestId("kpi-row").className).toContain("md:grid-cols-3");
    expect(screen.getByTestId("kpi-row").className).toContain("xl:grid-cols-6");
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("Sites");
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("20");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("kpi-downstream")).toHaveTextContent("25.0%");
    expect(screen.getByRole("heading", { name: /SunPower book/ })).toBeInTheDocument();
    expect(screen.getByText("Portfolio charts")).toBeInTheDocument();
    expect(screen.getByText("Portfolio coverage")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Fleet Telemetry Details" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All Portfolios" }));
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /SunPower/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("operational-dashboard")).not.toBeInTheDocument();
    expect(screen.getByTestId("fleet-comparative")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Fleet Telemetry Details" })).not.toBeInTheDocument();
    expect(screen.getByTestId("Sunnova-upstream")).toBeInTheDocument();
  });

  it("selects one portfolio at a time and keeps unrelated filters", () => {
    render(
      <MemoryRouter initialEntries={["/?oem=Enphase&finance_type=Lease&window=30"]}>
        <AppProvider>
          <OverviewPage />
          <PageUrl />
        </AppProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All Portfolios" }).querySelector("[data-testid='selection-indicator']")).toBeTruthy();
    for (const name of ["Sunnova", "SunPower", "GoodLeap", "PosiGen"]) {
      expect(portfolioCard(name)).toHaveAttribute("aria-pressed", "false");
    }
    expect(screen.queryByTestId("operational-dashboard")).not.toBeInTheDocument();
    expect(screen.getByTestId("fleet-comparative")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();
    expect(screen.getByTestId("Sunnova-upstream")).toBeInTheDocument();
    api.downloadCsv.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    const allExports = api.downloadCsv.mock.calls.map((call) => String(call[0]));
    expect(allExports).toHaveLength(4);
    for (const name of ["Sunnova", "SunPower", "GoodLeap", "PosiGen"]) {
      expect(allExports.some((query) => query.includes(`originator=${name}`))).toBe(true);
    }
    expect(allExports.every((query) => query.includes("originator=") && !query.includes("page="))).toBe(true);
    expect(screen.getByRole("link", { name: /Commercial sites/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /OEM: Enphase/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Finance type: Lease/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reporting Period/ })).toHaveTextContent("Last 30 days");

    fireEvent.click(portfolioCard("Sunnova")!);
    expect(portfolioCard("Sunnova")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Enphase Overview" })).toBeInTheDocument();
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("40");
    expect(screen.getByRole("button", { name: /OEM: Enphase/ })).toBeInTheDocument();
    let params = new URLSearchParams(screen.getByLabelText("page-url").textContent || "");
    expect(params.getAll("originator")).toEqual(["Sunnova"]);
    expect(params.get("oem")).toBe("Enphase");
    expect(params.get("finance_type")).toBe("Lease");
    expect(params.get("window")).toBe("30");

    fireEvent.click(portfolioCard("SunPower")!);
    expect(portfolioCard("SunPower")).toHaveAttribute("aria-pressed", "true");
    expect(portfolioCard("Sunnova")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("fleet-comparative")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Fleet Telemetry Details" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /SunPower book/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Enphase Overview" })).not.toBeInTheDocument();
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("20");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("kpi-downstream")).toHaveTextContent("25.0%");
    expect(screen.getByRole("button", { name: /Portfolio: SunPower/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /OEM: Enphase/ })).not.toBeInTheDocument();
    expect(screen.getByTestId("portfolio-note")).toHaveTextContent("OEM does not apply to SunPower sites");
    params = new URLSearchParams(screen.getByLabelText("page-url").textContent || "");
    expect(params.getAll("originator")).toEqual(["SunPower"]);
    expect(params.get("oem")).toBeNull();
    expect(params.get("finance_type")).toBe("Lease");
    expect(params.get("window")).toBe("30");
    api.downloadCsv.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(api.downloadCsv.mock.calls).toHaveLength(1);
    expect(String(api.downloadCsv.mock.calls[0]?.[0])).toContain("originator=SunPower");
    expect(String(api.downloadCsv.mock.calls[0]?.[0])).not.toContain("oem=");
    expect(String(api.downloadCsv.mock.calls[0]?.[0])).toContain("window_days=30");
    expect(String(api.downloadCsv.mock.calls[0]?.[0])).not.toContain("page=");

    fireEvent.click(portfolioCard("SunPower")!);
    expect(portfolioCard("SunPower")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("fleet-comparative")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Portfolio: SunPower/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId("portfolio-note")).not.toBeInTheDocument();
    params = new URLSearchParams(screen.getByLabelText("page-url").textContent || "");
    expect(params.getAll("originator")).toEqual([]);
    expect(params.get("oem")).toBeNull();
    expect(params.get("finance_type")).toBe("Lease");
    expect(params.get("window")).toBe("30");

    fireEvent.click(portfolioCard("SunPower")!);
    fireEvent.click(portfolioCard("GoodLeap")!);
    expect(portfolioCard("SunPower")).toHaveAttribute("aria-pressed", "false");
    expect(portfolioCard("GoodLeap")).toHaveAttribute("aria-pressed", "true");
    expect(portfolioCard("Sunnova")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("operational-dashboard")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Enphase Overview" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /SunPower book/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /GoodLeap book/ })).toBeInTheDocument();
    expect(screen.queryByText("27")).not.toBeInTheDocument();
    expect(screen.queryByText("131")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Portfolio: SunPower/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Portfolio: GoodLeap/ })).toBeInTheDocument();
    params = new URLSearchParams(screen.getByLabelText("page-url").textContent || "");
    expect(params.getAll("originator")).toEqual(["GoodLeap"]);
    expect(params.get("oem")).toBeNull();
    expect(params.get("finance_type")).toBe("Lease");
    expect(params.get("window")).toBe("30");
    const overviewCalls = api.useApi.mock.calls.map(([path]) => path).filter((path) => String(path || "").includes("/api/overview"));
    expect(overviewCalls.every((path) => {
      const origin = new URLSearchParams(String(path).split("?")[1] || "").get("originator");
      return origin === "Sunnova" || origin === "SunPower" || origin === "GoodLeap" || origin === "PosiGen";
    })).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "All Portfolios" }));
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "true");
    expect(portfolioCard("SunPower")).toHaveAttribute("aria-pressed", "false");
    expect(portfolioCard("GoodLeap")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("Sunnova-upstream")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Portfolio: SunPower/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Finance type: Lease/ })).toBeInTheDocument();
    params = new URLSearchParams(screen.getByLabelText("page-url").textContent || "");
    expect(params.getAll("originator")).toEqual([]);
    expect(params.get("window")).toBe("30");
  });

  it("uses the reporting window on the KPI request and leaves table search off that request", () => {
    render(
      <MemoryRouter initialEntries={["/?window=14"]}>
        <AppProvider>
          <OverviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    fireEvent.click(portfolioCard("Sunnova")!);
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("111");
    expect(screen.getByTestId("kpi-expected")).not.toHaveTextContent("100");
    const before = api.useApi.mock.calls.map(([path]) => String(path || ""));
    const overview = before.filter((path) => path.includes("/api/overview"));
    expect(overview.some((path) => path.includes("originator=Sunnova") && path.includes("window_days=14"))).toBe(true);
    expect(overview.every((path) => !path.includes("detail_") && !path.includes("page_size"))).toBe(true);
    fireEvent.change(screen.getByLabelText("Search telemetry records"), { target: { value: "M-SN-001" } });
    const after = api.useApi.mock.calls.map(([path]) => String(path || "")).filter((path) => path.includes("/api/overview"));
    expect(after.every((path) => !path.includes("detail_") && !path.includes("M-SN-001"))).toBe(true);
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("111");
  });
});
