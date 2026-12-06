import lookup from "../data/conditional-gear-unit-ids.json" with { type: "json" };
import currentPatch from "../data/current-patch.json" with { type: "json" };
import { getStatPeriod } from "./stat-periods.ts";

export type GearBuildCohort = { queue: "PBE" | "1100"; patch: string; bPatch?: string };

const lookupSeason = lookup.set.replace(/^TFTSet(\d+)$/, "s$1");
const unitIds: Readonly<Record<string, string>> = lookup.units;

export function gearBuildUnit(unitId: string) {
  return Object.hasOwn(unitIds, unitId) ? unitIds[unitId] : undefined;
}

export function gearBuildCohort(period?: string): GearBuildCohort | undefined {
  if (period !== undefined) {
    const entry = getStatPeriod(period);
    if (entry?.season !== lookupSeason || !entry.metaTft) return;
    return { ...entry.metaTft, queue: entry.channel === "pbe" ? "PBE" : "1100" };
  }

  const queue = currentPatch.seasonId === `${lookupSeason}-live` ? "1100"
    : currentPatch.seasonId === `${lookupSeason}-pbe` ? "PBE" : undefined;
  if (queue && currentPatch.metaTftPatch) return { ...currentPatch.metaTftPatch, queue };
}
