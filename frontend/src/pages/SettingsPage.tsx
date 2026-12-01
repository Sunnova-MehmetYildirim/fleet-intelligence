import { useEffect, useState } from "react";
import { UserMenu } from "@/components/UserMenu";
import { Button } from "@/components/ui/button";
import { useApp } from "@/context";
import { apiFetch } from "@/lib/http";

type Settings = {
  required_asset_status: string;
  require_open_account: boolean;
  require_posigen_placed_in_service: boolean;
  exclude_posigen_roof_prepaid: boolean;
  sunpower_owner_only: boolean;
  sunpower_required_owner: string;
  commercial_statuses: string[];
  originator_windows: Record<string, number>;
  commercial_window_days: number;
  default_window_days: number;
  provisional: boolean;
};

type SnowflakeStatus = {
  data_mode: string;
  connected: boolean;
  account: string | null;
  user: string | null;
  role: string | null;
  warehouse: string | null;
  authenticator: string | null;
  objects_visible: string[];
  last_success_at: string | null;
  last_error: string | null;
  last_query: string | null;
  refresh_seconds: number;
};

export function SettingsPage() {
  const { refresh } = useApp();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [probe, setProbe] = useState<string>("");
  const [snowflake, setSnowflake] = useState<SnowflakeStatus | null>(null);
  const [interval, setIntervalSeconds] = useState("0");
  const [message, setMessage] = useState("");

  function loadStatus() {
    apiFetch("/api/snowflake/status").then((response) => response.json()).then((body: SnowflakeStatus) => {
      setSnowflake(body);
      setIntervalSeconds(String(body.refresh_seconds ?? 0));
    });
  }

  useEffect(() => {
    apiFetch("/api/settings").then((response) => response.json()).then(setSettings);
    loadStatus();
  }, []);

  async function save() {
    if (!settings) return;
    const response = await apiFetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    setSettings(await response.json());
    setMessage("Provisional settings saved. Counts on other pages use them after refresh.");
    refresh();
  }

  async function reset() {
    const response = await apiFetch("/api/settings/reset", { method: "POST" });
    setSettings(await response.json());
    setMessage("Restored provisional defaults.");
    refresh();
  }

  async function runProbe() {
    setProbe("Probing…");
    const response = await apiFetch("/api/snowflake/probe", { method: "POST" });
    const body = await response.json();
    setProbe(`${body.mode}: ${body.message}`);
    loadStatus();
  }

  async function saveInterval() {
    const response = await apiFetch("/api/snowflake/refresh-interval", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seconds: Number(interval) || 0 }),
    });
    const body = await response.json();
    setIntervalSeconds(String(body.refresh_seconds ?? 0));
    setMessage(body.refresh_seconds ? `Automatic refresh every ${body.refresh_seconds} seconds.` : "Automatic refresh is off.");
  }

  if (!settings) {
    return (
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-[var(--muted)]">Loading settings…</p>
        <UserMenu />
      </div>
    );
  }

  return (
    <div className="max-w-5xl space-y-2">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">Provisional</span>
          <h1 className="mt-1 text-lg font-semibold text-[var(--text)]">Settings</h1>
          <p className="mt-0.5 text-[15px] text-[var(--muted)]">
            Eligibility and windows are not a signed-off business rule. The reporting-window filter on each page overrides the book defaults unless you pick Book defaults.
          </p>
        </div>
        <UserMenu />
      </header>
      <section className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
        <label className="block text-sm">
          Required asset status
          <input className="mt-1 h-9 w-full rounded-lg border border-[var(--line)] bg-transparent px-3" value={settings.required_asset_status} onChange={(event) => setSettings({ ...settings, required_asset_status: event.target.value })} />
        </label>
        <Check label="Also require account status Open" checked={settings.require_open_account} onChange={(checked) => setSettings({ ...settings, require_open_account: checked })} />
        <Check label="PosiGen requires a placed-in-service date" checked={settings.require_posigen_placed_in_service} onChange={(checked) => setSettings({ ...settings, require_posigen_placed_in_service: checked })} />
        <Check label="Exclude PosiGen roof rental and prepaid lease (Daylight rule)" checked={settings.exclude_posigen_roof_prepaid} onChange={(checked) => setSettings({ ...settings, exclude_posigen_roof_prepaid: checked })} />
        <Check label="SunPower only when asset owner is SunStrong Capital Holdings, LLC" checked={settings.sunpower_owner_only} onChange={(checked) => setSettings({ ...settings, sunpower_owner_only: checked })} />
        <label className="block text-sm">
          Commercial statuses included (provisional placeholders, comma-separated)
          <input
            className="mt-1 h-9 w-full rounded-lg border border-[var(--line)] bg-transparent px-3"
            value={settings.commercial_statuses.join(", ")}
            onChange={(event) => setSettings({ ...settings, commercial_statuses: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })}
          />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.entries(settings.originator_windows).map(([originator, days]) => (
            <label key={originator} className="text-sm">
              {originator} book window (days)
              <input
                type="number"
                className="mt-1 h-9 w-full rounded-lg border border-[var(--line)] bg-transparent px-3"
                value={days}
                onChange={(event) => setSettings({
                  ...settings,
                  originator_windows: { ...settings.originator_windows, [originator]: Number(event.target.value) },
                })}
              />
            </label>
          ))}
          <label className="text-sm">
            Commercial book window (days, real SLA is minutes)
            <input type="number" className="mt-1 h-9 w-full rounded-lg border border-[var(--line)] bg-transparent px-3" value={settings.commercial_window_days} onChange={(event) => setSettings({ ...settings, commercial_window_days: Number(event.target.value) })} />
          </label>
        </div>
        <div className="flex gap-2">
          <Button onClick={save}>Save</Button>
          <Button variant="outline" onClick={reset}>Restore defaults</Button>
        </div>
        {message ? <p className="text-sm text-[var(--green)]">{message}</p> : null}
      </section>
      <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
        <h2 className="text-base font-semibold">Snowflake</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Snowflake local sign-in uses its own Microsoft SSO or JWT. It is separate from Fleet Intelligence sign-in. A failed live query stays failed.
        </p>
        {snowflake ? (
          <dl className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
            <div>Mode <span className="font-medium">{snowflake.data_mode}</span></div>
            <div>Connected <span className="font-medium">{snowflake.connected ? "Yes" : "No"}</span></div>
            <div>Account <span className="font-medium">{snowflake.account || "—"}</span></div>
            <div>User <span className="font-medium">{snowflake.user || "—"}</span></div>
            <div>Role <span className="font-medium">{snowflake.role || "—"}</span></div>
            <div>Warehouse <span className="font-medium">{snowflake.warehouse || "—"}</span></div>
            <div>Last success <span className="font-medium">{snowflake.last_success_at || "—"}</span></div>
            <div>Last query <span className="font-medium">{snowflake.last_query || "—"}</span></div>
          </dl>
        ) : null}
        {snowflake?.last_error ? <p className="mt-2 text-sm text-rose-700">{snowflake.last_error}</p> : null}
        {snowflake?.objects_visible?.length ? (
          <p className="mt-2 text-xs text-[var(--muted)]">{snowflake.objects_visible.join(", ")}</p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm">
            Automatic refresh seconds
            <input className="mt-1 block h-9 w-40 rounded-lg border border-[var(--line)] bg-transparent px-3" value={interval} onChange={(event) => setIntervalSeconds(event.target.value)} />
          </label>
          <Button variant="outline" onClick={saveInterval}>Save interval</Button>
          <Button variant="outline" onClick={runProbe}>Test connection</Button>
          <Button variant="outline" onClick={refresh}>Refresh data</Button>
        </div>
        {probe ? <p className="mt-2 text-sm">{probe}</p> : null}
      </section>
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}
