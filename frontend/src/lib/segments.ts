/** Dashboard tab search. Fleet type follows the segment. Originator and the reporting period stay. */
export function segmentSearch(search: string, segment: "overview" | "residential" | "commercial"): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (segment === "overview") params.delete("fleet_type");
  else params.set("fleet_type", segment);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function navSearch(pathname: string, search: string): string {
  if (pathname === "/") return segmentSearch(search, "overview");
  if (pathname === "/residential") return segmentSearch(search, "residential");
  if (pathname === "/commercial") return segmentSearch(search, "commercial");
  return search;
}
