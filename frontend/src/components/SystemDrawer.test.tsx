import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import appShellSource from "./AppShell.tsx?raw";
import dataTableSource from "./DataTable.tsx?raw";
import chartsSource from "./DashboardCharts.tsx?raw";
import telemetrySource from "./FleetTelemetryDetails.tsx?raw";
import queryBarSource from "./QueryBar.tsx?raw";
import pipelineSource from "../pages/PipelinePage.tsx?raw";
import recoverySource from "../pages/RecoveryPage.tsx?raw";
import explorerSource from "../pages/SystemsPage.tsx?raw";
import { DataTable } from "@/components/DataTable";
import { RecordIdButton } from "@/components/RecordIdButton";
import { SystemDetailsModal } from "@/components/SystemDetailsModal";
import { AppProvider, useApp } from "@/context";
import { clearGetCache } from "@/lib/http";
import { primaryRecordId } from "@/lib/recordId";

const SEARCH = "/residential?window=21&reporting_status=MISSING&page=2&originator=SunPower&q=keep&finance_type=Lease";

const PAYLOAD = {
  found: true,
  data_mode: "live",
  system: { notes: ["Roll a truck to the home."] },
  sections: {
    system_information: {
      status: "available",
      reason: null,
      fields: [
        { label: "Originator", value: "Sunnova", status: "available", reason: null, filter_key: "originator" },
        { label: "OEM", value: "Enphase", status: "available", reason: null, filter_key: "oem" },
        { label: "Datalogger serial", value: "DL-100", status: "available", reason: null, filter_key: null },
        { label: "Site ID", value: null, status: "not_available", reason: "Not Available. Sunnova records are not site IDs.", filter_key: null },
        { label: "PID", value: null, status: "not_available", reason: "Not Available. This portfolio does not use a PID as its record grain.", filter_key: null },
      ],
    },
    telemetry_pipeline: {
      status: "available",
      reporting_status: "MISSING",
      status_reason: "No upstream interval in this reporting period. This is missing telemetry, not an offline device.",
      downstream: { status: "not_available", detail: "Not Available. Downstream evidence was not read for this record." },
      pipeline_gap: { status: "not_available", detail: "Not Available. A pipeline gap is not claimed without a validated downstream read." },
    },
    historical_reporting: {
      status: "not_available",
      reason: "Not Available. No historical reporting series is read for one record.",
      series: null,
    },
    last_measurement: {
      status: "not_available",
      last_measurement_on: null,
      measurement_reason: "Not Available. No measurement date was returned for this reporting period. Missing telemetry is not an offline device.",
      last_ingested_on: null,
      ingestion_status: "not_available",
      ingestion_reason: "Not Available. An ingestion timestamp was not read for this record.",
    },
    diagnostic_evidence: {
      status: "not_available",
      reason: "Not Available. No validated diagnostic source was read for this record.",
      evidence: null,
    },
    recovery_recommendation: {
      status: "not_available",
      reason: "Not Available. Recovery has no validated diagnostic source for this record.",
      recommendation: "Roll a truck",
    },
    data_sources: {
      status: "not_available",
      reason: "Not Available. Source validation was not returned.",
      sources: [],
    },
  },
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="loc">{`${location.pathname}${location.search}`}</output>;
}

function DrawerHost() {
  const { openSystemId, closeSystem } = useApp();
  return <SystemDetailsModal systemId={openSystemId} onClose={closeSystem} />;
}

function Harness() {
  useEffect(() => {
    const scroller = document.querySelector("[data-testid='scroller']");
    if (scroller instanceof HTMLElement) scroller.scrollTop = 80;
  }, []);
  return (
    <MemoryRouter initialEntries={[SEARCH]}>
      <AppProvider>
        <div data-testid="scroller" style={{ height: 40, overflow: "auto" }}>
          <div style={{ height: 500 }}>
            <RecordIdButton id="DL-100" />
          </div>
        </div>
        <DrawerHost />
        <LocationProbe />
      </AppProvider>
    </MemoryRouter>
  );
}

describe("record identifiers", () => {
  it("keeps portfolio grains separate", () => {
    expect(primaryRecordId({ originator: "Sunnova", meter_serial: "DL-100", system_id: "a0P" })).toBe("DL-100");
    expect(primaryRecordId({ originator: "SunPower", site_key: "SP-1", system_id: "SP-1" })).toBe("SP-1");
    expect(primaryRecordId({ originator: "GoodLeap", site_id: "GL-9", system_id: "GL-9" })).toBe("GL-9");
    expect(primaryRecordId({ originator: "PosiGen", pid: "PID-3", system_id: "PID-3" })).toBe("PID-3");
  });
});

