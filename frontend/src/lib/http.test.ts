import { apiFetch, clearGetCache } from "@/lib/http";

describe("apiFetch cache", () => {
  beforeEach(() => {
    clearGetCache();
    vi.unstubAllGlobals();
  });

  it("replays a successful GET until the cache is cleared", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ as_of: "2026-11-27", system_id: "SYS-SN-001" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await (await apiFetch("/api/overview?originator=Sunnova")).json();
    const second = await (await apiFetch("/api/overview?originator=Sunnova")).json();

    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requests again after clear instead of replaying the cached snapshot", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      const body = calls === 1
        ? { as_of: "2026-11-27", system_id: "SYS-SN-001" }
        : { as_of: "2026-11-28", reporting_period: { start: "2026-11-22", end: "2026-11-28" } };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const stale = await (await apiFetch("/api/overview?originator=Sunnova")).json();
    expect(stale.system_id).toBe("SYS-SN-001");
    clearGetCache();
    const fresh = await (await apiFetch("/api/overview?originator=Sunnova")).json();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(fresh)).not.toContain("SYS-SN-001");
    expect(fresh.reporting_period.end).toBe("2026-11-28");
  });
});
