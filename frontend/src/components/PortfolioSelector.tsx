import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useApp } from "@/context";
import { PORTFOLIO_CARDS, PORTFOLIO_LOGOS, portfolioLabel } from "@/lib/portfolios";
import { usePortfolioSelection } from "@/lib/usePortfolioSelection";
import { cn } from "@/lib/utils";

const tabClass = "inline-flex shrink-0 items-center rounded-lg border px-3 py-2 text-sm font-medium shadow-sm transition-colors";

export function PortfolioNote() {
  const { portfolioNote } = useApp();
  if (!portfolioNote) return null;
  return (
    <p role="status" data-testid="portfolio-note" className="mt-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      {portfolioNote}
    </p>
  );
}

export function PortfolioSelector() {
  const { portfolioId, selectPortfolio } = usePortfolioSelection();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const options = [{ id: "", label: "All Portfolios" }, ...PORTFOLIO_CARDS.map((item) => ({ id: item.id, label: item.label }))];
  const current = options.findIndex((item) => item.id === portfolioId);
  const label = portfolioLabel(portfolioId);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function choose(id: string) {
    selectPortfolio(id);
    setOpen(false);
    buttonRef.current?.focus();
  }

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        data-testid="portfolio-selector"
        aria-label="Portfolio"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setActive(Math.max(0, current));
          setOpen((value) => !value);
        }}
        className={cn(tabClass, "gap-2 border-[var(--line)] bg-[var(--card)] text-[var(--text)] hover:border-[var(--green)] hover:text-[var(--green)]")}
      >
        <PortfolioGlyph id={portfolioId} />
        <span>{label}</span>
        <ChevronDown className={cn("h-3.5 w-3.5 text-slate-400", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open ? (
        <div
          id={listId}
          role="listbox"
          aria-label="Portfolio"
          className="absolute left-0 top-[calc(100%+4px)] z-40 w-56 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] py-1 shadow-[0_8px_24px_rgba(15,23,42,0.12)]"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((index) => (index + 1) % options.length);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((index) => (index - 1 + options.length) % options.length);
            } else if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              const item = options[active];
              if (item) choose(item.id);
            }
          }}
        >
          {options.map((item, index) => {
            const selected = item.id === portfolioId;
            return (
              <button
                key={item.id || "all"}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(item.id)}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-[var(--text)]",
                  index === active && "bg-slate-100 dark:bg-white/10",
                  selected && "font-medium",
                )}
              >
                <PortfolioGlyph id={item.id} />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {selected ? <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function PortfolioGlyph({ id }: { id: string }) {
  const src = PORTFOLIO_LOGOS[id];
  if (!src) return <span className="inline-block h-5 w-5 shrink-0" aria-hidden="true" />;
  return <img src={src} alt="" className="h-5 w-5 shrink-0 object-contain" />;
}
