import type { Unit } from "./types";

export function unlockText(unit: Unit) {
  return unit.unlock?.text.trim() || unit.sourceUnlock?.text.trim() || "";
}

export function hasUnlockCondition(unit: Unit) {
  return !!unlockText(unit);
}

// The guide's example is an ordered roster. Only conditions that can be
// evaluated from its unit IDs belong here.
const rosterUnlocks: Record<string, { count: number; level?: number }> = {
  evelynn: { count: 3 },
  alune: { count: 4, level: 7 },
  kayle: { count: 4, level: 7 },
  zac: { count: 5, level: 7 },
};

export function checkRosterUnlock(target: Unit, unitIds: string[], units: Unit[]) {
  const rule = rosterUnlocks[target.id];
  const traits = target.unlock?.traitIds;
  if (!hasUnlockCondition(target) || !rule || !traits?.length) return;
  const selected = new Set(unitIds);
  const count = new Set(units.filter(unit => selected.has(unit.id) && unit.traits.some(id => traits.includes(id)))
    .map(unit => unit.nameEn)).size;
  const level = rule.level ? `，需 ${rule.level} 级` : "";
  return count >= rule.count
    ? { satisfied: true, message: `满足名单条件 · ${count}/${rule.count} 名${level}` }
    : { satisfied: false, message: `还缺 ${rule.count - count} 名符合羁绊的棋子（当前 ${count}/${rule.count}）${level}` };
}
