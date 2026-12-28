import lookup from "../data/conditional-gear-unit-ids.json" with { type: "json" };
import currentPatch from "../data/current-patch.json" with { type: "json" };
import { getStatPeriod } from "./stat-periods.ts";
import { cohortWindowDays, normalizeRank } from "./rank-scope.mjs";

export type GearBuildCohort = { queue: "PBE" | "1100"; patch: string; bPatch?: string; rank?: string; windowDays: number };

export const minGearBuildGames = 100;
export const maxLockedGearItems = 2;

const lookupSeason = lookup.set.replace(/^TFTSet(\d+)$/, "s$1");
const unitIds: Readonly<Record<string, string>> = lookup.units;

export function gearBuildUrl(params: URLSearchParams) {
  const unit = params.get("unit");
  const stars = params.get("stars");
  const view = params.get("view");
  if (!unit || !stars || !gearBuildUnit(unit) || !/^[123]$/.test(stars) ||
      (view !== null && view !== "single" && view !== "table") || params.size !== (view === null ? 2 : 3)) {
    return "/api/gear-builds?" + params;
  }
  return "/api/gear-builds/" + [view ?? "top", unit, stars].map(encodeURIComponent).join("/");
}

export function gearBuildUnit(unitId: string) {
  return Object.hasOwn(unitIds, unitId) ? unitIds[unitId] : undefined;
}

export function gearBuildCohort(period?: string): GearBuildCohort | undefined {
  if (period !== undefined) {
    const entry = getStatPeriod(period);
    if (entry?.season !== lookupSeason || !entry.metaTft) return;
    return { ...entry.metaTft, queue: entry.channel === "pbe" ? "PBE" : "1100", ...(entry.rank && { rank: entry.rank }),
      windowDays: entry.windowDays ?? cohortWindowDays({}) };
  }

  const queue = currentPatch.seasonId === `${lookupSeason}-live` ? "1100"
    : currentPatch.seasonId === `${lookupSeason}-pbe` ? "PBE" : undefined;
  const rank = queue === "1100" ? normalizeRank((currentPatch as { tierFilter?: string | string[] }).tierFilter) : "";
  if (queue && currentPatch.metaTftPatch) return { ...currentPatch.metaTftPatch, queue, ...(rank && { rank }),
    windowDays: cohortWindowDays(currentPatch) };
}
