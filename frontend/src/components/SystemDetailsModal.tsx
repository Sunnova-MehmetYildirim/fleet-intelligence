import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { StatusChip } from "@/components/StatusChip";
import { formatDay } from "@/lib/format";
import { apiFetch } from "@/lib/http";

type Field = {
  label: string;
  value: string | null;
  status: "available" | "not_available";
  reason: string | null;
};

type SourceRow = {
  name: string;
  status: "available" | "not_available";
  state?: string;
  detail: string;
};

type Stage = { status?: string; state?: string; detail?: string };

type Sections = {
  system_information?: { status: string; reason: string | null; fields: Field[] };
  portfolio?: { status: string; reason?: string | null; fields: Field[] };
  financial?: { status: string; reason?: string | null; fields: Field[] };
  telemetry_pipeline?: {
    status: string;
    reason?: string | null;
    reporting_status?: string | null;
    status_reason?: string | null;
    downstream?: Stage;
    pipeline_gap?: { status: string; value?: boolean; detail: string };
  };
  upstream_downstream?: { status: string; reason?: string | null; upstream?: Stage; downstream?: Stage };
  last_measurement?: {
    status: string;
    last_measurement_on: string | null;
    measurement_reason: string | null;
    last_ingested_on: string | null;
    ingestion_status: string;
    ingestion_reason: string | null;
  };
  mapping_status?: { status: string; reason?: string | null; value?: string | null; detail?: string | null };
  historical_reporting?: { status: string; reason: string; series: null };
  diagnostic_evidence?: { status: string; reason: string; evidence: null };
  recovery_recommendation?: { status: string; reason: string; recommendation: null };
  data_sources?: { status: string; reason: string | null; sources: SourceRow[] };
};

type DetailBody = {
  found?: boolean;
  detail_message?: string | null;
  sections?: Sections;
};

const SECTION_ORDER: { key: keyof Sections; title: string }[] = [
  { key: "system_information", title: "System Information" },
  { key: "portfolio", title: "Portfolio, OEM, and Fleet Type" },
  { key: "financial", title: "Financial Account, Finance Type, and Fund" },
  { key: "telemetry_pipeline", title: "Telemetry Pipeline Status" },
  { key: "upstream_downstream", title: "Upstream and Downstream Reporting Status" },
  { key: "last_measurement", title: "Last Measurement and Last Ingestion" },
  { key: "mapping_status", title: "Mapping Status" },
  { key: "historical_reporting", title: "Historical Reporting Activity" },
  { key: "diagnostic_evidence", title: "Diagnostic Evidence" },
  { key: "recovery_recommendation", title: "Recovery Recommendation" },
  { key: "data_sources", title: "Data Sources and Validation Status" },
];

function asNotAvailable(text: string | null | undefined): string {
  const value = (text || "").trim();
  if (!value) return "Not Available.";
  if (value.toLowerCase().startsWith("not available")) return value;
  return `Not Available. ${value}`;
}

function detailUrl(id: string, params: URLSearchParams): string {
  const query = new URLSearchParams();
  const window = params.get("window");
  const start = params.get("window_start");
  const end = params.get("window_end");
  if (window === "custom" && start && end) {
    query.set("window_start", start);
    query.set("window_end", end);
  } else if (window === "book") {
    query.set("use_book_windows", "true");
  } else if (window && window !== "24h" && window !== "custom") {
    query.set("window_days", window);
  } else {
    query.set("window_days", "7");
  }
  return `/api/systems/${encodeURIComponent(id)}?${query.toString()}`;
}

function fieldLine(field: Field): string {
  if (field.status !== "available" || !field.value) return `${field.label}: ${asNotAvailable(field.reason)}`;
  return `${field.label}: ${field.value}`;
}

function sectionText(title: string, body: string): string {
  return `${title}\n${body}`;
}

