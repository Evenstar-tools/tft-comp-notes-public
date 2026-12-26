import { instrumentLabels, usedPopulation } from "./team.ts";
import type { BoardInstrumentId, Item, Piece, Team, Unit } from "./types";
import { createId } from "./id.ts";
import { isSmeechFrontline } from "./smeech-links.ts";
import { unitSearchNames } from "./unit-search.mjs";
import { legacyEmblemNames } from "./trait-names.mjs";

type Placement = Omit<Piece, "instanceId">;
export type RosterPreview = { name: string; notes: string; pieces: Placement[]; instrumentPositions?: Team["instrumentPositions"]; errors: string[] };
const normalized = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s·'’().（）/_-]/g, "");
const levels: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3 };
export const itemAliases: Record<string, string> = {
  青龙刀: "朔极之矛", 法爆: "珠光护手", 无尽: "无尽之刃", 羊刀: "鬼索的狂暴之刃",
  轻语: "最后的轻语", 帽子: "灭世者的死亡之帽", 狂徒: "狂徒铠甲", 板甲: "石像鬼石板甲",
  龙牙: "巨龙之爪", 饮血: "饮血剑", 日炎: "日炎斗篷",
  科技枪: "海克斯科技枪刃", 鬼书: "莫雷洛秘典", 血手: "斯特拉克的挑战护手",
  链枷: "强袭者的链枷", 光明链枷: "光明版强袭者的链枷", 摇滚转: "摇滚恶魔纹章",
  混沌战士纹章: "非主流纹章",
};

// Fragment-only handoff. A short display name is separate from the roster parser and cannot run editor actions.
export function previewRosterFragment(hash: string, edition: string, units: Unit[]) {
  if (hash.length > 512 || !hash.startsWith("#roster=")) return;
  const [roster, label, ...unknown] = hash.slice(8).split("&");
  if (unknown.length) return;
  let title = "";
  if (label !== undefined) {
    if (!label.startsWith("title=")) return;
    try { title = decodeURIComponent(label.slice(6)); } catch { return; }
    if (title !== title.trim() || !/^[\p{Script=Han}A-Za-z0-9 ·&/、（）()｜-]{1,50}$/u.test(title)) return;
  }
  const [scope, raw, ...extra] = roster.split("/");
  if (!scope || !raw || extra.length || (scope !== edition && !edition.startsWith(scope + "-")) ||
      !/^s\d+-(?:live|pbe)$/.test(scope)) return;
  const ids = raw.split(",");
  if (ids.length > 12 || new Set(ids).size !== ids.length) return;
  const names = ids.map(id => units.find(unit => unit.id === id)?.name);
  return names.every(Boolean) ? { text: names.join("、"), title } : undefined;
}

