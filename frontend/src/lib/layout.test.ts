import { layoutForWidth } from "@/lib/layout";
import { formatCount, formatLastUpdated, formatPercent, formatSnapshot } from "@/lib/format";
import { OEM_RATE_THRESHOLDS, oemRateTone } from "@/lib/oemRates";

describe("responsive layout", () => {
  it("uses a stacked layout below the desktop breakpoint", () => {
    expect(layoutForWidth(390)).toBe("stacked");
    expect(layoutForWidth(768)).toBe("stacked");
    expect(layoutForWidth(1023)).toBe("stacked");
  });

  it("uses the desktop layout at 1024 and above", () => {
    expect(layoutForWidth(1024)).toBe("desktop");
    expect(layoutForWidth(1440)).toBe("desktop");
  });
});

describe("formatters", () => {
  it("formats a reporting rate from a ratio", () => {
    expect(formatPercent(0.40425531914893614)).toBe("40.4%");
    expect(formatPercent(null)).toBe("Not Available");
    expect(formatPercent(0)).toBe("0.0%");
    expect(formatPercent(0.0002)).toBe("0.02%");
  });

  it("puts thousands separators on large counts", () => {
    expect(formatCount(212752)).toBe("212,752");
    expect(formatCount(77)).toBe("77");
  });

  it("colors OEM rates from the shared cutoffs", () => {
    expect(OEM_RATE_THRESHOLDS.greenMin).toBe(0.8);
    expect(OEM_RATE_THRESHOLDS.amberMin).toBe(0.5);
    expect(oemRateTone(0.8)).toBe("green");
    expect(oemRateTone(0.5)).toBe("amber");
    expect(oemRateTone(0.49)).toBe("red");
    expect(oemRateTone(null)).toBe("muted");
  });

  it("formats the mock snapshot in America/Chicago", () => {
    expect(formatSnapshot("2026-11-27T16:00:00-06:00")).toContain("CST");
    expect(formatSnapshot("2026-11-27T16:00:00-06:00")).toContain("2026");
  });

  it("formats a last-updated stamp as month, day, and 12-hour Chicago time", () => {
    expect(formatLastUpdated("2026-11-30T19:25:00Z")).toBe("Nov 30, 1:25 PM CST");
    expect(formatLastUpdated("2026-07-15T18:25:00Z")).toBe("Jul 15, 1:25 PM CDT");
  });
});