export function SystemDetailsModal({
  systemId,
  onClose,
}: {
  systemId: string | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const panelRef = useRef<HTMLElement>(null);
  const [body, setBody] = useState<DetailBody | null>(null);
  const [phase, setPhase] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const requestUrl = systemId ? detailUrl(systemId, params) : "";

  useEffect(() => {
    if (!systemId) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [systemId, onClose]);

  useEffect(() => {
    if (!systemId) return;
    panelRef.current?.focus();
  }, [systemId]);

  useEffect(() => {
    if (!requestUrl) {
      setBody(null);
      setPhase("idle");
      setCopyMessage(null);
      return;
    }
    let cancelled = false;
    setPhase("loading");
    setBody(null);
    setCopyMessage(null);
    apiFetch(requestUrl)
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<DetailBody>;
      })
      .then((payload) => {
        if (!cancelled) {
          setBody(payload);
          setPhase("ready");
        }
      })
      .catch(() => {
        if (!cancelled) setPhase("error");
      });
    return () => {
      cancelled = true;
    };
  }, [requestUrl]);

  if (!systemId) return null;

  function openExplorer() {
    const next = new URLSearchParams(params);
    next.set("q", systemId || "");
    next.delete("page");
    navigate({ pathname: "/explorer", search: next.toString() });
  }

  async function copyText(text: string, success: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard");
      await navigator.clipboard.writeText(text);
      setCopyMessage(success);
    } catch {
      setCopyMessage("Copy failed");
    }
  }

  const sections = body?.sections;
  const lines = sections ? visibleLines(systemId, sections) : [];

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <button type="button" aria-label="Close record details" className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-details-title"
        tabIndex={-1}
        className="relative flex max-h-[min(40rem,calc(100vh-2rem))] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-white shadow-2xl outline-none dark:bg-[var(--card)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">System Details</p>
            <h2 id="record-details-title" className="truncate text-lg font-semibold text-[var(--text)]">{systemId}</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-md border border-[var(--line)] px-2 py-1 text-sm text-[var(--muted)]">
            Close
          </button>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-[var(--line)] px-4 py-2">
          <button type="button" onClick={() => void copyText(systemId, "Copied")} className="rounded-md border border-[var(--line)] px-2 py-1 text-[13px] text-[var(--text)] hover:border-[var(--green)]">
            Copy ID
          </button>
          <button
            type="button"
            onClick={() => void copyText(lines.join("\n\n"), "Details copied")}
            className="rounded-md border border-[var(--line)] px-2 py-1 text-[13px] text-[var(--text)] hover:border-[var(--green)]"
          >
            Copy Details
          </button>
          <button type="button" onClick={openExplorer} className="rounded-md border border-[var(--green)] px-2 py-1 text-[13px] font-medium text-[var(--green)]">
            Open in System Explorer
          </button>
          {copyMessage ? <span role="status" className="self-center text-[13px] text-[var(--muted)]">{copyMessage}</span> : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {phase === "loading" ? <p className="px-4 py-6 text-sm text-[var(--muted)]">Loading record…</p> : null}
          {phase === "error" ? <p className="px-4 py-6 text-sm text-rose-700">Record details could not be loaded.</p> : null}
          {phase === "ready" && !sections ? (
            <p className="px-4 py-6 text-sm text-[var(--muted)]">{asNotAvailable(body?.detail_message)}</p>
          ) : null}
          {phase === "ready" && sections ? (
            <div>
              {SECTION_ORDER.map((section) => (
                <section key={section.key} className="border-b border-[var(--line)] px-4 py-3" aria-label={section.title}>
                  <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">{section.title}</h3>
                  <div className="mt-2 text-sm text-[var(--text)]">
                    <SectionBody name={section.key} sections={sections} />
                  </div>
                </section>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function visibleLines(systemId: string, sections: Sections): string[] {
  return [
    `System Details: ${systemId}`,
    ...SECTION_ORDER.map((section) => sectionText(section.title, plainSection(section.key, sections))),
  ];
}

function plainSection(name: keyof Sections, sections: Sections): string {
  if (name === "system_information" || name === "portfolio" || name === "financial") {
    const block = sections[name];
    if (!block || block.status !== "available" || !block.fields?.length) return asNotAvailable(block?.reason);
    return block.fields.map(fieldLine).join("\n");
  }
  if (name === "historical_reporting") return asNotAvailable(sections.historical_reporting?.reason);
  if (name === "diagnostic_evidence") return asNotAvailable(sections.diagnostic_evidence?.reason);
  if (name === "recovery_recommendation") return asNotAvailable(sections.recovery_recommendation?.reason);
  if (name === "mapping_status") {
    const block = sections.mapping_status;
    if (!block || block.status !== "available" || !block.value) return asNotAvailable(block?.reason || block?.detail);
    return `${block.value}. ${block.detail || ""}`.trim();
  }
  if (name === "last_measurement") {
    const block = sections.last_measurement;
    if (!block) return "Not Available.";
    const measured = block.last_measurement_on ? formatDay(block.last_measurement_on) : asNotAvailable(block.measurement_reason);
    const ingested = block.ingestion_status === "available" && block.last_ingested_on ? formatDay(block.last_ingested_on) : asNotAvailable(block.ingestion_reason);
    return `Last measurement: ${measured}\nLast ingestion: ${ingested}`;
  }
  if (name === "telemetry_pipeline") {
    const block = sections.telemetry_pipeline;
    if (!block || block.status !== "available") return asNotAvailable(block?.reason);
    return [
      block.reporting_status || "Not Available. Reporting status was not on this record.",
      block.status_reason || "",
      `Downstream: ${block.downstream?.status === "available" ? block.downstream.detail : asNotAvailable(block.downstream?.detail)}`,
      `Pipeline gap: ${block.pipeline_gap?.status === "available" ? block.pipeline_gap.detail : asNotAvailable(block.pipeline_gap?.detail)}`,
    ].filter(Boolean).join("\n");
  }
  if (name === "upstream_downstream") {
    const block = sections.upstream_downstream;
    if (!block || block.status !== "available") return asNotAvailable(block?.reason);
    const upstream = block.upstream?.status === "available" ? block.upstream.detail : asNotAvailable(block.upstream?.detail);
    const downstream = block.downstream?.status === "available" ? block.downstream.detail : asNotAvailable(block.downstream?.detail);
    return `Upstream: ${upstream}\nDownstream: ${downstream}`;
  }
  const sources = sections.data_sources;
  if (!sources || sources.status !== "available" || sources.sources.length === 0) return asNotAvailable(sources?.reason);
  return sources.sources.map((source) => `${source.name}: ${source.status === "available" ? source.detail : asNotAvailable(source.detail)}`).join("\n");
}

function FieldList({ fields, empty }: { fields: Field[] | undefined; empty: string }) {
  if (!fields?.length) return <p className="text-[var(--muted)]">{empty}</p>;
  return (
    <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {fields.map((field) => (
        <div key={field.label}>
          <dt className="text-xs text-[var(--muted)]">{field.label}</dt>
          <dd className="font-medium">
            {field.status !== "available" || !field.value ? (
              <span className="font-normal text-[var(--muted)]">{asNotAvailable(field.reason)}</span>
            ) : (
              field.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SectionBody({ name, sections }: { name: keyof Sections; sections: Sections }) {
  if (name === "system_information" || name === "portfolio" || name === "financial") {
    const block = sections[name];
    if (!block || block.status !== "available") return <p className="text-[var(--muted)]">{asNotAvailable(block?.reason)}</p>;
    return <FieldList fields={block.fields} empty="Not Available." />;
  }
  if (name === "telemetry_pipeline") {
    const block = sections.telemetry_pipeline;
    if (!block || block.status !== "available") return <p className="text-[var(--muted)]">{asNotAvailable(block?.reason)}</p>;
    return (
      <div className="space-y-2">
        {block.reporting_status ? <StatusChip status={block.reporting_status} /> : <p className="text-[var(--muted)]">Not Available. Reporting status was not on this record.</p>}
        {block.status_reason ? <p>{block.status_reason}</p> : null}
        <p className="text-[var(--muted)]">
          <span className="font-medium text-[var(--text)]">Downstream. </span>
          {block.downstream?.status === "available" ? block.downstream.detail : asNotAvailable(block.downstream?.detail)}
        </p>
        <p className="text-[var(--muted)]">
          <span className="font-medium text-[var(--text)]">Pipeline gap. </span>
          {block.pipeline_gap?.status === "available" ? block.pipeline_gap.detail : asNotAvailable(block.pipeline_gap?.detail)}
        </p>
      </div>
    );
  }
  if (name === "upstream_downstream") {
    const block = sections.upstream_downstream;
    if (!block || block.status !== "available") return <p className="text-[var(--muted)]">{asNotAvailable(block?.reason)}</p>;
    return (
      <div className="space-y-2">
        <p className="text-[var(--muted)]">
          <span className="font-medium text-[var(--text)]">Upstream. </span>
          {block.upstream?.status === "available" ? block.upstream.detail : asNotAvailable(block.upstream?.detail)}
        </p>
        <p className="text-[var(--muted)]">
          <span className="font-medium text-[var(--text)]">Downstream. </span>
          {block.downstream?.status === "available" ? block.downstream.detail : asNotAvailable(block.downstream?.detail)}
        </p>
      </div>
    );
  }
  if (name === "historical_reporting") return <p className="text-[var(--muted)]">{asNotAvailable(sections.historical_reporting?.reason)}</p>;
  if (name === "last_measurement") {
    const block = sections.last_measurement;
    if (!block) return <p className="text-[var(--muted)]">Not Available.</p>;
    return (
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <div className="text-xs text-[var(--muted)]">Last measurement</div>
          <div className="font-medium">{block.last_measurement_on ? formatDay(block.last_measurement_on) : asNotAvailable(block.measurement_reason)}</div>
        </div>
        <div>
          <div className="text-xs text-[var(--muted)]">Last ingestion</div>
          <div className="font-medium">{block.ingestion_status === "available" && block.last_ingested_on ? formatDay(block.last_ingested_on) : asNotAvailable(block.ingestion_reason)}</div>
        </div>
      </div>
    );
  }
  if (name === "mapping_status") {
    const block = sections.mapping_status;
    if (!block || block.status !== "available" || !block.value) return <p className="text-[var(--muted)]">{asNotAvailable(block?.reason || block?.detail)}</p>;
    return (
      <div>
        <p className="font-medium">{block.value}</p>
        {block.detail ? <p className="text-[var(--muted)]">{block.detail}</p> : null}
      </div>
    );
  }
  if (name === "diagnostic_evidence") return <p className="text-[var(--muted)]">{asNotAvailable(sections.diagnostic_evidence?.reason)}</p>;
  if (name === "recovery_recommendation") return <p className="text-[var(--muted)]">{asNotAvailable(sections.recovery_recommendation?.reason)}</p>;
  const sources = sections.data_sources;
  if (!sources || sources.status !== "available" || sources.sources.length === 0) {
    return <p className="text-[var(--muted)]">{asNotAvailable(sources?.reason)}</p>;
  }
  return (
    <ul className="space-y-2">
      {sources.sources.map((source) => (
        <li key={source.name} className="rounded-md border border-[var(--line)] px-2 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{source.name}</span>
            <span className="text-xs text-[var(--muted)]">{source.status === "available" ? source.state : "Not Available"}</span>
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">{source.status === "available" ? source.detail : asNotAvailable(source.detail)}</p>
        </li>
      ))}
    </ul>
  );
}
