import { useSearchParams } from "react-router-dom";
import { ADVANCED_KEYS, readFilters, writeOriginatorParam, type FilterState } from "@/lib/filters";

const PRESERVED = new Set(["window", "window_start", "window_end", "sort", "sort_dir", "page_size"]);

export function useFilterControls() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);

  function onChange(key: keyof FilterState, value: string) {
    const next = new URLSearchParams(params);
    if (key === "originator") writeOriginatorParam(next, value);
    else if (!value) next.delete(key);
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

  function setOriginator(value: string) {
    const next = new URLSearchParams(params);
    writeOriginatorParam(next, value);
    next.delete("page");
    setParams(next, { replace: true });
  }

  function replaceFilters(values: Partial<Record<keyof FilterState, string>>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (key === "originator") writeOriginatorParam(next, value || "");
      else if (!value) next.delete(key);
      else next.set(key, value);
    }
    next.delete("page");
    setParams(next, { replace: true });
  }

  function clearFilters() {
    const next = new URLSearchParams(params);
    for (const key of Object.keys(readFilters(params))) {
      if (!PRESERVED.has(key)) next.delete(key);
    }
    for (const key of ADVANCED_KEYS) next.delete(key);
    next.delete("q");
    next.delete("page");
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

  return { filters, onChange, setOriginator, setSort, setPeriod, replaceFilters, clearFilters };
}
