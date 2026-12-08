import { useState } from "react";
import { UserMenu } from "@/components/UserMenu";
import { PortfolioNote, PortfolioSelector } from "@/components/PortfolioSelector";
import { ReportingPeriodControl } from "@/components/PageHeader";
import { useApi } from "@/lib/api";
import { portfolioLabel, singlePortfolio } from "@/lib/portfolios";
import { useFilterControls } from "@/lib/useFilters";

type SourceStage = { stage: string; object: string; applicability: string; state_in_mock: string };
type SourceBook = { originator: string; population: string; grain: string; identity: string; stages: SourceStage[] };
type Payload = {
  data_mode: string;
  sources: SourceBook[];
  checklist: { item: string; status: string; detail: string }[];
  open_questions: string[];
  sql: { file: string; originator: string; executed: boolean; unverified: boolean }[];
};

export function SourcesPage() {
  const { data, error } = useApi<Payload>("/api/sources");
  const { filters } = useFilterControls();
  const selected = singlePortfolio(filters.originator);
  const [q, setQ] = useState("");
  const books = (data?.sources || []).filter((book) => {
    const matchesQuery = `${book.originator} ${book.population}`.toLowerCase().includes(q.toLowerCase());
    if (!matchesQuery) return false;
    if (!selected) return true;
    return book.originator === selected;
  });

  return (
    <div className="space-y-2">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-[var(--text)]">Data Sources</h1>
          <p data-testid="active-portfolio" className="text-[13px] text-[var(--muted)]">{portfolioLabel(filters.originator)}</p>
          <p className="mt-0.5 max-w-3xl text-[15px] text-[var(--muted)]">
            Object names come from the discovery notes. SQL files under the app catalog are not executed by this page.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PortfolioSelector />
          <ReportingPeriodControl />
          <UserMenu />
        </div>
      </header>
      <PortfolioNote />
      <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search books" className="h-9 w-72 rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 text-sm" />
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      {selected && books.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">Not Available. {selected} has no source record on this page.</p>
      ) : null}
      <div className="grid gap-2">
        {books.map((book) => (
          <article key={book.originator} className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold">{book.originator}</h2>
              <span className="text-xs text-[var(--muted)]">{book.population}</span>
            </div>
            <p className="mt-1 text-sm">{book.grain}</p>
            <p className="text-xs text-[var(--muted)]">{book.identity}</p>
            <table className="mt-2 w-full text-left text-[15px]">
              <thead className="text-[13px] text-[var(--text)]">
                <tr>
                  <th className="py-1 font-bold">Stage</th>
                  <th className="py-1 font-bold">Object</th>
                  <th className="py-1 font-bold">Applicability</th>
                  <th className="py-1 font-bold">Notes</th>
                </tr>
              </thead>
              <tbody>
                {book.stages.map((stage) => (
                  <tr key={stage.stage} className="border-t border-[var(--line)]">
                    <td className="py-1 pr-2 font-medium">{stage.stage}</td>
                    <td className="pr-2">{stage.object}</td>
                    <td className="pr-2">{stage.applicability}</td>
                    <td>{stage.state_in_mock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        ))}
      </div>
      <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
        <h2 className="text-base font-semibold">Pre-live checklist</h2>
        <ul className="mt-3 space-y-3">
          {(data?.checklist || []).map((item) => (
            <li key={item.item}>
              <div className="text-sm font-medium">{item.item} · {item.status}</div>
              <p className="text-xs text-[var(--muted)]">{item.detail}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
        <h2 className="text-base font-semibold">Unverified SQL files</h2>
        <ul className="mt-2 text-sm">
          {(data?.sql || []).map((file) => (
            <li key={file.file}>{file.file} · executed {String(file.executed)} · unverified banner {String(file.unverified)}</li>
          ))}
        </ul>
      </section>
      <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
        <h2 className="text-base font-semibold">Open questions</h2>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-[var(--muted)]">
          {(data?.open_questions || []).map((question) => <li key={question}>{question}</li>)}
        </ol>
      </section>
    </div>
  );
}
