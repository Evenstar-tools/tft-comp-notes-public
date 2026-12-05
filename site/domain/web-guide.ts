import { z } from "zod";
import { formatGameCount } from "../lib/game-count.ts";
import type { ContentBlock, Section } from "./document.ts";
import { auditGuideBoard, auditGuideCopy, type GuideAuditIssue } from "./guide-audit.ts";
import { boardLevelWarning, boardLoadoutHeading, readingNotes } from "./guide-reading.ts";
import { supportsOrdinaryBoardQuery } from "./owner-board-query.ts";
import { usedPopulation } from "./team.ts";
import type { Season, Team } from "./types.ts";

// A guide written on the site instead of in the repository. The composed
// section has the same shape as a repository guide, so the reading pages,
// search, poster and audit treat both the same way.

export const webGuideCategories = [
  "连胜成型阵容", "慢搜阵容", "八级运营", "高费阵容", "条件定阵阵容", "纹章阵容", "次选成熟阵容",
] as const;
export const webGuidePlaystyles = ["84", "95", "1费慢搜", "2费慢搜", "3费慢搜", "4费慢搜"] as const;

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const line = (max: number) => z.string().trim().min(1).max(max);
const unitIds = z.array(z.string().min(1).max(60)).max(3);
export const webGuideBoardInput = z.strictObject({
  teamId: z.string().uuid(),
  carry: unitIds,
  tank: unitIds,
  second: unitIds.optional(),
  stats: z.boolean().optional(),
});
export const webGuideInput = z.strictObject({
  slug: z.string().trim().min(3).max(60).regex(slugPattern),
  title: line(40),
  category: z.enum(webGuideCategories),
  playstyle: line(20),
  summary: line(300),
  tips: z.array(line(300)).max(8),
  aliases: z.array(line(20)).max(10).optional(),
  credit: z.string().trim().max(60).regex(/^$|^(B站|阵容原创)[：:]\S/u).optional(),
  boards: z.array(webGuideBoardInput).min(1).max(6),
  primaryTeamId: z.string().uuid(),
  refreshTeamIds: z.array(z.string().uuid()).max(6).optional(),
});
export type WebGuideInput = z.infer<typeof webGuideInput>;
export type WebGuideBoard = Omit<z.infer<typeof webGuideBoardInput>, "teamId"> & { team: Team };
export type WebGuideDraft = Omit<WebGuideInput, "boards" | "refreshTeamIds"> & { boards: WebGuideBoard[] };
export type WebGuideBoardSummary = {
  teamId: string; name: string; population: number;
  stats: "off" | "pending" | { mean: number | null; games: number };
};

export function webGuideBoardStatsText(boards: WebGuideBoardSummary[]) {
  return boards.map(({ name, stats }) => {
    if (stats === "off") return `${name}：未接入战绩`;
    if (stats === "pending") return `${name}：等待首次统计（每日更新后出现）`;
    const games = `${formatGameCount(stats.games)} 场`;
    return stats.mean === null ? `${name}：${games} · 样本不足` : `${name}：均名 ${stats.mean.toFixed(2)} · ${games}`;
  }).join(" · ");
}

const text = (id: string, value: string, extra: Partial<ContentBlock> = {}): ContentBlock =>
  ({ id, type: "text", text: value, elements: [{ text_run: { content: value } }], ...extra });

function loadoutText(board: WebGuideBoard, data: Pick<Season, "units" | "items">) {
  const unitName = (id: string) => data.units.find(unit => unit.id === id)?.name ?? id;
  const itemName = (id: string) => data.items.find(item => item.id === id)?.name ?? id;
  const roleLine = (label: string, unitId: string) => {
    const items = board.team.pieces.find(piece => piece.unitId === unitId)?.items ?? [];
    return items.length ? `${label}：${unitName(unitId)}。${items.map(itemName).join("、")}。` : "";
  };
  return [
    `棋盘配装 · ${board.team.name.trim()}`,
    ...board.carry.map(id => roleLine("主C", id)),
    ...board.tank.map(id => roleLine("主坦", id)),
    ...(board.second ?? []).map(id => roleLine("副C", id)),
  ].filter(Boolean).join("\n");
}

export function composeWebGuide(draft: WebGuideDraft, data: Pick<Season, "units" | "items">): Section {
  const id = draft.slug;
  const teams = draft.boards.map(board => ({ ...board.team, sectionId: id, category: draft.category }));
  const slugCounts = new Map<number, number>();
  const boardSlugs = Object.fromEntries(teams.map(team => {
    const population = usedPopulation(team.pieces);
    const count = (slugCounts.get(population) ?? 0) + 1;
    slugCounts.set(population, count);
    return [team.id, `lv${population}${count > 1 ? "-" + count : ""}`];
  }));
  const primary = teams.find(team => team.id === draft.primaryTeamId) ?? teams[0];
  const stages = teams.filter(team => team.id !== primary.id)
    .sort((a, b) => usedPopulation(a.pieces) - usedPopulation(b.pieces));
  const blocks: ContentBlock[] = [
    text(`${id}-start`, draft.summary),
    text(`${id}-style`, `打法：${draft.playstyle}`),
    ...(draft.credit ? [text(`${id}-credit`, draft.credit)] : []),
    ...(draft.tips.length ? [
      text(`${id}-rhythm`, "通用运营", { type: "heading", level: 3 }),
      ...draft.tips.map((tip, index) => text(`${id}-tip-${index + 1}`, tip, { type: "bullet" })),
    ] : []),
    text(`${id}-gear-heading`, boardLoadoutHeading, { type: "heading", level: 3 }),
    ...draft.boards.map((board, index) => text(`${id}-gear-${index + 1}`, loadoutText(board, data))),
  ];
  return {
    id, title: draft.title, category: draft.category, kind: "guide", blocks,
    team: primary, teams: [primary, ...stages], primaryTeamId: primary.id,
    stageTeamIds: stages.map(team => team.id), boardSlugs, summaryBlockId: `${id}-start`,
    ...(draft.aliases?.length && { searchAliases: [...new Set(draft.aliases)] }),
    statsTeamIds: draft.boards.filter(board => board.stats !== false).map(board => board.team.id),
  };
}