describe("SystemDetailsModal", () => {
  beforeEach(() => {
    clearGetCache();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(PAYLOAD), {
        status: 200,
        headers: { "content-type": "application/json" },
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function openDrawer() {
    const scroller = screen.getByTestId("scroller");
    scroller.scrollTop = 80;
    const before = scroller.scrollTop;
    const trigger = screen.getByRole("button", { name: "Open record DL-100" });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole("dialog", { name: "DL-100" });
    await screen.findByText("Enphase");
    return { scroller, before, trigger };
  }

  it("opens without changing route filters and restores focus and scroll on close", async () => {
    render(<Harness />);
    const { scroller, before, trigger } = await openDrawer();
    expect(screen.getByTestId("loc")).toHaveTextContent(SEARCH);
    expect(screen.getByRole("region", { name: "Recovery Recommendation" })).toHaveTextContent("Not Available");
    expect(screen.getByRole("region", { name: "Historical Reporting Activity" })).toHaveTextContent("Not Available");
    expect(screen.getByRole("region", { name: "Diagnostic Evidence" })).toHaveTextContent("Not Available");
    expect(screen.getByRole("button", { name: "Copy ID" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy Details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open in System Explorer" })).toBeInTheDocument();
    expect(screen.queryByText(/roll a truck/i)).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByTestId("loc")).toHaveTextContent(SEARCH);
    expect(scroller.scrollTop).toBe(before);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes from the backdrop without changing the query string", async () => {
    render(<Harness />);
    const { trigger } = await openDrawer();
    fireEvent.click(screen.getByRole("heading", { name: "System Information" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close record details" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByTestId("loc")).toHaveTextContent(SEARCH);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("copies the clicked identifier and reports a clipboard failure", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<Harness />);
    await openDrawer();
    fireEvent.click(screen.getByRole("button", { name: "Copy ID" }));
    expect(await screen.findByText("Copy failed")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("DL-100");
    fireEvent.click(screen.getByRole("button", { name: "Copy ID" }));
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("opens System Explorer only from that action", async () => {
    render(<Harness />);
    await openDrawer();
    expect(screen.getByTestId("loc")).toHaveTextContent("/residential");
    fireEvent.click(screen.getByRole("button", { name: "Open in System Explorer" }));
    await waitFor(() => expect(screen.getByTestId("loc").textContent || "").toContain("/explorer"));
    const next = screen.getByTestId("loc").textContent || "";
    expect(next).toContain("window=21");
    expect(next).toContain("q=DL-100");
    expect(next).toContain("reporting_status=MISSING");
    expect(next).toContain("originator=SunPower");
    expect(screen.getByRole("dialog", { name: "DL-100" })).toBeInTheDocument();
  });

  it("uses one modal import for table, exception, pipeline, recovery, explorer, and search clicks", () => {
    expect(appShellSource).toContain('from "@/components/SystemDetailsModal"');
    expect(appShellSource).not.toContain("SystemDrawer");
    for (const source of [dataTableSource, chartsSource, telemetrySource, queryBarSource, pipelineSource, recoverySource, explorerSource]) {
      expect(source).not.toContain("SystemDrawer");
      expect(source).not.toContain("SystemDetailsModal");
      expect(source.includes("RecordIdButton") || source.includes("openSystem") || source.includes("FleetTelemetryDetails")).toBe(true);
    }
  });

  it("opens the same modal from a table identifier without changing the route", async () => {
    const tableRow = {
      system_id: "TABLE-1",
      meter_serial: "DL-100",
      site_id: "SITE-1",
      pid: "PID-1",
      originator: "Sunnova",
      reporting_status: "MISSING",
    } as never;
    render(
      <MemoryRouter initialEntries={[SEARCH]}>
        <AppProvider>
          <DataTable
            rows={[tableRow]}
            mode="explorer"
            sort="system_id"
            sortDir="asc"
            onSort={() => undefined}
            onOpen={() => undefined}
          />
          <DrawerHost />
          <LocationProbe />
        </AppProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open record TABLE-1" }));
    expect(await screen.findByRole("dialog", { name: "TABLE-1" })).toBeInTheDocument();
    expect(screen.getByTestId("loc")).toHaveTextContent(SEARCH);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByTestId("loc")).toHaveTextContent(SEARCH);
  });
});