export function parseRoster(input: string, units: Unit[], items: Item[]): RosterPreview {
  const result: RosterPreview = { name: "", notes: "", pieces: [], errors: [] };
  if (!input.trim()) return result;
  if (input.length > 14000) { result.errors.push("文本过长，请只粘贴一套阵容。"); return result; }
  const byName = new Map<string, Unit[]>();
  for (const unit of units) {
    const names = unitSearchNames(unit);
    for (const name of new Set(names.map(normalized))) {
      const matches = byName.get(name) ?? [];
      if (!matches.includes(unit)) matches.push(unit);
      byName.set(name, matches);
    }
  }
  const itemIds = new Map(items.flatMap(item => [[normalized(item.name),item.id], [normalized(item.id),item.id]] as [string,string][]));
  for (const [alias,name] of Object.entries({ ...legacyEmblemNames, ...itemAliases })) {
    const id = itemIds.get(normalized(name));
    if (id && !itemIds.has(normalized(alias))) itemIds.set(normalized(alias), id);
  }
  const rows = input.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const countLine = rows.findIndex(line => /^\d+\s*人口$/.test(line));
  const isExport = countLine >= 0 && rows.some(line => /第\d+排第\d+格/.test(line));
  const remaining = isExport ? rows.slice(countLine + 1) : rows;
  if (isExport) result.name = (rows[countLine - 1] ?? "").slice(0,80);
  const occupied = new Set<number>();
  const pending: Placement[] = [];
  function decode(token: string) {
    const star = /(?:\s*(?:([一二两三\d]+)\s*星|(★+))\s*$)|(?:^\s*(?:([一二两三\d]+)\s*星|(★+))\s*)/.exec(token);
    const raw = star?.[1] ?? star?.[3];
    const stars = raw ? (levels[raw] ?? Number(raw)) : (star?.[2] ?? star?.[4])?.length ?? 1;
    const name = (star ? token.replace(star[0], "") : token).trim();
    return { name, stars, matches: byName.get(normalized(name)) ?? [] };
  }
  function add(token: string, slot = -1, gear: string[] = [], alternate = false) {
    const { name, stars, matches } = decode(token);
    if (!matches.length) { result.errors.push("未识别棋子「" + name + "」。"); return; }
    if (matches.length > 1) { result.errors.push("「" + name + "」有多种匹配，请写" + matches.map(unit => unit.name).join("或") + "。"); return; }
    if (![1,2,3].includes(stars)) { result.errors.push(name + "的星级须为 1、2 或 3。"); return; }
    const id = matches[0].id;
    if (!alternate && id.startsWith("akali-") && pending.some(piece => piece.unitId.startsWith("akali-") && piece.unitId !== id)) {
      result.errors.push("同一棋盘只能使用一种阿卡丽形态。"); return;
    }
    if (slot === -1 && pending.some(piece => piece.unitId === id)) {
      result.errors.push(name + "出现两次。如需上两张，请给每张指定不同格子。"); return;
    }
    if (!alternate && slot >= 0 && occupied.has(slot)) { result.errors.push(name + "的格子已被占用。"); return; }
    if (gear.length > 3) { result.errors.push(name + "最多可带三件装备。"); return; }
    const loadout = gear.map(item => itemIds.get(normalized(item)));
    if (loadout.some(id => !id)) { result.errors.push("未识别" + name + "的装备「" + gear.filter((_,i) => !loadout[i]).join("、") + "」。"); return; }
    const piece = { unitId: id, stars: stars as Piece["stars"], items: loadout as string[] };
    if (alternate) {
      const main = pending.find(entry => entry.position === slot);
      if (!main || main.alternate) result.errors.push("替补必须对应已有棋子，每格只能有一名替补。");
      else main.alternate = { ...piece, instanceId: createId() };
      return;
    }
    if (slot >= 0) occupied.add(slot);
    pending.push({ ...piece, position: slot });
  }
  // Accept joined Chinese names only when the entire string has a single interpretation.
  // Cap the search at one board and never use partial or fuzzy matches.
  const maxName = Math.max(0, ...[...byName.keys()].map(name => name.length));
  function joinedNames(text: string): boolean {
    if (!/^\p{Script=Han}+$/u.test(text) || text.length > 28 * maxName) return false;
    const paths: (string[] | null | undefined)[] = [];
    paths[0] = [];
    for (let i = 0; i < text.length; i++) {
      const prefix = paths[i];
      if (prefix === undefined || prefix?.length === 28) continue;
      for (let j = i + 1; j <= Math.min(text.length, i + maxName); j++) {
        const part = text.slice(i, j);
        if (!byName.has(part)) continue;
        paths[j] = paths[j] === undefined && prefix ? [...prefix, part] : null;
      }
    }
    const names = paths[text.length];
    if (names === null) {
      result.errors.push("名单有多种读法，请用顿号分开「" + text + "」。");
      return true;
    }
    if (!names) return false;
    for (const name of names) add(name);
    return true;
  }
  function namesOnly(text: string) {
    if (decode(text).matches.length) { add(text); return; }
    const words = text.replace(/([一二两三\d]+)\s+星/g, "$1星").split(/\s+/);
    for (let i = 0; i < words.length;) {
      let end = Math.min(i + 5, words.length);
      while (end > i + 1 && !decode(words.slice(i, end).join(" ")).matches.length) end--;
      const token = words.slice(i, end).join(" ");
      if (decode(token).matches.length || !joinedNames(token)) add(token);
      i = end;
    }
  }
  function unpositioned(row: string) {
    // Keep the commas inside a loadout. Parentheses can also be part of a champion name.
    const tokens = row.normalize("NFKC")
      .replace(/\)\s+(?=[^\s,、;])/g, "),")
      .match(/(?:[^(),、;]+|\([^()]*\)|[()])+/g) ?? [];
    for (const raw of tokens) {
      const text = raw.trim();
      if (!text) continue;
      const equipped = /^(.+?)(?:\(([^()]*)\)|:\s*(.+))$/.exec(text);
      if (!equipped || decode(text).matches.length) { namesOnly(text); continue; }
      const gear = (equipped[2] ?? equipped[3]).split(/[、,+\s]+/).filter(Boolean);
      if (!gear.length) result.errors.push("请填入装备或移除空括号。");
      else add(equipped[1], -1, gear);
    }
  }
  const notes: string[] = [];
  let afterRoster = false;
  for (const row of remaining) {
    if (isExport && /^(已开常规|已开专属|未达档|动态待定)\s+\d/.test(row)) {
      afterRoster = true;
      continue;
    }
    if (afterRoster) { notes.push(row); continue; }
    const positioned = /^(.+?)\s*·\s*第\s*(\d+)\s*排\s*第\s*(\d+)\s*格(?:\s*·\s*(.*))?$/.exec(row);
    if (!positioned) { unpositioned(row); continue; }
    const r = Number(positioned[2]), c = Number(positioned[3]);
    if (r < 1 || r > 4 || c < 1 || c > 7) {
      result.errors.push("站位范围是第 1 至 4 排、第 1 至 7 格。");
      continue;
    }
    const slot = (r - 1) * 7 + c - 1;
    const token = positioned[1];
    const gear = (positioned[4] ?? "").split(/[、，,+＋]/).map(item => item.trim()).filter(Boolean);
    if (token.startsWith("乐器 · ")) {
      const id = (Object.keys(instrumentLabels) as BoardInstrumentId[]).find(key => instrumentLabels[key] === token.slice(5));
      if (!id || result.instrumentPositions?.[id] !== undefined || gear.length) result.errors.push("无法识别或重复的乐器「" + token + "」。");
      else (result.instrumentPositions ??= {})[id] = slot;
    } else if (token.startsWith("替补 · ")) {
      add(token.slice(5), slot, gear, true);
    } else {
      add(token, slot, gear);
    }
  }
  result.notes = notes.join("\n");
  if (pending.length > 28) result.errors.push("棋盘最多容纳 28 枚棋子。");
  // Only place unpositioned names. Respect explicit cells and saved instruments.
  const front = [3, 1, 5, 2, 4, 0, 6, 10, 8, 12, 9, 11, 7, 13];
  const back = [21, 27, 23, 25, 22, 26, 24, 14, 20, 16, 18, 15, 19, 17];
  for (const piece of pending) {
    if (piece.position < 0) {
      const unit = units.find(entry => entry.id === piece.unitId)!;
      const cells = isSmeechFrontline(unit) ? [...front, ...back] : [...back, ...front];
      const slot = cells.find(cell => !occupied.has(cell) && !Object.values(result.instrumentPositions ?? {}).includes(cell));
      if (slot === undefined) { result.errors.push("棋盘没有空格。"); break; }
      piece.position = slot; occupied.add(slot);
    }
    result.pieces.push(piece);
  }
  if (isExport && !result.errors.length) {
    const pop = usedPopulation(result.pieces);
    if (parseInt(rows[countLine],10) !== pop) result.errors.push("原文标注的人口和名单不一致，名单实际占 " + pop + " 人口。");
  }
  return result;
}

