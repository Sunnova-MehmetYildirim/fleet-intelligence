import { EMPTY_FILTERS, MULTI_SEP, emptyFilterMessage, filterConflict, originatorTerms, packTerms, readFilters, toQuery, unpackTerms, writeOriginatorParam } from "@/lib/filters";

describe("filter state", () => {
  it("stores one portfolio as a single param and does not repeat originator", () => {
    const params = new URLSearchParams("oem=Enphase&finance_type=Lease&window=30");
    writeOriginatorParam(params, packTerms(["SunPower", "GoodLeap"]));
    expect(params.getAll("originator")).toEqual(["SunPower"]);
    expect(params.get("originator")).toBe("SunPower");
    expect(params.get("oem")).toBe("Enphase");
    expect(params.get("finance_type")).toBe("Lease");
    expect(params.get("window")).toBe("30");
    expect(readFilters(params).originator).toBe("SunPower");
    expect(readFilters(params).oem).toBe("Enphase");
    writeOriginatorParam(params, "Sunnova");
    expect(params.getAll("originator")).toEqual(["Sunnova"]);
    expect(readFilters(params).originator).toBe("Sunnova");
    expect(readFilters(new URLSearchParams("originator=PosiGen&originator=GoodLeap")).originator).toBe("PosiGen");
    expect(readFilters(new URLSearchParams("originator=PosiGen,GoodLeap")).originator).toBe("PosiGen");
    const legacy = new URLSearchParams();
    legacy.set("originator", packTerms(["Sunnova", "SunPower"]));
    expect(originatorTerms(legacy)).toEqual(["Sunnova"]);
    const api = new URLSearchParams(toQuery({ ...EMPTY_FILTERS, originator: "SunPower" }, { population: "residential" }));
    expect(api.get("originator")).toBe("SunPower");
    expect(filterConflict({ ...EMPTY_FILTERS, originator: packTerms(["Sunnova", "SunPower"]) }, "residential", { rates: true, perBook: true })).toBeNull();
    expect(filterConflict({ ...EMPTY_FILTERS, originator: packTerms(["Sunnova", "SunPower"]) }, "residential", { rates: true })).toMatch(/not combined/);
  });

  it("packs several values for OR and keeps a single value unchanged", () => {
    expect(packTerms(["Enphase", "SolarEdge"])).toBe(`Enphase${MULTI_SEP}SolarEdge`);
    expect(unpackTerms("Lease")).toEqual(["Lease"]);
    expect(unpackTerms(packTerms(["Lease", "PPA"]))).toEqual(["Lease", "PPA"]);
  });

  it("blocks a commercial fleet type on a residential portfolio", () => {
    const message = filterConflict(
      { ...EMPTY_FILTERS, originator: "Sunnova", fleet_type: "commercial" },
      "residential",
      { rates: true },
    );
    expect(message).toMatch(/Commercial fleet type/);
    expect(filterConflict(EMPTY_FILTERS, "residential", { rates: true })).toBeNull();
  });

  it("uses the same filter parameters for the table and the CSV export", () => {
    const filters = {
      ...EMPTY_FILTERS,
      originator: "Sunnova",
      oem: packTerms(["Enphase", "SolarEdge"]),
      finance_type: "Lease",
    };
    const table = new URLSearchParams(toQuery(filters, { population: "residential", page: "1", page_size: "25" }));
    const csv = new URLSearchParams(toQuery(filters, { population: "residential" }));
    expect(csv.get("originator")).toBe(table.get("originator"));
    expect(csv.get("oem")).toBe(table.get("oem"));
    expect(csv.get("finance_type")).toBe("Lease");
    expect(csv.get("population")).toBe("residential");
  });

  it("names an empty filtered result", () => {
    expect(emptyFilterMessage(0, { ...EMPTY_FILTERS, oem: "Enphase" })).toBe("No records match these filters.");
    expect(emptyFilterMessage(0, EMPTY_FILTERS)).toBeNull();
    expect(emptyFilterMessage(3, { ...EMPTY_FILTERS, oem: "Enphase" })).toBeNull();
  });
});