const defensiveComponents = new Set(["TFT_Item_ChainVest", "TFT_Item_NegatronCloak", "TFT_Item_GiantsBelt"]);
const defensiveExceptions = new Set(["TFT_Item_Redemption", "TFT_Item_Crownguard"]);

export function detectWebGuideRoles(team: Pick<Team, "pieces">, data: Pick<Season, "units" | "items">) {
  const defensiveItems = new Set(data.items.filter(item => item.category === "completed" &&
    (defensiveExceptions.has(item.id) || (item.components?.length &&
      item.components.every(component => defensiveComponents.has(component))))).map(item => item.id));
  const cost = (id: string) => data.units.find(unit => unit.id === id)?.cost ?? 0;
  const equipped = [...team.pieces].sort((a, b) => cost(b.unitId) - cost(a.unitId) || b.stars - a.stars);
  const isTank = (items: string[]) => items.filter(item => defensiveItems.has(item)).length >= 2;
  const unique = (ids: string[]) => [...new Set(ids)].slice(0, 3);
  return {
    carry: unique(equipped.filter(piece => piece.items.length >= 3 && !isTank(piece.items)).map(piece => piece.unitId)),
    tank: unique(equipped.filter(piece => isTank(piece.items)).map(piece => piece.unitId)),
  };
}

// A readable short name from the main C names, e.g. "ashe-lulu".
export function suggestWebGuideSlug(carry: string[], data: Pick<Season, "units">) {
  const words = carry.map(id => (data.units.find(unit => unit.id === id)?.nameEn ?? id).toLowerCase()
    .normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).filter(Boolean);
  const slug = words.slice(0, 2).join("-");
  return slug.length >= 3 ? slug : "guide-" + Date.now().toString(36);
}

export type WebGuideIssue = { severity: "error" | "warning"; message: string; board?: string };

// The same rules the repository audit enforces, plus the guide-level rules
// that the writing handbook makes mandatory for new guides.
export function webGuideIssues(draft: WebGuideDraft, data: Season, takenIds: (id: string) => string | undefined): WebGuideIssue[] {
  const issues: WebGuideIssue[] = [];
  const taken = takenIds(draft.slug);
  if (taken) issues.push({ severity: "error", message: `网址短名「${draft.slug}」已被「${taken}」使用，请换一个` });
  if (!draft.boards.some(board => board.team.id === draft.primaryTeamId)) issues.push({ severity: "error", message: "请选择默认打开的棋盘" });
  const names = draft.boards.map(board => board.team.name.trim());
  if (new Set(names).size !== names.length) issues.push({ severity: "error", message: "各棋盘名称需互不相同，方便读者切换" });
  const section = composeWebGuide(draft, data);
  const fiveCost = draft.boards.some(board => board.team.pieces.some(piece => (data.units.find(unit => unit.id === piece.unitId)?.cost ?? 0) >= 5));
  if (fiveCost && !draft.boards.some(board => usedPopulation(board.team.pieces) >= 9))
    issues.push({ severity: "warning", message: "阵容里有 5 费棋子，手册要求再配一张 9 人口的成型或上限棋盘；确定不需要再勾选确认" });
  for (const board of draft.boards) {
    const name = board.team.name.trim();
    if (!board.team.pieces.length) issues.push({ severity: "error", message: "棋盘是空的", board: name });
    for (const id of [...board.carry, ...board.tank]) {
      const piece = board.team.pieces.find(entry => entry.unitId === id);
      if (!piece) issues.push({ severity: "error", message: "标注的主C或主坦不在这张棋盘上", board: name });
      else if (piece.items.length < 3) issues.push({ severity: "error", message: `${data.units.find(unit => unit.id === id)?.name ?? id} 还没配满 3 件成装`, board: name });
    }
    const team = section.teams!.find(entry => entry.id === board.team.id)!;
    const warning = boardLevelWarning(section, team);
    if (warning) issues.push({ severity: "warning", message: warning, board: name });
    if (board.stats !== false && !supportsOrdinaryBoardQuery(section, team, data))
      issues.push({ severity: "warning", board: name,
        message: "这张棋盘带纹章、必选条件或重复棋子，没法按固定棋子自动统计战绩，上线后显示「待复核」；不需要战绩可取消勾选「每日战绩」" });
    const roles = readingNotes(section, team, data).roles;
    for (const issue of auditGuideBoard(team, roles, data)) issues.push(plain(issue, data, name));
  }
  for (const issue of auditGuideCopy(section)) issues.push(plain(issue, data));
  return issues;
}

function plain(issue: GuideAuditIssue, data: Pick<Season, "units">, board?: string): WebGuideIssue {
  const unit = issue.unitId && data.units.find(entry => entry.id === issue.unitId)?.name;
  const message = issue.rule === "missing-roles" ? "这张棋盘还没标出主C和主坦（点棋子切换角色），并要给他们配好装备" : issue.message;
  return { severity: issue.severity === "warning" ? "warning" : "error", message: unit ? `${unit}：${message}` : message, ...(board && { board }) };
}
