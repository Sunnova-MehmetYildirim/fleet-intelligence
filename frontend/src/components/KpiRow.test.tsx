import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { KpiRow } from "@/components/KpiRow";
import type { Kpis } from "@/lib/types";

function kpis(overrides: Partial<Kpis> = {}): Kpis {
  return {
    population: "residential",
    label: "Sunnova book",
    unit: "dataloggers",
    expected: 449188,
    input_present: 260606,
    input_unknown: 0,
    input_absent: 188582,
    input_not_applicable: 0,
    snowflake_present: 254338,
    snowflake_unknown: 0,
    snowflake_absent: 0,
    snowflake_not_applicable: 0,
    reporting: 254338,
    reporting_rate: 0.566,
    pipeline_gaps: 6954,
    unmapped: 35218,
    input_of_expected: 0.58,
    snowflake_of_expected: 0.566,
    downstream_status: "available",
    pipeline_gap_status: "available",
    ...overrides,
  };
}

function titles() {
  return within(screen.getByTestId("kpi-row")).getAllByRole("article").map((card) => card.getAttribute("data-testid"));
}

describe("six portfolio KPI cards", () => {
  it("renders six cards in order with book units and payload counts", () => {
    const { rerender } = render(<KpiRow kpis={kpis()} />);
    expect(titles()).toEqual([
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
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("449,188");
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("Configured Dataloggers");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("58.0%");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("260,606 / 449,188 dataloggers");
    expect(screen.getByTestId("kpi-downstream")).toHaveTextContent("56.6%");
    expect(screen.getByTestId("kpi-downstream")).toHaveTextContent("254,338 / 449,188 dataloggers");
    expect(screen.getByTestId("kpi-pipeline")).toHaveTextContent("6,954");
    expect(screen.getByTestId("kpi-pipeline")).toHaveTextContent("1.5% of expected");
    expect(screen.getByTestId("kpi-unmapped")).toHaveTextContent("Unmapped Dataloggers");
    expect(screen.getByTestId("kpi-unmapped")).toHaveTextContent("35,218");
    expect(screen.getByTestId("kpi-missing")).toHaveTextContent("188,582");
    expect(screen.getByTestId("kpi-missing")).toHaveTextContent("Upstream stage");
    expect(screen.getByTestId("kpi-row")).not.toHaveTextContent("Recovery Opportunities");

    rerender(<KpiRow kpis={kpis({ label: "SunPower book", unit: "sites", population: "residential" })} />);
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("Sites");
    expect(screen.getByTestId("kpi-expected")).not.toHaveTextContent("Configured Dataloggers");
    expect(screen.getByTestId("kpi-unmapped")).toHaveTextContent("Unmapped Sites");

    rerender(<KpiRow kpis={kpis({ label: "GoodLeap book", unit: "sites" })} />);
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("Sites");

    rerender(<KpiRow kpis={kpis({ label: "PosiGen book", unit: "pids" })} />);
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("PIDs");
    expect(screen.getByTestId("kpi-unmapped")).toHaveTextContent("Unmapped PIDs");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("PIDs");

    rerender(<KpiRow kpis={kpis({ label: "Commercial sites", unit: "sites", population: "commercial" })} queried={false} />);
    for (const id of titles()) {
      expect(screen.getByTestId(id!)).toHaveTextContent("Not Available");
      expect(screen.getByTestId(id!)).not.toHaveTextContent("0");
    }
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("Inventory was not queried.");
  });

  it("keeps a real zero and does not treat a missing numerator as zero", () => {
    render(<KpiRow kpis={kpis({
      input_of_expected: 0,
      input_present: 0,
      input_absent: 10,
      reporting_rate: 0,
      reporting: 0,
      downstream_status: "available",
      pipeline_gaps: 0,
      pipeline_gap_status: "available",
      unmapped: 0,
      expected: 10,
    })} />);
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("0.0%");
    expect(screen.getByTestId("kpi-downstream")).toHaveTextContent("0.0%");
    expect(screen.getByTestId("kpi-pipeline")).toHaveTextContent("0");
    expect(screen.getByTestId("kpi-unmapped")).toHaveTextContent("0");
    expect(screen.getByTestId("kpi-missing")).toHaveTextContent("10");
  });

  it("shows Not Available when the numerator was not read", () => {
    render(<KpiRow kpis={kpis({
      label: "SunPower book",
      unit: "sites",
      input_of_expected: null,
      input_present: 0,
      input_absent: 0,
      reporting_rate: null,
      reporting: 0,
      downstream_status: "unavailable",
      pipeline_gaps: null,
      pipeline_gap_status: "unavailable",
      unmapped: null,
      expected: 20,
    })} />);
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("20");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("kpi-upstream")).not.toHaveTextContent("0 / 20");
    expect(screen.getByTestId("kpi-downstream")).toHaveTextContent("Downstream reporting is not available");
    expect(screen.getByTestId("kpi-pipeline")).toHaveTextContent("Matched-window pipeline evidence is not available.");
    expect(screen.getByTestId("kpi-pipeline")).not.toHaveTextContent("6");
    expect(screen.getByTestId("kpi-unmapped")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("kpi-missing")).toHaveTextContent("Not Available");
    expect(screen.getByTestId("kpi-missing")).not.toHaveTextContent("0.0%");
  });

  it("does not show portfolio totals when OEM downstream and pipeline evidence are unsupported", () => {
    render(<KpiRow kpis={kpis({
      label: "SolarEdge",
      expected: 40,
      input_present: 12,
      input_absent: 28,
      input_of_expected: 0.3,
      reporting: 0,
      reporting_rate: null,
      downstream_status: "not_split",
      pipeline_gaps: null,
      pipeline_gap_status: "not_split",
      unmapped: 1,
    })} />);
    expect(screen.getByTestId("kpi-expected")).toHaveTextContent("40");
    expect(screen.getByTestId("kpi-expected")).not.toHaveTextContent("449,188");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("30.0%");
    expect(screen.getByTestId("kpi-upstream")).toHaveTextContent("12 / 40 dataloggers");
    expect(screen.getByTestId("kpi-downstream")).toHaveTextContent("Not split by OEM.");
    expect(screen.getByTestId("kpi-pipeline")).toHaveTextContent("Not available. Pipeline gaps are not split by OEM.");
    expect(screen.getByTestId("kpi-unmapped")).toHaveTextContent("1");
    expect(screen.getByTestId("kpi-missing")).toHaveTextContent("28");
    expect(screen.getByTestId("kpi-missing")).not.toHaveTextContent("188,582");
  });

  it("keeps the refresh clock separate from the latest reporting day", () => {
    render(<KpiRow kpis={kpis()} snapshotAt="2026-12-03T19:05:00Z" latestAvailable="2026-12-01" windowLabel="2026-11-25 to 2026-12-01" />);
    const refreshed = screen.getByTestId("last-refreshed");
    const available = screen.getByTestId("latest-available");
    expect(refreshed).toHaveTextContent("Last Refreshed: Dec 3, 1:05 PM CST");
    expect(available).toHaveTextContent("Latest Available Data: Dec 1, 2026");
    expect(refreshed.textContent).not.toBe(available.textContent);
    expect(refreshed).not.toHaveTextContent("Dec 1, 2026");
    expect(available).not.toHaveTextContent("1:05 PM");
    expect(screen.getByText("SQL window: 2026-11-25 to 2026-12-01")).toBeInTheDocument();
  });

  it("opens pipeline gaps with the current portfolio filters", () => {
    function LocationProbe() {
      const location = useLocation();
      return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
    }
    render(
      <MemoryRouter initialEntries={["/"]}>
        <KpiRow
          kpis={kpis()}
          pipelineHref="/gaps?originator=Sunnova&oem=Enphase&fleet_type=residential&window_days=7&population=residential"
        />
        <LocationProbe />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId("kpi-pipeline-link"));
    expect(screen.getByTestId("location")).toHaveTextContent("/gaps?originator=Sunnova&oem=Enphase&fleet_type=residential&window_days=7&population=residential");
    expect(screen.getByTestId("kpi-pipeline")).toBeInTheDocument();
  });
});
