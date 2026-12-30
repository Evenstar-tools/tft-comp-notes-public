import { checkedSheet, type Catalog, type Sheet } from "./pilot-content.ts";
import { usedPopulation } from "./team.ts";
import type { Piece } from "./types.ts";

export const guideDraftCategories = ["八级运营", "高费阵容", "慢搜阵容", "连胜成型阵容", "条件定阵阵容", "纹章阵容"];
export const guideDraftSchema = "tft-guide-draft/v1";
export const guideDraftEdition = "s19-live";

type PlayerSample = { name: string; region: string; rank: string; placement: number; at: string };
export type GuideDraftReview = {
  patch: string; build: string; rank: string; days: number; source: string; observedOn: string | null;
  scope: string; mean: number | null; winRate: number | null; top4Rate?: number | null; games: number | null;
  playRate: number | null; totalFinishes: number | null; warnings: string[];
  players: null | {
    asOf: string; playerCount: number; games: number; lobbies: number; truncated: boolean; examples: PlayerSample[];
  };
};
export type GuideDraft = {
  schema: typeof guideDraftSchema; edition: typeof guideDraftEdition;
  title: string; name: string; category: string;
  pieces: Pick<Piece, "unitId" | "position" | "stars" | "items">[];
  notes: string; opening: string; play: string; alternatives: string;
  review?: GuideDraftReview;
};

function only(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(k => keys.includes(k));
}
const short = (s: unknown) => typeof s === "string" && !!s.trim() && s.length <= 300 && !/[\x00-\x1f<>]/u.test(s);
const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const ratio = (n: unknown) => n === null || (typeof n === "number" && n >= 0 && n <= 1);
function validReview(r: unknown): r is GuideDraftReview {
  if (!only(r, ["patch", "build", "rank", "days", "source", "observedOn", "scope", "mean", "winRate",
    "top4Rate", "games", "playRate", "totalFinishes", "players", "warnings"])) return false;
  const p = r.players;
  return [r.patch, r.build, r.rank, r.source, r.scope].every(short) &&
    count(r.days) && r.days !== 0 &&
    (r.observedOn === null || (typeof r.observedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.observedOn))) &&
    (r.mean === null || (typeof r.mean === "number" && r.mean >= 1 && r.mean <= 8)) &&
    ratio(r.winRate) && (r.top4Rate === undefined || ratio(r.top4Rate)) && ratio(r.playRate) && (r.games === null || count(r.games)) &&
    (r.totalFinishes === null || count(r.totalFinishes)) &&
    Array.isArray(r.warnings) && r.warnings.length <= 20 && r.warnings.every(short) &&
    (p === null || (only(p, ["asOf", "playerCount", "games", "lobbies", "truncated", "examples"]) &&
      short(p.asOf) && [p.playerCount, p.games, p.lobbies].every(count) && typeof p.truncated === "boolean" &&
      Array.isArray(p.examples) && p.examples.length <= 3 && p.examples.every(e =>
        only(e, ["name", "region", "rank", "placement", "at"]) && [e.name, e.region, e.rank, e.at].every(short) &&
        typeof e.placement === "number" && Number.isInteger(e.placement) && e.placement >= 1 && e.placement <= 8)));
}

function prose(value: unknown, field: string, max = 300, required = false) {
  if (typeof value !== "string" || value.length > max || (required && !value.trim()) ||
    /[\x00-\x1f\x7f<>]|https?:\/\/|www\.|棋盘配装\s*·/iu.test(value))
    throw Error(field + "须为" + (required ? "非空" : "") + "单段纯文本，最多 " + max + " 字，不含网址。");
  if (/站主备注|内部(?:备注|说明|资料)|私有(?:备注|说明)|\b(?:internal|review|proof)\s*[:：]|(?:均名|场次|样本|登顶率|前四率|吃鸡率|胜率|出场率|平均名次)\s*[:：约为]?\s*\d|\d[\d,.]*\s*(?:场(?:次|对局|样本)?|[%％])\s*(?:均名|登顶|前四|吃鸡|胜率|出场|样本)/iu.test(value))
    throw Error(field + "含统计或内部备注，请移到私有核对区。");
  return value.trim();
}

// Assign new identities only to the copy. Incoming data cannot identify an existing board or piece.
export function guideDraftSheet(d: GuideDraft): Sheet {
  return {
    pieces: d.pieces.map(p => ({ ...p, instanceId: crypto.randomUUID() })), notes: d.notes, conditions: [],
    copy: { p_title: d.title, p_board: d.name, p_open: d.opening, p_play: d.play, p_alt: d.alternatives },
  };
}

export function checkedGuideDraft(value: unknown, catalog: Catalog, categories: readonly string[] = guideDraftCategories): GuideDraft {
  if (!only(value, ["schema", "edition", "title", "name", "category", "pieces", "notes", "opening", "play", "alternatives", "review"]) ||
    value.schema !== guideDraftSchema) throw Error("请选择 AI CLI 生成的 tft-guide-draft/v1 草稿，不要添加其他字段。");
  if (value.edition !== guideDraftEdition) throw Error("这份草稿不属于当前赛季。");
  if (typeof value.category !== "string" || !categories.includes(value.category)) throw Error("不支持这个攻略分类。");
  if (!Array.isArray(value.pieces) || !value.pieces.length || value.pieces.length > 10)
    throw Error("请提供 1～10 名上阵英雄。");
  if (value.review !== undefined && !validReview(value.review)) throw Error("私有核对数据格式有误，请重新导出草稿。");
  const draft: GuideDraft = {
    schema: value.schema, edition: value.edition, category: value.category,
    title: prose(value.title, "攻略标题", 42, true), name: prose(value.name, "棋盘名称", 24, true),
    notes: prose(value.notes, "本盘说明"), opening: prose(value.opening, "开局与转阵"),
    play: prose(value.play, "运营与搜牌"), alternatives: prose(value.alternatives, "装备与变阵"),
    pieces: value.pieces.map((p, i) => {
      if (!only(p, ["unitId", "position", "stars", "items"]) || typeof p.unitId !== "string" ||
        typeof p.position !== "number" || !Array.isArray(p.items) || (p.stars !== 1 && p.stars !== 2 && p.stars !== 3))
        throw Error("第 " + (i + 1) + " 名英雄的编号、站位、星级或装备格式不符。");
      return { unitId: p.unitId, position: p.position, stars: p.stars, items: p.items };
    }),
    ...(value.review && { review: value.review }),
  };
  // Let the board editor enforce current-season IDs, forms, cells, stars and equipment limits.
  const sheet = guideDraftSheet(draft);
  checkedSheet(sheet, sheet, catalog);
  if (usedPopulation(sheet.pieces) > 10) throw Error("上阵人口不能超过 10。");
  return draft;
}