export function copyBoard(board: { pieces: Placement[]; instrumentPositions?: Team["instrumentPositions"] }) {
  return {
    pieces: board.pieces.map(piece => ({
      ...piece, instanceId: createId(), items: [...piece.items],
      ...(piece.alternate && { alternate: { ...piece.alternate, instanceId: createId(), items: [...piece.alternate.items] } }),
    })),
    ...(board.instrumentPositions && { instrumentPositions: { ...board.instrumentPositions } }),
  };
}

export function independentDraft(
  source: Pick<Team, "name" | "category" | "notes" | "instrumentPositions" | "mainStage" | "stages" | "posterFormat" | "conditions" | "guideConditions"> & { pieces: Placement[] },
  empty: Team,
): Team {
  const draft: Team = { ...empty, name: source.name, category: source.category, notes: source.notes, ...copyBoard(source) };
  if (source.conditions) draft.conditions = source.conditions.map(condition => ({ ...condition }));
  if (source.guideConditions) draft.guideConditions = source.guideConditions.map(condition => ({ ...condition }));
  if (source.mainStage) draft.mainStage = source.mainStage;
  if (source.posterFormat) draft.posterFormat = source.posterFormat;
  for (const stage of ["early", "mid"] as const) {
    const board = source.stages?.[stage];
    if (board?.pieces.length) (draft.stages ??= {})[stage] = copyBoard(board);
  }
  return draft;
}
