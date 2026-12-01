/** Desktop-first breakpoint used by the shell. Matches Tailwind's `lg` (1024px). */
export function layoutForWidth(width: number): "desktop" | "stacked" {
  return width < 1024 ? "stacked" : "desktop";
}
