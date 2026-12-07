import { z } from "zod";
import catalog from "../data/medley-groups.json" with { type: "json" };
import { parseSmeechParams, smeechRosterCheck, solveSmeech } from "./smeech-solver.ts";
import { checkRosterUnlock, hasUnlockCondition } from "./unlocks.ts";
import type { Unit } from "./types";

export const guideUnlockLineup = z.strictObject({
  label: z.string().trim().min(1).max(80),
  unitIds: z.array(z.string().min(1).max(60)).max(28).refine(ids => new Set(ids).size === ids.length),
  medleyGroup: z.number().int().refine(group => catalog.groups.some(entry => entry.number === group)).optional(),
});
export const guideUnlockExample = z.strictObject({
  title: z.string().trim().min(1).max(120),
  lineups: z.array(guideUnlockLineup).max(32),
});
export type GuideUnlockExample = z.infer<typeof guideUnlockExample>;
export type GuideUnlockLineup = z.infer<typeof guideUnlockLineup>;

export function guideUnlockTarget(title: string, units: Unit[]) {
  const source = title.toLowerCase();
  if (/\b(?:smq|smeech)\b/.test(source)) return units.find(unit => unit.id === "smeech" && hasUnlockCondition(unit));
  return units.filter(hasUnlockCondition).filter(unit =>
    source.includes(unit.name.toLowerCase()) || new RegExp("\\b" + unit.id + "\\b").test(source)
  ).sort((left, right) => right.name.length - left.name.length)[0];
}

function smeechInput(lineup: GuideUnlockLineup) {
  return parseSmeechParams(new URLSearchParams({
    hand: lineup.unitIds.join(","),
    ...(lineup.medleyGroup && { medley: String(lineup.medleyGroup) }),
    ...(lineup.unitIds.length === 10 && { crown: "1" }),
  }));
}

export function checkGuideUnlock(target: Unit | undefined, lineup: GuideUnlockLineup, units: Unit[]) {
  if (!target) return;
  if (target.id !== "smeech") return checkRosterUnlock(target, lineup.unitIds, units);
  const input = smeechInput(lineup);
  if (lineup.unitIds.length !== input.handUnitIds.length) {
    return { satisfied: false, message: "缺少有效名单：检查棋子、重复形态或人口上限" };
  }
  // Older examples have no group number. Evaluate the best actual rotation group.
  const best = input.medleyGroup !== undefined ? smeechRosterCheck(input) :
    catalog.groups.map(({ number }) => smeechRosterCheck({ ...input, medleyGroup: number, requireMedley3: false }))
      .reduce((best, next) => next.active > best.active ? next : best, smeechRosterCheck(input));
  const missing = [
    best.active < best.required && `还缺 ${best.required - best.active} 个非唯一羁绊（当前 ${best.active}/${best.required}）`,
    best.medley < best.medleyRequired && `还缺 ${best.medleyRequired - best.medley} 名本组合奏棋子`,
  ].filter(Boolean);
  return missing.length ? { satisfied: false, message: missing.join("，") } :
    { satisfied: true, message: `满足 · ${best.active} 个非唯一羁绊，需 9 级` };
}

export function completeSmeechLineup(lineup: GuideUnlockLineup) {
  const input = smeechInput(lineup);
  if (lineup.unitIds.length !== input.handUnitIds.length) return;
  const result = solveSmeech(input)[0];
  if (!result) return;
  return { ...lineup, unitIds: [...lineup.unitIds, ...result.unitIds.filter(id => !lineup.unitIds.includes(id))] };
}
