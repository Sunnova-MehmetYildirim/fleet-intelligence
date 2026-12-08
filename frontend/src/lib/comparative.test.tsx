import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FleetComparative } from "@/components/FleetComparative";
import { attentionItems, comparativeView, recoveryClassTiles, verifiedRecovery, type PortfolioReadLike } from "@/lib/comparative";
import type { GroupRow, OverviewBlock, OverviewResponse } from "@/lib/types";

function oem(key: string, expected: number, upstream: number | null): GroupRow {
  return {
    key,
    expected,
    reporting: upstream ?? 0,
    input_present: upstream ?? 0,
    input_unknown: upstream == null ? expected : 0,
    snowflake_present: 0,
    snowflake_unknown: expected,
    pipeline_gaps: 0,
    unmapped: 0,
    coverage: upstream == null || expected === 0 ? null : upstream / expected,
  };
}

function overview(input: {
  population: number;
  unit?: string;
  upstream?: number | null;
  downstream?: number | null;
  downstreamStatus?: "available" | "unavailable" | "not_split";
  pipeline?: number | null;
  pipelineStatus?: "available" | "unavailable" | "not_split";
  provisional?: boolean;
  oems?: GroupRow[];
  oemTitle?: string;
  freshness?: { bucket: string; count: number }[];
  snapshotAt?: string | null;
  latestAvailable?: string | null;
  asOf?: string | null;
  windowLabel?: string | null;
  downstreamSupported?: boolean | null;
  recovery?: number | null;
  recoveryProvisional?: boolean;
  recoveryDisclaimer?: string;
  commercialQueried?: boolean;
  commercialExpected?: number | null;
}): OverviewResponse {
  const upstream = input.upstream === undefined ? 0.5 : input.upstream;
  const downstreamStatus = input.downstreamStatus || (input.downstream == null ? "unavailable" : "available");
  const block = {
    queried: true,
    provisional: input.provisional ?? false,
    kpis: {
      population: "residential",
      label: "Book",
      unit: input.unit || "dataloggers",
      expected: input.population,
      input_present: upstream == null ? 0 : Math.round(input.population * upstream),
      input_unknown: upstream == null ? input.population : 0,
      input_absent: upstream == null ? 0 : input.population - Math.round(input.population * upstream),
      input_not_applicable: 0,
      snowflake_present: 0,
      snowflake_unknown: 0,
      snowflake_absent: 0,
      snowflake_not_applicable: 0,
      reporting: input.downstream == null ? 0 : Math.round(input.population * input.downstream),
      reporting_rate: input.downstream === undefined ? null : input.downstream,
      pipeline_gaps: input.pipeline === undefined ? null : input.pipeline,
      unmapped: null,
      input_of_expected: upstream,
      snowflake_of_expected: input.downstream ?? null,
      downstream_status: downstreamStatus,
      pipeline_gap_status: input.pipelineStatus || "unavailable",
    },
    stages: [],
    status_distribution: [],
    groups: input.oems || [],
    group_kind: "oem",
    group_title: input.oemTitle || "",
    oems: input.oems || [],
    freshness: input.freshness || [],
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
    as_of: input.asOf === undefined ? "2026-11-28" : input.asOf || undefined,
    snapshot_at: input.snapshotAt === undefined ? "2026-12-02T18:05:00Z" : input.snapshotAt || "",
    latest_available_on: input.latestAvailable === undefined ? null : input.latestAvailable,
    snapshot_label: "Snowflake",
    note: "",
    active_population: "residential",
    reporting_period: {
      start: "2026-11-22",
      end: "2026-11-28",
      downstream_supported: input.downstreamSupported ?? downstreamStatus === "available",
      label: input.windowLabel === undefined ? "2026-11-22 to 2026-11-28" : input.windowLabel || "",
    },
    banner: {
      residential_expected: input.population,
      commercial_expected: input.commercialExpected === undefined ? null : input.commercialExpected,
      commercial_queried: input.commercialQueried ?? false,
    },
    active: block,
    residential: block,
    commercial: { ...block, queried: input.commercialQueried ?? false },
    recovery: {
      provisional: input.recoveryProvisional ?? true,
      data_mode: "live",
      rule: "Not queried.",
      disclaimer: input.recoveryDisclaimer || "Recovery classes were not read from Snowflake.",
      residential: {
        population: "residential",
        label: "Book",
        expected: null,
        opportunities: input.recovery === undefined ? 0 : input.recovery,
        counts: { backend: null, remote: null, truck_roll: null, needs_investigation: null },
        verified_restores: null,
        provisional: input.recoveryProvisional ?? true,
        data_mode: "live",
      },
      commercial: {
        population: "commercial",
        label: "Commercial sites",
        expected: null,
        opportunities: null,
        counts: { backend: null, remote: null, truck_roll: null, needs_investigation: null },
        verified_restores: null,
        provisional: true,
        data_mode: "live",
      },
    },
    options: {
      originators: [],
      oems: [],
      financial_accounts: [],
      finance_types: [],
      funds: [],
      statuses: [],
      windows: [],
    },
  };
}

