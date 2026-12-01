import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryBar } from "@/components/QueryBar";
import { AppProvider } from "@/context";
import { EMPTY_FILTERS, type FilterState } from "@/lib/filters";
import type { FilterOptions } from "@/lib/types";

const OPTIONS: FilterOptions = {
  originators: ["Sunnova", "SunPower"],
  oems: ["Enphase"],
  financial_accounts: ["FA-SN-001"],
  finance_types: ["Lease"],
  funds: ["TEP 8-A"],
  statuses: ["REPORTING"],
  windows: [{ value: "21", label: "Last 21 days" }],
};

function Harness({ options = OPTIONS }: { options?: FilterOptions | null }) {
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  return (
    <MemoryRouter>
      <AppProvider>
        <QueryBar
          filters={filters}
          options={options}
          population="residential"
          onChange={(key, value) => setFilters((current) => ({ ...current, [key]: value }))}
        />
        <output>{filters.originator}</output>
      </AppProvider>
    </MemoryRouter>
  );
}

describe("QueryBar", () => {
  it("opens a grouped list from the field and does not render a Filter button", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /^filter/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.focus(screen.getByRole("combobox"));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByText("Pages")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Data Sources" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByText("Originator")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Sunnova" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Reporting" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Sunnova" }));
    expect(screen.getByText("Sunnova")).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "pipe" } });
    expect(screen.getByRole("option", { name: "Pipeline Gaps" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Overview" })).not.toBeInTheDocument();
  });
});
