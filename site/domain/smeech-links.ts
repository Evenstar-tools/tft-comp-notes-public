import { hasUnlockCondition } from "./unlocks.ts";
import type { Unit } from "./types";

export function isSmeechCandidate(unit: Unit) {
  return unit.id !== "smeech" && unit.cost >= 1 && unit.cost <= 5;
}

export function smeechUnlockPath(params: { medley?: number; hand?: readonly string[] } = {}) {
  const query = new URLSearchParams();
  if (params.medley !== undefined) query.set("medley", String(params.medley));
  if (params.hand?.length) query.set("hand", params.hand.join(","));
  return "/combos" + (query.size ? "?" + query : "");
}

// Only selected partners usable in both tools travel between them. A held unlockable unit
// is already owned, unlike a unit suggested by a guide.
export function medleyHandPath(group: { number: number; units: readonly Unit[] }, hand: readonly string[], target: "planner" | "details") {
  const shared = group.units.filter(unit => hand.includes(unit.id) && isSmeechCandidate(unit)).map(unit => unit.id);
  if (target === "planner") return smeechUnlockPath({ medley: group.number, hand: shared });
  const query = new URLSearchParams({ group: String(group.number) });
  if (shared.length) query.set("hand", shared.join(","));
  return "/traits/medley?" + query;
}

export function smeechGuideHand(unitIds: readonly string[], units: readonly Unit[]) {
  const eligible = new Set(units.filter(unit => isSmeechCandidate(unit) && !hasUnlockCondition(unit)).map(unit => unit.id));
  return [...new Set(unitIds)].filter(id => eligible.has(id)).slice(0, 9);
}

const defenseTraits = new Set(["frontman", "bodyguard", "juggernaut"]);

export function isSmeechFrontline(unit: Unit) {
  return unit.traits.some(trait => defenseTraits.has(trait));
}