function reads(): PortfolioReadLike[] {
  return [
    {
      id: "Sunnova",
      error: null,
      loading: false,
      data: overview({
        population: 100,
        unit: "dataloggers",
        upstream: 0.5,
        downstream: 0.4,
        pipeline: 5,
        pipelineStatus: "available",
        oems: [oem("SolarEdge", 80, 40), oem("No live meter row", 20, 0)],
        oemTitle: "Upstream communication rate by OEM",
        freshness: [{ bucket: "Interval in window", count: 10 }],
        recovery: 0,
      }),
    },
    {
      id: "SunPower",
      error: null,
      loading: false,
      data: overview({
        population: 20,
        unit: "sites",
        upstream: null,
        downstream: 0.25,
        provisional: true,
        pipeline: 44,
        pipelineStatus: "unavailable",
        oems: [],
        oemTitle: "OEM is not on the SunPower fact",
        freshness: [{ bucket: "Interval in window", count: 15 }],
        commercialExpected: 999,
      }),
    },
    {
      id: "GoodLeap",
      error: null,
      loading: false,
      data: overview({
        population: 7,
        unit: "sites",
        upstream: 0.1,
        downstream: null,
        downstreamStatus: "unavailable",
        provisional: true,
        oems: [oem("Qcells", 7, null)],
      }),
    },
    { id: "PosiGen", data: null, error: "failed", loading: false },
  ];
}

