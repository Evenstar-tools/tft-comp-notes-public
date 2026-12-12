import { smallPortrait } from "./small-portrait.mjs";
import type { Unit } from "./types";

export type HeroComparison = { open: boolean; ids: string[] };

export function restoreComparison(value: unknown, units: ReadonlyMap<string, Unit>): HeroComparison {
  if (!value || typeof value !== "object" || !("ids" in value) || !Array.isArray(value.ids)) {
    return { open: false, ids: [] };
  }
  const ids = [...new Set(value.ids.filter((id): id is string => typeof id === "string" && units.has(id)))];
  return { open: "open" in value && value.open === true, ids: ids.slice(0, 2) };
}

// Keep the first hero fixed while trying different partners.
export function compareWith(ids: string[], id: string) {
  return ids.includes(id) ? ids : [...ids.slice(0, 1), id];
}

// Only intercept clicks on confirmed champion art. A card may contain several
// champions as well as items, links and controls with their own actions.
export function portraitIndex(units: Unit[]) {
  const paths = new Map<string, string>();
  for (const unit of units) {
    if (!unit.image) continue;
    paths.set(unit.image, unit.id);
    paths.set(smallPortrait(unit.image), unit.id);
  }
  return paths;
}
