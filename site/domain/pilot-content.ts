import type { Section } from "./document";
import type { Piece, Team, TeamCondition } from "./types";
import { mergePublishedBoardContent, type BoardLayout } from "./published-board-layout.ts";
import { mixedForms, usedPopulation } from "./team.ts";

// Field aliases retained for the original local rehearsal. Published guides use their stable block IDs.
export const paragraphs = {
  opening: ["sample-block-1111", "开局与转阵"],
  step1: ["sample-block-1110-step-1", "七级过渡"],
  step2: ["sample-block-1110-step-2", "八级运营"],
  step3: ["sample-block-1110-step-3", "升九选择"],
  extra: ["sample-block-1110-adjustment", "装备与补强"],
} as const;
export type CopyKey = keyof typeof paragraphs;
export const copyKeys = Object.keys(paragraphs) as CopyKey[];
export type Sheet = {
  pieces: Piece[];
  notes: string;
  copy: Record<string, string>;
  conditions: TeamCondition[];
};
export type Catalog = { units: string[]; items: Record<string, string>; blocked?: number[]; live?: boolean };
export function isSheet(value: unknown): value is Sheet {
  return !!value && typeof value === "object" && Object.hasOwn(value, "copy");
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function keys(v: unknown, allowed: string[]) {
  return !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every(k => allowed.includes(k));
}
export function manuscript(section: Section, team: Team): Sheet {
  const copy = {} as Sheet["copy"];
  for (const key of copyKeys) {
    const block = section.blocks.find(b => b.id === paragraphs[key][0]);
    if (!block?.text) throw Error("攻略段落已调整，请重新核对底稿。");
    copy[key] = block.text;
  }
  return { pieces: team.pieces, notes: team.ownerNotes ?? team.notes, copy, conditions: team.conditions ?? [] };
}

function sentence(text: unknown, limit: number) {
  if (typeof text !== "string" || !text.trim() || text.length > limit || /[\x00-\x1f<>]|https?:\/\/|棋盘配装\s*·/iu.test(text))
    throw Error("请填写单段攻略文字，不能留空、插入网址或标记。");
  return text.trim();
}
const categories = ["emblem", "artifact", "radiant", "team-size"];
export function checkedSheet(value: Sheet, base: Sheet, catalog?: Catalog): Sheet {
  if (!keys(value, ["pieces", "notes", "copy", "conditions"]) || !keys(value.copy, Object.keys(base.copy)) ||
      !Array.isArray(value.pieces) || value.pieces.length !== base.pieces.length || !value.pieces.length || value.pieces.length > 28)
    throw Error("请保留本盘原有的棋子数量。");
  const taken = new Set<number>(catalog?.blocked), units = new Set<string>();
  const pieces = base.pieces.map(old => {
    const p = value.pieces.find(x => x?.instanceId === old.instanceId);
    if (!p || !keys(p, ["instanceId", "unitId", "position", "stars", "items", "alternate"]) ||
        !Number.isInteger(p.position) || p.position < 0 || p.position >= 28 || taken.has(p.position))
      throw Error("棋子身份或站位有冲突。");
    if (!p.unitId || typeof p.unitId !== "string" || units.has(p.unitId) || (catalog && !catalog.units.includes(p.unitId)))
      throw Error("请选择当前赛季中尚未上阵的英雄。");
    if (![1, 2, 3].includes(p.stars) || !Array.isArray(p.items) || p.items.length > 3 ||
        p.items.some(i => typeof i !== "string" || !i || catalog && !Object.hasOwn(catalog.items, i)))
      throw Error("英雄只能设为 1～3 星，最多携带三件本赛季装备。");
    // Retain existing bench members. A new primary cannot duplicate the alternate.
    if (!eq(p.alternate, old.alternate) || base.pieces.some(x => x.alternate?.unitId === p.unitId))
      throw Error("此英雄已有同格替补，请选择其他英雄。");
    taken.add(p.position); units.add(p.unitId);
    return { instanceId: old.instanceId, unitId: p.unitId, stars: p.stars, items: p.items, position: p.position,
      ...(old.alternate && { alternate: old.alternate }) };
  });
  if (usedPopulation(pieces) !== usedPopulation(base.pieces) || mixedForms(pieces)) throw Error("请保留原人口并且只使用一种阿卡丽形态。");
  if (!Array.isArray(value.conditions) || value.conditions.length > 8) throw Error("定阵条件过多。");
  const seen = new Set<string>();
  const conditions = value.conditions.map(row => {
    if (!keys(row, ["kind", "itemId", "recipientId"]) || !("itemId" in row) || typeof row.itemId !== "string" ||
        !row.recipientId || !units.has(row.recipientId) || !["required", "option", "upgrade"].includes(row.kind) ||
        catalog && !categories.includes(catalog.items[row.itemId])) throw Error("请核对特殊装备条件和佩戴者。");
    const k = row.itemId + ":" + row.recipientId;
    if (seen.has(k)) throw Error("同一英雄的装备条件重复。");
    seen.add(k);
    return { kind: row.kind, itemId: row.itemId, recipientId: row.recipientId };
  });
  const copy = {} as Sheet["copy"];
  for (const k of Object.keys(base.copy)) copy[k] = value.copy[k] === base.copy[k] ||
    (catalog?.live && ["p_play","p_alt","p_open"].includes(k) && Object.hasOwn(base.copy,"p_title") && value.copy[k] === "")
    ? value.copy[k] : sentence(value.copy[k], 300);
  const notes = value.notes === base.notes || (catalog?.live && value.notes === "") ? value.notes : sentence(value.notes, 300);
  return { pieces, notes, copy, conditions };
}

// Accept the position-only format used in the original trial and its encrypted backups.
export function expandSheet(layout: BoardLayout, base: Sheet): Sheet {
  if (isSheet(layout)) return layout;
  return { ...base, pieces: base.pieces.map(p => {
    const item = layout.pieces.find(x => x.instanceId === p.instanceId && x.unitId === p.unitId);
    if (!item) throw Error("站位不匹配");
    return { ...p, position: item.position };
  }) };
}
export function sameSheet(a: Sheet, b: Sheet) {
  return a.notes === b.notes && Object.keys(a.copy).length === Object.keys(b.copy).length && Object.keys(a.copy).every(k => a.copy[k] === b.copy[k]) && eq(a.conditions,b.conditions) &&
    a.pieces.length === b.pieces.length && a.pieces.every(p => {
      const q = b.pieces.find(x => x.instanceId === p.instanceId);
      return q && p.unitId === q.unitId && p.position === q.position && p.stars === q.stars && eq(p.items, q.items) && eq(p.alternate,q.alternate);
    });
}
export function mergeSheet(before: Sheet, mine: Sheet, next: Sheet, catalog?: Catalog) {
  try {
    const content = mergePublishedBoardContent(before, mine, next);
    if (!content) return null;
    const pick = (old: string, edit: string, current: string) => {
      if (old === edit) return current;
      if (current !== old && current !== edit) throw Error("同段文字已有新修改。");
      return edit;
    };
    const copy = {} as Sheet["copy"];
    for (const k of Object.keys(before.copy)) if (!Object.hasOwn(next.copy,k) && before.copy[k] !== mine.copy[k]) return null;
    for (const k of Object.keys(next.copy)) copy[k] = pick(before.copy[k], mine.copy[k], next.copy[k]);
    return checkedSheet({ pieces: content.pieces, conditions: content.conditions ?? [], copy,
      notes: pick(before.notes, mine.notes, next.notes) }, next, catalog);
  } catch { return null; }
}

// This board is sampled by its fixed lineup, population and hard requirements, not ordinary gear or stars.
export function sampleKey(s: Sheet, catalog: Catalog) {
  const hard = s.conditions.flatMap(c => "itemId" in c && c.kind === "required" ? [[c.itemId,c.recipientId]] : []);
  const special = s.pieces.flatMap(p => p.items.flatMap(i =>
    ["team-size","emblem"].includes(catalog.items[i]) ? [[i,p.unitId]] : []));
  return JSON.stringify([usedPopulation(s.pieces), s.pieces.map(p => p.unitId).sort(), hard.sort(), special.sort()]);
}
export function needsSample(base: Sheet, edit: Sheet, catalog: Catalog) {
  return sampleKey(base, catalog) !== sampleKey(edit, catalog);
}
