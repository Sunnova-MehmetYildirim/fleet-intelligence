import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppProvider, useApp } from "@/context";
import { useApi } from "@/lib/api";
import { clearGetCache } from "@/lib/http";

type Overview = {
  as_of?: string;
  reporting_period?: { start?: string; end?: string };
};

function Probe() {
  const { refresh } = useApp();
  const { data } = useApi<Overview>("/api/overview?originator=Sunnova");
  const windowLabel = data?.reporting_period?.start && data.reporting_period.end
    ? `${data.reporting_period.start} to ${data.reporting_period.end}`
    : data?.as_of || "";
  return (
    <>
      <button type="button" onClick={refresh}>Refresh snapshot</button>
      <span data-testid="window">{windowLabel}</span>
    </>
  );
}

describe("refresh", () => {
  beforeEach(() => {
    clearGetCache();
    vi.unstubAllGlobals();
  });

  it("requests a new overview and shows the window from that response", async () => {
    let gets = 0;
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo, init?: RequestInit) => {
      const method = (init?.method || "GET").toUpperCase();
      if (method === "POST") {
        return new Response(JSON.stringify({ data_mode: "live", refreshed: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      gets += 1;
      const body = gets === 1
        ? { as_of: "2026-11-27", system_id: "SYS-SN-001" }
        : { as_of: "2026-11-28", reporting_period: { start: "2026-11-22", end: "2026-11-28" } };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }));

    render(
      <AppProvider>
        <Probe />
      </AppProvider>,
    );

    expect(await screen.findByTestId("window")).toHaveTextContent("2026-11-27");
    fireEvent.click(screen.getByRole("button", { name: "Refresh snapshot" }));

    await waitFor(() => {
      expect(screen.getByTestId("window")).toHaveTextContent("2026-11-22 to 2026-11-28");
    });
    expect(gets).toBe(2);
    expect(screen.getByTestId("window").textContent).not.toContain("SYS-SN-001");
  });
});