describe("comparative portfolios", () => {
  it("keeps unavailable rates null and does not sum populations", () => {
    const view = comparativeView(reads());
    expect(Object.keys(view)).toEqual(["books", "commercial"]);
    expect(view.books.map((book) => book.population)).toEqual([100, 20, 7, null]);
    expect(view.books.map((book) => book.upstreamRate)).toEqual([0.5, null, 0.1, null]);
    expect(view.books.map((book) => book.downstreamRate)).toEqual([0.4, 0.25, null, null]);
    expect(view.books.map((book) => book.pipelineGaps)).toEqual([5, null, null, null]);
    expect(view.books.map((book) => book.recoveryOpportunities)).toEqual([null, null, null, null]);
    expect(view.books[0].oems?.map((row) => row.key)).toEqual(["SolarEdge"]);
    expect(view.books[0].oems?.[0].downstreamRate).toBeNull();
    expect(view.books[1].oems).toBeNull();
    expect(view.books[2].oems?.[0].upstreamRate).toBeNull();
    expect(view.commercial).toEqual({ queried: false, population: null });
    const queried = overview({ population: 3, commercialQueried: true, commercialExpected: 12 });
    expect(comparativeView([{ id: "Sunnova", data: queried, error: null, loading: false }]).commercial).toEqual({ queried: true, population: 12 });
    expect(view.books[0].population).not.toBe(127);
    const chosen = comparativeView(reads(), ["GoodLeap", "Sunnova"]);
    expect(chosen.books.map((book) => book.id)).toEqual(["Sunnova", "GoodLeap"]);
    expect(chosen.books.map((book) => book.population)).toEqual([100, 7]);
    expect(Object.keys(chosen)).toEqual(["books", "commercial"]);
  });

  it("shows a recovery count only when the payload is not a placeholder", () => {
    const validated = overview({
      population: 4,
      recovery: 8,
      recoveryProvisional: false,
      recoveryDisclaimer: "Counted from diagnostics.",
    });
    validated.recovery.rule = "Diagnostics.";
    const unread = overview({ population: 4, recovery: 8, recoveryProvisional: false, recoveryDisclaimer: "Counts were not read." });
    const placeholder = overview({ population: 4, recovery: 0, recoveryProvisional: true });
    expect(comparativeView([{ id: "Sunnova", data: validated, error: null, loading: false }]).books[0].recoveryOpportunities).toBe(8);
    expect(comparativeView([{ id: "Sunnova", data: unread, error: null, loading: false }]).books[0].recoveryOpportunities).toBeNull();
    expect(comparativeView([{ id: "Sunnova", data: placeholder, error: null, loading: false }]).books[0].recoveryOpportunities).toBeNull();
  });

  it("keeps a validated pipeline zero and ignores an unvalidated count", () => {
    const zero = overview({ population: 4, pipeline: 0, pipelineStatus: "available" });
    const hidden = overview({ population: 4, pipeline: 44, pipelineStatus: "unavailable" });
    expect(comparativeView([{ id: "Sunnova", data: zero, error: null, loading: false }]).books[0].pipelineGaps).toBe(0);
    expect(comparativeView([{ id: "Sunnova", data: hidden, error: null, loading: false }]).books[0].pipelineGaps).toBeNull();
  });

  it("labels missing rates Not Available and does not print a combined population", () => {
    render(
      <MemoryRouter>
        <FleetComparative reads={reads()} />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
      "Reporting Performance",
      "Areas Requiring Attention",
      "Recovery Opportunities",
    ]);
    expect(screen.queryByRole("heading", { name: "Portfolio Health & Pipeline Summary" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "OEM reporting" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Data freshness and validation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Expected Population" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("kpi-row")).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Population" })).not.toBeInTheDocument();
    expect(screen.getByTestId("Sunnova-upstream")).toHaveTextContent("50.0%");
    expect(screen.getByTestId("Sunnova-upstream")).toHaveAttribute("data-bar", "value");
    expect(screen.getByTestId("Sunnova-downstream")).toHaveTextContent("40.0%");
    expect(screen.getByTestId("Sunnova-downstream")).toHaveAttribute("data-bar", "value");
    expect(screen.getByTestId("SunPower-upstream")).toHaveTextContent("N/A");
    expect(screen.getByTestId("SunPower-upstream")).toHaveAttribute("data-bar", "unavailable");
    expect(screen.getByTestId("SunPower-upstream")).not.toHaveTextContent("0%");
    expect(screen.getByTestId("SunPower-upstream")).not.toHaveTextContent("0.0%");
    expect(screen.getByTestId("SunPower-upstream")).not.toHaveTextContent("Not Available");
    expect(screen.getByTestId("SunPower-upstream-track")).toHaveClass("bg-[#c5ced8]");
    expect(screen.getByTestId("SunPower-upstream-track")).toHaveAttribute("data-track", "empty");
    expect(screen.getByTestId("SunPower-downstream")).toHaveTextContent("25.0%");
    expect(screen.getByTestId("SunPower-downstream")).toHaveAttribute("data-bar", "value");
    expect(screen.getByTestId("GoodLeap-upstream")).toHaveTextContent("10.0%");
    expect(screen.getByTestId("GoodLeap-downstream")).toHaveTextContent("N/A");
    expect(screen.getByTestId("GoodLeap-downstream")).toHaveAttribute("data-bar", "unavailable");
    expect(screen.getByTestId("GoodLeap-downstream")).not.toHaveTextContent("0%");
    expect(screen.getByTestId("GoodLeap-downstream")).not.toHaveTextContent("0.0%");
    expect(screen.getByTestId("GoodLeap-downstream-track")).toHaveAttribute("data-track", "empty");
    expect(screen.getByTestId("PosiGen-upstream")).toHaveTextContent("N/A");
    expect(screen.getByTestId("PosiGen-upstream")).toHaveAttribute("data-bar", "unavailable");
    expect(screen.getByTestId("PosiGen-upstream")).not.toHaveTextContent("0%");
    expect(screen.getByTestId("PosiGen-upstream")).not.toHaveTextContent("0.0%");
    expect(screen.getByTestId("PosiGen-downstream")).toHaveTextContent("N/A");
    expect(screen.getByTestId("PosiGen-downstream")).not.toHaveTextContent("0.0%");
    expect(screen.getByTestId("PosiGen-downstream-track")).toHaveClass("bg-[#c5ced8]");
    for (const id of ["Sunnova", "SunPower", "GoodLeap", "PosiGen"]) {
      expect(within(screen.getByTestId(`${id}-rates`)).getAllByTestId(new RegExp(`^${id}-(upstream|downstream)$`)).map((node) => node.getAttribute("data-testid"))).toEqual([
        `${id}-upstream`,
        `${id}-downstream`,
      ]);
    }
    expect(within(screen.getByTestId("reporting-performance")).getByText("Not Available")).toBeInTheDocument();
    expect(screen.getByTestId("Sunnova-pipeline-attention")).toHaveTextContent("Pipeline gaps");
    expect(screen.getByTestId("Sunnova-pipeline-attention")).toHaveTextContent("5 dataloggers (5.0% of expected)");
    expect(screen.getByTestId("Sunnova-pipeline-attention")).toHaveTextContent("5");
    expect(screen.getByTestId("Sunnova-pipeline-attention")).not.toHaveTextContent("50.0%");
    expect(screen.getByTestId("Sunnova-pipeline-attention")).not.toHaveTextContent("40.0%");
    expect(screen.getByTestId("areas-requiring-attention")).not.toHaveTextContent("6,954");
    expect(screen.getByTestId("areas-requiring-attention")).not.toHaveTextContent("35,218");
    expect(screen.queryByTestId("Sunnova-upstream-attention")).not.toBeInTheDocument();
    expect(screen.getByTestId("SunPower-missing-upstream-attention")).toHaveTextContent("Missing upstream data");
    expect(screen.getByTestId("SunPower-missing-upstream-attention")).toHaveTextContent("N/A");
    expect(screen.getByTestId("SunPower-missing-upstream-attention")).not.toHaveTextContent("44");
    expect(screen.getByTestId("SunPower-missing-upstream-attention")).not.toHaveTextContent("0.0%");
    expect(screen.getByTestId("GoodLeap-upstream-attention")).toHaveTextContent("Low upstream reporting");
    expect(screen.getByTestId("GoodLeap-upstream-attention")).toHaveTextContent("10.0%");
    expect(screen.getByTestId("GoodLeap-upstream-attention")).not.toHaveTextContent("Qcells");
    expect(screen.queryByTestId("PosiGen-missing-upstream-attention")).not.toBeInTheDocument();
    expect(screen.getByTestId("areas-requiring-attention")).not.toHaveTextContent("PosiGen");
    expect(screen.getByTestId("recovery-backend")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("recovery-remote")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("recovery-truck_roll")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("recovery-needs_investigation")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("comparative-recovery").textContent).not.toMatch(/\b0\b/);
    for (const fabricated of ["2,317", "4,962", "1,204", "6,987"]) {
      expect(screen.getByTestId("comparative-recovery")).not.toHaveTextContent(fabricated);
    }
    expect(screen.getByRole("link", { name: /View All/ })).toHaveAttribute("href", "/explorer?exceptions_only=1&population=residential");
    expect(screen.getByTestId("comparative-footer")).toHaveTextContent("All portfolios");
    expect(screen.getByTestId("last-refreshed")).toHaveTextContent("Last Refreshed: Dec 2, 12:05 PM CST");
    expect(screen.getByTestId("latest-available")).toHaveTextContent("Latest Available Data:");
    expect(screen.getByTestId("latest-available")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("last-refreshed").textContent).not.toBe(screen.getByTestId("latest-available").textContent);
    expect(screen.queryByTestId("SunPower-oem")).not.toBeInTheDocument();
    expect(screen.queryByTestId("commercial-health")).not.toBeInTheDocument();
    expect(screen.queryByText("127")).not.toBeInTheDocument();
    expect(screen.queryByText("999")).not.toBeInTheDocument();
  });

  it("omits books whose metrics are only unavailable", () => {
    const quiet = overview({
      population: 10,
      upstream: null,
      downstream: null,
      downstreamStatus: "unavailable",
      pipeline: 44,
      pipelineStatus: "unavailable",
      oems: [oem("Qcells", 7, null)],
      freshness: [{ bucket: "Interval in window", count: 9 }],
    });
    const healthy = overview({
      population: 10,
      upstream: 0.5,
      downstream: 0.8,
      downstreamStatus: "available",
      pipeline: 0,
      pipelineStatus: "available",
      freshness: [{ bucket: "Interval in window", count: 10 }, { bucket: "No interval in window", count: 0 }],
    });
    const quietItems = attentionItems(comparativeView([{ id: "GoodLeap", data: quiet, error: null, loading: false }]).books);
    expect(quietItems.map((item) => item.kind)).toEqual(["missing-upstream"]);
    expect(quietItems[0]?.value).toBe("N/A");
    expect(attentionItems(comparativeView([{ id: "Sunnova", data: healthy, error: null, loading: false }]).books)).toEqual([]);
    const stale = overview({
      population: 10,
      upstream: 0.9,
      downstream: 0.9,
      downstreamStatus: "available",
      freshness: [{ bucket: "No interval in window", count: 2 }],
    });
    const unmapped = overview({
      population: 10,
      upstream: 0.9,
      downstream: 0.9,
      downstreamStatus: "available",
      oems: [oem("SolarEdge", 80, 10)],
    });
    unmapped.residential.kpis.unmapped = 3;
    const staleView = comparativeView([{ id: "Sunnova", data: stale, error: null, loading: false }]).books;
    const unmappedView = comparativeView([{ id: "SunPower", data: unmapped, error: null, loading: false }]).books;
    expect(attentionItems(staleView)).toEqual([]);
    const unmappedItems = attentionItems(unmappedView);
    expect(unmappedItems.map((item) => item.kind)).toEqual(["unmapped"]);
    expect(unmappedItems[0]?.value).toBe("3");
    expect(unmappedItems[0]?.title).toBe("SunPower – Unmapped dataloggers");
    expect(JSON.stringify(unmappedItems)).not.toContain("SolarEdge");
    expect(unmappedItems[0]).not.toHaveProperty("population");
  });

  it("shows recovery only when the count is verified", () => {
    const validated = overview({
      population: 4,
      recovery: 8,
      recoveryProvisional: false,
      recoveryDisclaimer: "Counted from diagnostics.",
    });
    validated.recovery.rule = "Diagnostics.";
    const zero = overview({
      population: 4,
      recovery: 0,
      recoveryProvisional: false,
      recoveryDisclaimer: "Counted from diagnostics.",
    });
    zero.recovery.rule = "Diagnostics.";
    const placeholder = overview({ population: 4, recovery: 0, recoveryProvisional: true });
    expect(verifiedRecovery(comparativeView([{ id: "Sunnova", data: validated, error: null, loading: false }]).books)).toEqual([
      { id: "Sunnova", label: "Sunnova", count: 8 },
    ]);
    expect(verifiedRecovery(comparativeView([{ id: "Sunnova", data: zero, error: null, loading: false }]).books)).toEqual([
      { id: "Sunnova", label: "Sunnova", count: 0 },
    ]);
    expect(verifiedRecovery(comparativeView([{ id: "Sunnova", data: placeholder, error: null, loading: false }]).books)).toEqual([]);
    validated.recovery.residential.counts = { backend: 4, remote: null, truck_roll: 0, needs_investigation: null };
    const counted = comparativeView([{ id: "Sunnova", data: validated, error: null, loading: false }]).books;
    expect(recoveryClassTiles(counted).map(({ key, count }) => ({ key, count }))).toEqual([
      { key: "backend", count: 4 },
      { key: "remote", count: null },
      { key: "truck_roll", count: 0 },
      { key: "needs_investigation", count: null },
    ]);
    const sites = overview({ population: 3, unit: "sites", recovery: 5, recoveryProvisional: false, recoveryDisclaimer: "Counted from diagnostics." });
    sites.recovery.rule = "Diagnostics.";
    sites.recovery.residential.counts = { backend: 5, remote: null, truck_roll: null, needs_investigation: null };
    const mixed = recoveryClassTiles(comparativeView([
      { id: "Sunnova", data: validated, error: null, loading: false },
      { id: "SunPower", data: sites, error: null, loading: false },
    ]).books);
    expect(mixed.find((item) => item.key === "backend")?.count).toBeNull();
    expect(mixed.find((item) => item.key === "truck_roll")?.count).toBe(0);

    const { rerender } = render(
      <MemoryRouter>
        <FleetComparative reads={[{ id: "Sunnova", data: placeholder, error: null, loading: false }]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("recovery-backend")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("comparative-recovery").textContent).not.toMatch(/\b0\b/);
    for (const fabricated of ["2,317", "4,962", "1,204", "6,987"]) {
      expect(screen.getByTestId("comparative-recovery")).not.toHaveTextContent(fabricated);
    }

    zero.recovery.residential.counts = { backend: 0, remote: 0, truck_roll: 0, needs_investigation: 0 };
    rerender(
      <MemoryRouter>
        <FleetComparative reads={[{ id: "Sunnova", data: zero, error: null, loading: false }]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("recovery-backend")).toHaveTextContent("0");
    expect(screen.getByTestId("recovery-truck_roll")).toHaveTextContent("0");
    expect(screen.getByTestId("comparative-recovery")).not.toHaveTextContent("Not Available");
    expect(screen.getByTestId("comparative-recovery")).not.toHaveTextContent("2,317");
  });

  it("opens a recovery card on that category and does not print Not Available as zero", () => {
    const validated = overview({
      population: 4,
      recovery: 4,
      recoveryProvisional: false,
      recoveryDisclaimer: "Counted from the portfolio aggregate.",
    });
    validated.recovery.rule = "Diagnostics.";
    validated.recovery.residential.counts = { backend: 4, remote: null, truck_roll: 0, needs_investigation: null };
    validated.recovery.residential.reasons = {
      backend: null,
      remote: "No OEM diagnostic is in the current read path.",
      truck_roll: null,
      needs_investigation: null,
    };
    render(
      <MemoryRouter initialEntries={["/?originator=Sunnova"]}>
        <FleetComparative reads={[{ id: "Sunnova", data: validated, error: null, loading: false }]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("recovery-backend")).toHaveAttribute("href", expect.stringContaining("/recovery?"));
    expect(screen.getByTestId("recovery-backend")).toHaveAttribute("href", expect.stringContaining("category=backend"));
    expect(screen.getByTestId("recovery-backend")).toHaveAttribute("href", expect.stringContaining("originator=Sunnova"));
    expect(screen.getByTestId("recovery-remote")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("recovery-remote").textContent).not.toMatch(/\b0\b/);
    expect(screen.getByTestId("recovery-truck_roll")).toHaveTextContent("0");
    expect(screen.getByTestId("recovery-needs_investigation")).toHaveTextContent("Not Available");
  });

  it("compares only the selected books", () => {
    render(
      <MemoryRouter>
        <FleetComparative reads={reads()} selected={["GoodLeap", "Sunnova"]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("Sunnova-upstream")).toBeInTheDocument();
    expect(screen.getByTestId("GoodLeap-upstream")).toBeInTheDocument();
    expect(screen.queryByTestId("SunPower-upstream")).not.toBeInTheDocument();
    expect(screen.queryByTestId("PosiGen-upstream")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Portfolio Health & Pipeline Summary" })).not.toBeInTheDocument();
    expect(screen.queryByText("127")).not.toBeInTheDocument();
    expect(screen.queryByText("107")).not.toBeInTheDocument();
  });

  it("draws a returned zero and leaves an unselected book out of the chart", () => {
    const zero = overview({ population: 4, upstream: 0, downstream: 0, downstreamStatus: "available" });
    render(
      <MemoryRouter>
        <FleetComparative reads={[{ id: "Sunnova", data: zero, error: null, loading: false }]} selected={["Sunnova"]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("Sunnova-upstream")).toHaveTextContent("0.0%");
    expect(screen.getByTestId("Sunnova-upstream")).toHaveAttribute("data-bar", "zero");
    expect(screen.getByTestId("Sunnova-downstream")).toHaveTextContent("0.0%");
    expect(screen.queryByTestId("SunPower-upstream")).not.toBeInTheDocument();
  });

  it("shows last refreshed and each book's latest day as different fields", () => {
    const book = (latestAvailable: string | null, snapshotAt: string) => overview({
      population: 10,
      upstream: 0.5,
      downstream: 0.4,
      downstreamStatus: "available",
      pipeline: 1,
      pipelineStatus: "available",
      snapshotAt,
      latestAvailable,
    });
    render(
      <MemoryRouter>
        <FleetComparative
          reads={[
            { id: "Sunnova", data: book("2026-12-01", "2026-12-03T19:05:00Z"), error: null, loading: false },
            { id: "SunPower", data: book("2026-12-02", "2026-12-03T19:06:00Z"), error: null, loading: false },
            { id: "GoodLeap", data: book(null, "2026-12-03T19:04:00Z"), error: null, loading: false },
            { id: "PosiGen", data: book("2026-11-28", "2026-12-03T19:03:00Z"), error: null, loading: false },
          ]}
        />
      </MemoryRouter>,
    );
    const refreshed = screen.getByTestId("last-refreshed");
    const available = screen.getByTestId("latest-available");
    expect(refreshed).toHaveTextContent("Last Refreshed: Dec 3, 1:06 PM CST");
    expect(available).toHaveTextContent("Latest Available Data: Sunnova Dec 1, 2026 · SunPower Dec 2, 2026 · GoodLeap Not Available · PosiGen Nov 28, 2026");
    expect(refreshed.textContent).not.toBe(available.textContent);
    expect(refreshed).not.toHaveTextContent("Dec 1, 2026");
    expect(refreshed).not.toHaveTextContent("Nov 28, 2026");
    expect(available).not.toHaveTextContent("1:06 PM");
  });
});
