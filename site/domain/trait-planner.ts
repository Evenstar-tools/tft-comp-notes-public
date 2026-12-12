import { traitCounts, usedPopulation } from "./team.ts";
import type { Piece, Trait, Unit } from "./types";
import { unitSearchNames } from "./unit-search.mjs";

export type PickedUnit = { unit: Unit; stars: Piece["stars"] };
export type TraitPlan = { picks: PickedUnit[]; replace: string; maxCost: number; candidate?: string };
export const planCosts = [1, 2, 3, 4, 5, 7];

export function splitTraitSearch(query: string) {
  return query.toLowerCase().trim().split(/[\s,，、+＋]+/).filter(Boolean);
}

export function exactUnits(terms: string[], units: Unit[]) {
  if (terms.length > 10) return [];
  const picked: Unit[] = [];
  for (const term of terms) {
    const matches = units.filter(unit => unitSearchNames(unit).some(name => name.toLowerCase() === term));
    if (matches.length !== 1 || picked.some(unit => unit.nameEn === matches[0].nameEn)) return [];
    picked.push(matches[0]);
  }
  return usedPopulation(picked.map(unit => ({ unitId: unit.id }))) <= 10 ? picked : [];
}

export function planPopulation(picks: PickedUnit[]) {
  return usedPopulation(picks.map(({ unit }) => ({ unitId: unit.id })));
}

export function readPlan(params: URLSearchParams, units: Unit[]): TraitPlan {
  const picks: PickedUnit[] = [];
  for (const token of params.get("lineup")?.split(",", 20) ?? []) {
    const [id, stars = "1", more] = token.split(".");
    const unit = units.find(entry => entry.id === id);
    if (!unit || more !== undefined || !/^[123]$/.test(stars)) continue;
    const prev = picks.find(pick => pick.unit.nameEn === unit.nameEn);
    if (prev) {
      if (prev.unit.id === unit.id && Number(stars) > prev.stars) prev.stars = Number(stars) as Piece["stars"];
      continue;
    }
    const pick = { unit, stars: Number(stars) as Piece["stars"] };
    if (planPopulation([...picks, pick]) <= 10) picks.push(pick);
  }
  const maxCost = Number(params.get("maxCost"));
  return {
    ...(params.get("candidate") && { candidate: params.get("candidate")!.slice(0, 48) }),
    picks, maxCost: planCosts.includes(maxCost) ? maxCost : 7,
    replace: picks.find(({ unit }) => unit.id === params.get("replace"))?.unit.id ?? "",
  };
}

export function planHref(plan: TraitPlan) {
  const params = new URLSearchParams();
  params.set("lineup", plan.picks.map(({ unit, stars }) => unit.id + (stars === 1 ? "" : "." + stars)).join(","));
  if (plan.replace) params.set("replace", plan.replace);
  if (plan.candidate) params.set("candidate", plan.candidate);
  if (plan.maxCost < 7) params.set("maxCost", String(plan.maxCost));
  return "/traits?" + params;
}

// Compare the actual thresholds of the two boards. Counting the incoming
// unit in isolation misses traits that stay active after a substitution.
export function planChanges({ picks, replace, maxCost }: TraitPlan, units: Unit[], traits: Trait[]) {
  const visible = traits.filter(trait => trait.axis !== "special" && !trait.dynamic);
  function active(roster: PickedUnit[]) {
    const pieces = roster.map(({ unit, stars }, position) => ({
      position, unitId: unit.id, stars, instanceId: unit.id, items: [],
    }));
    return traitCounts(pieces, units, visible, []).filter(t => t.active);
  }
  const current = active(picks);
  const kept = picks.filter(pick => pick.unit.id !== replace);
  const choices = units.flatMap(unit => {
    if (unit.id === replace || unit.cost > maxCost || kept.some(p => p.unit.nameEn === unit.nameEn)) return [];
    const next = [...kept, { unit, stars: 1 as const }];
    if (planPopulation(next) > 10) return [];
    const after = active(next);
    const gained = after.filter(t => t.level > (current.find(prev => prev.id === t.id)?.level ?? 0));
    const lost = current.flatMap(t => {
      const level = after.find(a => a.id === t.id)?.level ?? 0;
      return level < t.level ? [{ ...t, to: level }] : [];
    });
    return [{ unit, gained, lost, next }];
  });
  // A new one-unit trait is useful, but shouldn't outrank completing two shared traits.
  const shared = (row: typeof choices[number]) => row.gained.filter(t => t.count > 1).length;
  choices.sort((a, b) => a.lost.length - b.lost.length || shared(b) - shared(a)
    || b.gained.length - a.gained.length || a.unit.cost - b.unit.cost);
  return { current, choices };
}
