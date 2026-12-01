import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { StatusChip } from "@/components/StatusChip";
import { formatDay } from "@/lib/format";
import { apiFetch } from "@/lib/http";
import type { SystemRow } from "@/lib/types";

const STAGE_CLASS: Record<string, string> = {
  PRESENT: "text-emerald-700",
  ABSENT: "text-rose-700",
  UNKNOWN: "text-amber-700",
  NOT_APPLICABLE: "text-slate-500",
};

export function SystemDrawer({
  systemId,
  onClose,
}: {
  systemId: string | null;
  onClose: () => void;
}) {
  const [params] = useSearchParams();
  const [row, setRow] = useState<SystemRow | null>(null);
  const [detailMessage, setDetailMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!systemId) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [systemId, onClose]);

  useEffect(() => {
    if (!systemId) {
      setRow(null);
      setDetailMessage(null);
      return;
    }
    let cancelled = false;
    const query = new URLSearchParams();
    const windowDays = params.get("window");
    if (windowDays && windowDays !== "book") query.set("window_days", windowDays);
    if (windowDays === "book") query.set("use_book_windows", "true");
    query.set("include_excluded", "true");
    apiFetch(`/api/systems/${encodeURIComponent(systemId)}?${query.toString()}`)
      .then((response) => response.json())
      .then((body) => {
        if (!cancelled) {
          setRow(body.system || null);
          setDetailMessage(body.detail_message || null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [systemId, params]);

  if (!systemId) return null;

  const stages: { name: string; state: string; evidence: string }[] = row
    ? [
        { name: "OEM map", ...row.oem_mapped },
        { name: "Input telemetry", ...row.source_reported },
        { name: "PDR share", ...row.in_pdr_share },
        { name: "Snowflake", ...row.in_snowflake_fact },
        { name: "SPEAR configured", ...row.spear_configured },
        { name: "SPEAR simulating", ...row.spear_simulating },
        { name: "Billing R", ...row.billing_r },
        ...row.extra_stages,
      ]
    : [];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`System ${systemId}`}
        className="flex max-h-[min(56rem,92vh)] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <h2 className="text-lg font-semibold">System {systemId}</h2>
          <button type="button" onClick={onClose} className="rounded-md border border-[var(--line)] px-2 py-1 text-sm text-[var(--muted)]">Close</button>
        </div>
        {!row ? <p className="px-4 py-6 text-sm text-[var(--muted)]">{detailMessage || "Loading…"}</p> : (
          <div className="space-y-4 overflow-y-auto px-4 py-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <StatusChip status={row.reporting_status} />
              {row.pipeline_gap ? <StatusChip status="PIPELINE_GAP" /> : null}
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800 ring-1 ring-amber-200">{row.population_label}</span>
              {!row.expected ? <span className="text-xs text-[var(--muted)]">Outside the denominator. {row.expected_reason}</span> : null}
            </div>
            <p>{row.status_reason}</p>
            {row.pipeline_gap ? <p className="text-orange-800 dark:text-orange-200">Pipeline gap: {row.pipeline_gap_detail}</p> : <p className="text-[var(--muted)]">No telemetry pipeline gap on the stage walk.</p>}
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <Item label="Originator" value={row.originator || "—"} />
              <Item label="OEM" value={`${row.oem_display}${row.oem_verified ? "" : " (unverified label)"}`} />
              <Item label="Financial account" value={row.financial_account_id || "—"} />
              <Item label="Contract" value={row.contract_number || "—"} />
              <Item label="Site" value={row.site_id || row.site_key || "—"} />
              <Item label="PID / OEM id" value={[row.pid, row.oem_id].filter(Boolean).join(" / ") || "—"} />
              <Item label="Finance type" value={row.finance_type ? `${row.finance_type}${row.finance_type_verified ? "" : " *"}` : "—"} />
              <Item label="Fund" value={row.fund ? `${row.fund}${row.fund_verified ? "" : " *"}` : "—"} />
              <Item label="Measurement" value={row.measurement_value == null ? row.measurement_state : String(row.measurement_value)} />
              <Item label="Window (days)" value={String(row.window_days)} />
            </dl>
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--line)] p-3">
              <div>
                <div className="text-xs text-[var(--muted)]">Last measurement</div>
                <div className="font-medium">{formatDay(row.last_measurement_on)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--muted)]">Last ingestion</div>
                <div className="font-medium">{formatDay(row.last_ingested_on)}</div>
              </div>
            </div>
            {row.decoy_as_of_date ? (
              <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                A stand-in for rolling AS_OF_DATE is {formatDay(row.decoy_as_of_date)}. It is not used. AS_OF_DATE is not last production.
              </p>
            ) : null}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Stages</h3>
              <ul className="mt-2 space-y-2">
                {stages.map((stage) => (
                  <li key={stage.name} className="rounded-lg border border-[var(--line)] p-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{stage.name}</span>
                      <span className={`text-xs font-medium ${STAGE_CLASS[stage.state] || ""}`}>{stage.state}</span>
                    </div>
                    <p className="mt-1 break-words text-xs text-[var(--muted)]">{stage.evidence}</p>
                  </li>
                ))}
              </ul>
            </div>
            {row.notes.length ? (
              <ul className="list-disc space-y-1 pl-4 text-xs text-[var(--muted)]">
                {row.notes.map((note) => <li key={note} className="break-words">{note}</li>)}
              </ul>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[var(--muted)]">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
