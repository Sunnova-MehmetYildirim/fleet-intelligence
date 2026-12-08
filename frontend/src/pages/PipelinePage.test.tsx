import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AppProvider, useApp } from "@/context";
import { SystemDetailsModal } from "@/components/SystemDetailsModal";
import { PipelinePage } from "@/pages/PipelinePage";
import { EMPTY_FILTERS, pipelineHref } from "@/lib/filters";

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

const calls: string[] = [];

function pipelinePayload(path: string) {
  const params = new URLSearchParams(path.split("?")[1] || "");
  const commercial = params.get("population") === "commercial";
  const originator = params.get("originator") || "";
  const listable = !commercial && originator === "Sunnova";
  const narrowed = Boolean(params.get("q") || params.get("finance_type") || (params.get("reporting_status") && params.get("reporting_status") !== "PIPELINE_GAP"));
  const page = Number(params.get("page") || 1);
  return {
    total: listable ? (narrowed ? 2 : 77) : null,
    summary_count: listable ? 77 : null,
    classified: listable,
    page,
    page_size: Number(params.get("page_size") || 25),
    rows: listable
      ? [{
          system_id: "100",
          meter_serial: "DL-100",
          originator: "Sunnova",
          oem_display: "Enphase",
          financial_account_id: "FA-1",
          finance_type: "Lease",
          source_reported: { state: "PRESENT", evidence: "" },
          in_snowflake_fact: { state: "ABSENT", evidence: "" },
          last_measurement_on: "2026-11-28",
          last_ingested_on: null,
          pipeline_gap_detail: null,
          population: "residential",
        }]
      : [],
    detail_message: listable ? null : "Not Available. This portfolio cannot list confirmed pipeline gaps.",
    rule: "A confirmed pipeline gap is matched upstream telemetry for the reporting window.",
    sortable: ["system_id", "meter_serial", "finance_type"],
    populations: { residential: listable ? 77 : 0, commercial: 0 },
    trap: {
      residential: {
        label: originator || "Residential",
        queried: listable,
        stage_walk_gaps: listable ? 77 : null,
        expected_minus_snowflake_present: null,
        warning: listable ? "Upstream-only monitors are the gap count from this read." : "Not Available.",
      },
      commercial: {
        label: "Commercial",
        queried: false,
        stage_walk_gaps: null,
        expected_minus_snowflake_present: null,
        warning: "Not Available. Database FLEET is not authorized for SUNPOWER_ANALYST.",
      },
    },
  };
}

function Probe() {
  const { openSystemId } = useApp();
  const location = useLocation();
  return (
    <>
      <SystemDetailsModal systemId={openSystemId} onClose={() => undefined} />
      <div data-testid="probe">{`${location.pathname}|${openSystemId || "closed"}`}</div>
    </>
  );
}

function renderPage(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppProvider>
        <Probe />
        <PipelinePage />
      </AppProvider>
    </MemoryRouter>,
  );
}

describe("pipeline gap records", () => {
  beforeEach(() => {
    calls.length = 0;
    api.downloadCsv.mockReset();
    api.downloadCsv.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [], grains: [], categories: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })));
    api.useApi.mockImplementation((path: string | null) => {
      calls.push(path || "");
      if (!path || !path.includes("/api/pipeline")) return { data: null, error: null, loading: false };
      return { data: pipelinePayload(path), error: null, loading: false };
    });
  });

  it("keeps the dashboard filters on the pipeline link", () => {
    const href = pipelineHref(
      { ...EMPTY_FILTERS, originator: "Sunnova", oem: "Enphase", fleet_type: "residential", window: "7" },
      "residential",
    );
    const params = new URLSearchParams(href.split("?")[1]);
    expect(href.startsWith("/gaps?")).toBe(true);
    expect(params.get("originator")).toBe("Sunnova");
    expect(params.get("oem")).toBe("Enphase");
    expect(params.get("fleet_type")).toBe("residential");
    expect(params.get("window_days")).toBe("7");
    expect(params.get("population")).toBe("residential");
    expect(params.has("page")).toBe(false);
    expect(params.has("page_size")).toBe(false);
  });

  it("pages on the server, filters only the detail request, and opens a record in place", async () => {
    renderPage("/gaps?originator=Sunnova&window=7");
    expect(await screen.findByRole("button", { name: "Open record DL-100" })).toBeInTheDocument();
    expect(screen.getByText("77 pipeline gaps")).toBeInTheDocument();
    expect(screen.getAllByText("Not Available").length).toBeGreaterThan(0);
    expect(screen.queryByText("0 pipeline gaps")).not.toBeInTheDocument();
    const first = calls.filter((path) => path.includes("/api/pipeline"));
    expect(first.some((path) => path.includes("/api/overview") || path.includes("/api/systems"))).toBe(false);
    expect(first.every((path) => path.includes("population=residential"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      const params = new URLSearchParams(calls.filter((path) => path.includes("/api/pipeline")).at(-1)?.split("?")[1]);
      expect(params.get("page")).toBe("2");
      expect(params.get("page_size")).toBe("25");
    });
    expect(screen.getAllByRole("button", { name: /Open record / })).toHaveLength(2);
    expect(screen.getByTestId("probe")).toHaveTextContent("/gaps|closed");

    fireEvent.click(screen.getByRole("combobox", { name: "Search records" }));
    const categories = screen.getByRole("listbox", { name: "Filter categories" });
    expect(within(categories).getByRole("option", { name: /OEM/ })).toHaveAttribute("aria-disabled", "true");
    expect(within(categories).getByRole("option", { name: /Recovery Type/ })).toHaveAttribute("aria-disabled", "true");
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Finance Type/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Lease" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply Filters" }));
    await waitFor(() => {
      const params = new URLSearchParams(calls.filter((path) => path.includes("/api/pipeline")).at(-1)?.split("?")[1]);
      expect(params.get("finance_type")).toBe("Lease");
    });
    expect(calls.some((path) => path.includes("/api/overview") || path.includes("/api/systems"))).toBe(false);

    fireEvent.change(screen.getByRole("combobox", { name: "Search records" }), { target: { value: "DL-100" } });
    await waitFor(() => {
      const params = new URLSearchParams(calls.filter((path) => path.includes("/api/pipeline")).at(-1)?.split("?")[1]);
      expect(params.get("q")).toBe("DL-100");
      expect(params.get("finance_type")).toBe("Lease");
    });
    expect(screen.getByTestId("probe")).toHaveTextContent("/gaps|");

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    const exported = new URLSearchParams(String(api.downloadCsv.mock.calls.at(-1)?.[0] || ""));
    expect(exported.get("q")).toBe("DL-100");
    expect(exported.get("finance_type")).toBe("Lease");
    expect(exported.get("pipeline_gap_only")).toBe("true");
    expect(exported.get("originator")).toBe("Sunnova");
    expect(exported.has("page")).toBe(false);
    expect(exported.has("page_size")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Open record DL-100" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("probe")).toHaveTextContent("/gaps|DL-100");
  });

  it("does not list residential rows on the commercial segment", async () => {
    renderPage("/gaps?fleet_type=commercial&window=7");
    expect(await screen.findByText(/Not Available/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open record / })).not.toBeInTheDocument();
    const pipelines = calls.filter((path) => path.includes("/api/pipeline"));
    expect(pipelines.length).toBeGreaterThan(0);
    expect(pipelines.every((path) => path.includes("population=commercial"))).toBe(true);
    expect(pipelines.some((path) => path.includes("originator=Sunnova"))).toBe(false);
    expect(screen.getByTestId("probe")).toHaveTextContent("/gaps|closed");
  });
});
