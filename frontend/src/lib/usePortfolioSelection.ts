import { useApp } from "@/context";
import type { FilterState } from "@/lib/filters";
import { singlePortfolio, unsupportedFilterDrops } from "@/lib/portfolios";
import { useFilterControls } from "@/lib/useFilters";

/** One portfolio in the URL. All Portfolios is an empty originator, never an implied Sunnova. */
export function usePortfolioSelection() {
  const { filters, replaceFilters } = useFilterControls();
  const { setPortfolioNote } = useApp();

  function selectPortfolio(originator: string) {
    const book = singlePortfolio(originator);
    const drops = unsupportedFilterDrops(book, filters);
    const patch: Partial<Record<keyof FilterState, string>> = { originator: book };
    for (const drop of drops) patch[drop.key] = "";
    replaceFilters(patch);
    setPortfolioNote(drops.length ? drops.map((drop) => drop.reason).join(" ") : null);
  }

  return { portfolioId: singlePortfolio(filters.originator), selectPortfolio };
}
