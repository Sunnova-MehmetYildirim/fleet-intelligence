/** Live sources that were not read. A queried zero is still a number. */

export function spearNotQueried(spear: { queried?: boolean; note?: string }): boolean {
  if (spear.queried === false) return true;
  return /not read/i.test(spear.note || "");
}

export function commercialNotQueried(input: {
  dataMode?: string;
  queried?: boolean;
  unit?: string;
  definition?: string;
}): boolean {
  if (input.dataMode && input.dataMode !== "live") return false;
  if (input.queried === false) return true;
  const text = `${input.unit || ""} ${input.definition || ""}`.toLowerCase();
  return text.includes("not queried");
}
