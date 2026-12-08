import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryBar } from "@/components/QueryBar";
import { SystemDetailsModal } from "@/components/SystemDetailsModal";
import { AppProvider, useApp } from "@/context";
import { EMPTY_FILTERS, MULTI_SEP } from "@/lib/filters";
import { clearGetCache } from "@/lib/http";
import { useFilterControls } from "@/lib/useFilters";
import type { FilterOptions } from "@/lib/types";

const OPTIONS: FilterOptions = {
  originators: ["Sunnova", "SunPower"],
  oems: ["Enphase", "SolarEdge"],
  financial_accounts: ["FA-SN-001"],
  finance_types: ["Lease"],
  funds: ["TEP 8-A"],
  statuses: ["REPORTING"],
  windows: [{ value: "7", label: "Last 7 days" }],
};

const CATEGORIES = [
  {
    id: "originator",
    label: "Portfolio",
    available: true,
    reason: null,
    options: [
      { value: "Sunnova", label: "Sunnova", detail: "Residential book" },
      { value: "SunPower", label: "SunPower" },
    ],
  },
  {
    id: "oem",
    label: "OEM",
    available: true,
    reason: null,
    options: [
      { value: "Enphase", label: "Enphase" },
      { value: "SolarEdge", label: "SolarEdge" },
    ],
  },
  {
    id: "finance_type",
    label: "Finance Type",
    available: true,
    reason: null,
    options: [{ value: "Lease", label: "Lease" }],
  },
  {
    id: "geography",
    label: "Geography",
    available: false,
    reason: "Not Available. No validated state or ZIP list is returned by the current sources.",
    options: [],
  },
];

const calls: string[] = [];

function ModalHost() {
  const { openSystemId, closeSystem } = useApp();
  return <SystemDetailsModal systemId={openSystemId} onClose={closeSystem} />;
}

function Harness() {
  const { filters, onChange } = useFilterControls();
  const location = useLocation();
  return (
    <>
      <QueryBar filters={filters} options={OPTIONS} population="residential" onChange={onChange} />
      <ModalHost />
      <output aria-label="originator">{filters.originator}</output>
      <output aria-label="oem">{filters.oem}</output>
      <output aria-label="finance">{filters.finance_type}</output>
      <output aria-label="location">{`${location.pathname}${location.search}`}</output>
    </>
  );
}

