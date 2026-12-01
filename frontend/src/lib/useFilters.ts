import { useSearchParams } from "react-router-dom";
import { readFilters, type FilterState } from "@/lib/filters";

export function useFilterControls() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);

  function onChange(key: keyof FilterState, value: string) {
    const next = new URLSearchParams(params);
    if (!value) next.delete(key);
    else next.set(key, value);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  }

  function setSort(id: string, dir: "asc" | "desc") {
    const next = new URLSearchParams(params);
    next.set("sort", id);
    next.set("sort_dir", dir);
    setParams(next, { replace: true });
  }

  function setPeriod(value: string, start = "", end = "") {
    const next = new URLSearchParams(params);
    if (!value || value === "7" || value === "24h") next.delete("window");
    else next.set("window", value);
    if (value === "custom" && start) next.set("window_start", start);
    else next.delete("window_start");
    if (value === "custom" && end) next.set("window_end", end);
    else next.delete("window_end");
    next.delete("page");
    setParams(next, { replace: true });
  }

  return { filters, onChange, setSort, setPeriod };
}