describe("QueryBar", () => {
  beforeEach(() => {
    calls.length = 0;
    clearGetCache();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("/api/filter-options")) {
          return new Response(JSON.stringify({ categories: CATEGORIES }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/api/search")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  system_id: "SYS-SN-001",
                  originator: "Sunnova",
                  oem: "Enphase",
                  fleet_type: "Residential",
                  reporting_status: "REPORTING",
                },
              ],
              grains: [{ grain: "Commercial", status: "unavailable", reason: "Not Available. Commercial sites were not queried." }],
              loaded_fleet: false,
              limit: 8,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
  });

  afterEach(() => {
    clearGetCache();
    vi.unstubAllGlobals();
  });

  it("opens filter categories without page navigation and applies OR selections", async () => {
    render(
      <MemoryRouter initialEntries={["/?window=30"]}>
        <AppProvider>
          <Harness />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: /filters/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.queryByText("Pages")).not.toBeInTheDocument();
    expect(await screen.findByRole("option", { name: /Portfolio/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Geography/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /^OEM/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Enphase" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "SolarEdge" }));
    fireEvent.click(screen.getByRole("option", { name: /Finance Type/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Lease" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply Filters" }));
    expect(screen.getByLabelText("oem").textContent).toBe(`Enphase${MULTI_SEP}SolarEdge`);
    expect(screen.getByLabelText("finance").textContent).toBe("Lease");
    expect(screen.queryByRole("dialog", { name: "Advanced filters" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "SYS-SN" } });
    expect(screen.getByLabelText("oem").textContent).toBe(`Enphase${MULTI_SEP}SolarEdge`);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear All" }));
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(screen.getByLabelText("oem").textContent).toBe("");
    expect(screen.getByLabelText("finance").textContent).toBe("");
    expect(screen.getByLabelText("location").textContent).toContain("window=30");
    expect(screen.getByLabelText("location").textContent).not.toContain("oem=");
  });

  it("searches a limited server page and opens that record in System Explorer", async () => {
    render(
      <MemoryRouter>
        <AppProvider>
          <Harness />
        </AppProvider>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "SYS-SN" } });
    expect(await screen.findByRole("option", { name: /SYS-SN-001/ })).toBeInTheDocument();
    const results = screen.getByRole("listbox", { name: "Search results" });
    expect(within(results).getByText(/Portfolio Sunnova/)).toBeInTheDocument();
    expect(within(results).getByText(/OEM Enphase/)).toBeInTheDocument();
    expect(within(results).getByText(/Residential/)).toBeInTheDocument();
    expect(screen.getByText(/Commercial sites were not queried/)).toBeInTheDocument();
    expect(screen.queryByText("Pages")).not.toBeInTheDocument();
    const searchCall = calls.find((url) => url.includes("/api/search"));
    expect(searchCall).toBeTruthy();
    expect(searchCall).toContain("limit=8");
    expect(calls.some((url) => url.includes("/api/systems"))).toBe(false);
    const before = screen.getByLabelText("location").textContent;
    fireEvent.click(screen.getByRole("option", { name: /SYS-SN-001/ }));
    expect(await screen.findByRole("dialog", { name: "SYS-SN-001" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy ID" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open in System Explorer" })).toBeInTheDocument();
    expect(screen.getByLabelText("location").textContent).toBe(before);
    expect(screen.getByLabelText("location").textContent).not.toContain("/explorer");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("location").textContent).toBe(before);
  });

  it("opens the pictured categories from the search field and keeps typing in that field", async () => {
    render(
      <MemoryRouter initialEntries={["/?finance_type=Lease"]}>
        <AppProvider>
          <Harness />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("finance").textContent).toBe("Lease");
    expect(screen.queryByRole("button", { name: /filters/i })).not.toBeInTheDocument();
    const search = screen.getByRole("combobox");
    fireEvent.focus(search);
    let categories = await screen.findByRole("listbox", { name: "Filter categories" });
    expect(screen.getByText("Filter categories")).toBeInTheDocument();
    const titles = ["Portfolio", "Fleet Type", "OEM", "Finance Type", "Reporting Status", "Mapping Status", "Recovery Type", "Fund", "Geography"];
    const options = within(categories).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringMatching(/Portfolio\s*All, Sunnova, SunPower, GoodLeap, PosiGen/),
      expect.stringMatching(/Fleet Type\s*All, Residential, Commercial/),
      expect.stringMatching(/OEM\s*Enphase, SolarEdge, Tesla, Locus, Generac/),
      expect.stringMatching(/Finance Type\s*Lease, PPA, Loan/),
      expect.stringMatching(/Reporting Status\s*Reporting, Missing, Pipeline Gap, Unknown/),
      expect.stringMatching(/Mapping Status\s*Mapped, Unmapped/),
      expect.stringMatching(/Recovery Type\s*Backend Fix, Remote Recovery, Truck Roll Candidate, Investigation/),
      expect.stringMatching(/Fund\s*Available financial funds/),
      expect.stringMatching(/Geography\s*State, ZIP Code/),
    ]);
    expect(options).toHaveLength(titles.length);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Advanced filters" })).not.toBeInTheDocument();
    expect(search).toHaveFocus();

    fireEvent.click(search);
    categories = await screen.findByRole("listbox", { name: "Filter categories" });
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Portfolio/ }));
    expect(screen.getByRole("checkbox", { name: "All" })).toBeInTheDocument();
    for (const name of ["Sunnova", "SunPower", "GoodLeap", "PosiGen"]) {
      expect(screen.getByRole("checkbox", { name: name })).toBeInTheDocument();
    }
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /^OEM/ }));
    expect(screen.getByRole("heading", { name: "OEM" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Enphase" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Tesla" })).toBeInTheDocument();
    expect(within(categories).queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.mouseLeave(within(categories).getByRole("option", { name: /^OEM/ }));
    expect(screen.getByRole("checkbox", { name: "Enphase" })).toBeInTheDocument();

    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Mapping Status/ }));
    expect(screen.getByRole("heading", { name: "Mapping Status" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Mapped" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Unmapped" })).toBeInTheDocument();
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Geography/ }));
    expect(within(categories).getByRole("option", { name: /Geography/ })).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("No geography values are loaded yet.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /California|90210/ })).not.toBeInTheDocument();

    fireEvent.focus(within(categories).getByRole("option", { name: /Finance Type/ }));
    expect(screen.getByRole("checkbox", { name: "Lease" })).toBeInTheDocument();
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /^OEM/ }));
    expect(screen.getByRole("heading", { name: "OEM" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Enphase" }));
    expect(screen.getByLabelText("oem").textContent).toBe("");
    expect(screen.getByLabelText("finance").textContent).toBe("Lease");
    fireEvent.click(screen.getByRole("button", { name: "Apply Filters" }));
    expect(screen.getByLabelText("oem").textContent).toBe("Enphase");
    expect(screen.getByLabelText("finance").textContent).toBe("Lease");
    expect(screen.getByLabelText("originator").textContent).toBe("");
    expect(screen.queryByRole("dialog", { name: "Advanced filters" })).not.toBeInTheDocument();

    fireEvent.click(search);
    fireEvent.mouseEnter(within(await screen.findByRole("listbox", { name: "Filter categories" })).getByRole("option", { name: /^OEM/ }));
    expect(await screen.findByRole("checkbox", { name: "Enphase" })).toBeChecked();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "SYS-SN" } });
    expect(await screen.findByRole("option", { name: /SYS-SN-001/ })).toBeInTheDocument();
    expect(screen.getByRole("listbox", { name: "Filter matches" })).toHaveTextContent("No matching options");
    expect(screen.queryByRole("dialog", { name: "Advanced filters" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    expect(await screen.findByRole("dialog", { name: "Advanced filters" })).toBeInTheDocument();
    const searchCall = calls.find((url) => url.includes("/api/search"));
    expect(searchCall).toContain("limit=8");
    expect(searchCall).toContain("q=SYS-SN");
    expect(searchCall).toContain("finance_type=Lease");
    expect(calls.some((url) => url.includes("/api/systems"))).toBe(false);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Advanced filters" })).not.toBeInTheDocument();
    expect(screen.queryByRole("listbox", { name: "Search results" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("shows catalog portfolio and fleet type when filter options do not load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("/api/filter-options")) return new Response("missing", { status: 404 });
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    render(
      <MemoryRouter>
        <AppProvider>
          <Harness />
        </AppProvider>
      </MemoryRouter>,
    );
    const search = screen.getByRole("combobox");
    fireEvent.focus(search);
    const categories = await screen.findByRole("listbox", { name: "Filter categories" });
    expect(screen.queryByText("Filter options are Not Available.")).not.toBeInTheDocument();
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Portfolio/ }));
    expect(screen.getByRole("checkbox", { name: "All" })).toBeInTheDocument();
    for (const name of ["Sunnova", "SunPower", "GoodLeap", "PosiGen"]) {
      expect(screen.getByRole("checkbox", { name: name })).toBeInTheDocument();
    }
    fireEvent.focus(within(categories).getByRole("option", { name: /Fleet Type/ }));
    expect(screen.getByRole("checkbox", { name: "Residential" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Commercial" })).toBeInTheDocument();
    const oem = within(categories).getByRole("option", { name: /^OEM/ });
    expect(oem).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.mouseEnter(oem);
    expect(screen.getByRole("checkbox", { name: "Enphase" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Tesla" })).toBeInTheDocument();
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Geography/ }));
    expect(screen.getByText("No geography values are loaded yet.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Filter options are Not Available.")).not.toBeInTheDocument();
  });

  it("keeps portfolio and fleet type enabled when the loaded list disables every category", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo) => {
        const url = String(input);
        if (!url.includes("/api/filter-options")) {
          return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(
          JSON.stringify({
            categories: [
              { id: "originator", label: "Portfolio", available: false, reason: "Select one portfolio. Values are not combined across books.", options: [] },
              { id: "oem", label: "OEM", available: false, reason: "Select one portfolio. Values are not combined across books.", options: [] },
              { id: "fleet_type", label: "Fleet Type", available: false, reason: "Select one portfolio. Values are not combined across books.", options: [] },
              { id: "geography", label: "Geography", available: false, reason: "Not Available. No validated state or ZIP list is returned by the current sources.", options: [] },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    render(
      <MemoryRouter>
        <AppProvider>
          <Harness />
        </AppProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("combobox"));
    const categories = await screen.findByRole("listbox", { name: "Filter categories" });
    expect(within(categories).getByRole("option", { name: /Geography/ })).toHaveTextContent("State, ZIP Code");
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Portfolio/ }));
    expect(screen.getByRole("checkbox", { name: /PosiGen/ })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /GoodLeap/ })).toBeInTheDocument();
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Fleet Type/ }));
    expect(screen.getByRole("checkbox", { name: "Residential" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Commercial" })).toBeInTheDocument();
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /Geography/ }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByText("No geography values are loaded yet.")).toBeInTheDocument();
    expect(screen.queryByText("Filter options are Not Available.")).not.toBeInTheDocument();
  });

  it("searches every category option and applies the selected filter", async () => {
    render(
      <MemoryRouter>
        <AppProvider>
          <Harness />
        </AppProvider>
      </MemoryRouter>,
    );
    const search = screen.getByRole("combobox");
    fireEvent.focus(search);
    const categories = await screen.findByRole("listbox", { name: "Filter categories" });
    for (const name of ["OEM", "Finance Type", "Reporting Status", "Mapping Status", "Recovery Type", "Fund", "Geography"]) {
      expect(within(categories).getByRole("option", { name: new RegExp(name) })).not.toHaveAttribute("aria-disabled", "true");
    }
    fireEvent.mouseEnter(within(categories).getByRole("option", { name: /^OEM/ }));
    expect(screen.getByRole("checkbox", { name: "Enphase" })).toBeEnabled();
    fireEvent.change(search, { target: { value: "enphase" } });
    const matches = await screen.findByRole("listbox", { name: "Filter matches" });
    expect(within(matches).getByRole("group", { name: "OEM" })).toBeInTheDocument();
    expect(within(matches).getByRole("option", { name: "Enphase" })).toBeInTheDocument();
    expect(within(matches).queryByRole("group", { name: "Portfolio" })).not.toBeInTheDocument();
    expect(within(matches).queryByRole("group", { name: "Finance Type" })).not.toBeInTheDocument();
    expect(within(matches).queryByRole("group", { name: "Fund" })).not.toBeInTheDocument();
    expect(within(matches).queryByRole("group", { name: "Geography" })).not.toBeInTheDocument();
    fireEvent.click(within(matches).getByRole("option", { name: "Enphase" }));
    expect(screen.getByLabelText("oem").textContent).toBe("Enphase");
    expect(screen.getByLabelText("location").textContent).not.toContain("/explorer");

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "sunpower" } });
    const portfolioMatches = await screen.findByRole("listbox", { name: "Filter matches" });
    expect(within(portfolioMatches).getByRole("group", { name: "Portfolio" })).toBeInTheDocument();
    fireEvent.click(within(portfolioMatches).getByRole("option", { name: "SunPower" }));
    expect(screen.getByLabelText("originator").textContent).toBe("SunPower");
    expect(screen.getByLabelText("location").textContent).not.toContain("/explorer");

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zip" } });
    const emptyGeo = await screen.findByRole("listbox", { name: "Filter matches" });
    expect(emptyGeo).toHaveTextContent("No matching options");
    expect(within(emptyGeo).queryByRole("option", { name: /California|90210|TEP/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "tep" } });
    const funds = await screen.findByRole("listbox", { name: "Filter matches" });
    expect(within(funds).getByRole("group", { name: "Fund" })).toBeInTheDocument();
    expect(within(funds).getByRole("option", { name: "TEP 8-A" })).toBeInTheDocument();
    expect(within(funds).queryByRole("option", { name: /Alpha Fund|California/ })).not.toBeInTheDocument();
  });
});
