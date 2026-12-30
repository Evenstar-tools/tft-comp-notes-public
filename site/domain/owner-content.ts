import { z } from "zod";
import { homeRecommendationGroupLimit, recommendationGroups } from "./guide-family-stats.ts";
import { recommendationTiers, type PatchRecommendation, type PatchRecommendationBatch } from "./patch-recommendations.ts";
import { KDA_SERAPHINE_LV7_BOARD_ID } from "./guide-identities.ts";
import { checkGuideUnlock, guideUnlockExample, guideUnlockTarget, type GuideUnlockExample } from "./guide-unlock-example.ts";
import { ownerStageIssues, ownerStageSchema, sameOwnerStage, type OwnerStage } from "./owner-guide-stages.ts";
import { guidePrimaryOption } from "./owner-guide-overlays.ts";
import { tierPlacementGroups } from "./tier-placements.ts";
import type { Section } from "./document";
import type { Season } from "./types";

export const tierConditionMaxLength = 18;
export const guideContentBlocks = ["equipment", "body", "conditions", "stats"] as const;
export const homeContentBlocks = ["intro", "recommendations"] as const;
export type GuideContentBlock = typeof guideContentBlocks[number];
export type HomeContentBlock = typeof homeContentBlocks[number];

const sectionId = z.string().min(1).max(100);
const teamId = z.string().uuid();
const guideTarget = z.strictObject({ sectionId, teamId });
const homeTarget = z.strictObject({ home: z.literal(true) });
const announcementTarget = z.strictObject({ announcement: z.string().min(1).max(120) });
export const ownerContentTarget = z.union([guideTarget, homeTarget, announcementTarget]);
export type OwnerContentTarget = z.infer<typeof ownerContentTarget>;

export function ownerContentTargetFromQuery(params: URLSearchParams) {
  return ownerContentTarget.safeParse(params.has("announcement") ? { announcement: params.get("announcement") }
    : params.get("home") === "1" ? { home: true } : { sectionId: params.get("section"), teamId: params.get("team") });
}

const guideBlocks = z.array(z.enum(guideContentBlocks)).length(guideContentBlocks.length)
  .refine(blocks => new Set(blocks).size === guideContentBlocks.length);
const homeBlocks = z.array(z.enum(homeContentBlocks)).length(homeContentBlocks.length)
  .refine(blocks => new Set(blocks).size === homeContentBlocks.length);
const recommendation = z.strictObject({
  sectionId, teamId,
  timing: z.string().trim().max(240).optional(),
  upgrade: z.string().trim().max(240).optional(),
  position: z.number().int().min(1).max(500).optional(),
  override: z.enum(["pin", "include", "exclude"]).optional(),
  group: z.enum([recommendationGroups[0].id, ...recommendationGroups.slice(1).map(group => group.id)]).optional(),
  tier: z.enum(recommendationTiers).optional(),
}).refine(({ group, position }) => position === undefined || group !== "featured" || position <= homeRecommendationGroupLimit(group), {
  path: ["position"],
});
const guideFields = z.strictObject({
  title: z.string().trim().min(1).max(120),
  boardTitle: z.string().trim().min(1).max(120),
  opening: z.string().trim().max(1800),
  notes: z.string().trim().max(6000),
  blocks: guideBlocks.optional(),
  primaryTeamId: teamId.nullable().optional(),
  unlockExample: guideUnlockExample.nullable().optional(),
  stageBoards: z.array(ownerStageSchema).max(32).refine(boards => new Set(boards.map(board => board.teamId)).size === boards.length).optional(),
});
const tierConditionText = z.string().trim().max(tierConditionMaxLength);
const tierCondition = z.strictObject({ label: tierConditionText, itemId: z.string().min(1).max(100).optional() });
type TierCondition = z.infer<typeof tierCondition>;
const tierPlacement = z.strictObject({
  tier: z.enum(tierPlacementGroups),
  position: z.number().int().min(1).max(500).optional(),
});
const homeFields = z.strictObject({
  bannerTitle: z.string().trim().max(24).optional(),
  cardTitles: z.record(teamId, z.string().trim().max(32)).optional(),
  introTitle: z.string().trim().max(120),
  intro: z.string().trim().max(1800),
  blocks: homeBlocks.optional(),
  cardNotes: z.record(teamId, z.string().trim().max(240)).refine(notes => Object.keys(notes).length <= 500).optional(),
  tierConditions: z.record(teamId, z.union([tierConditionText, tierCondition]))
    .refine(conditions => Object.keys(conditions).length <= 500).optional(),
  tierPlacements: z.record(teamId, tierPlacement).refine(placements => Object.keys(placements).length <= 500).optional(),
  recommendations: z.array(recommendation).max(500).refine(rows =>
    new Set(rows.map(row => JSON.stringify([row.sectionId, row.teamId]))).size === rows.length
  ).optional(),
});
export type GuideFields = z.infer<typeof guideFields>;
export type HomeFields = z.infer<typeof homeFields>;

export function tierConditionForBoard(boardId: string, conditions?: HomeFields["tierConditions"]): TierCondition {
  const saved = conditions?.[boardId];
  const fallback = boardId === KDA_SERAPHINE_LV7_BOARD_ID ? { label: "K/DA 转", itemId: "emblem-k-da" } : { label: "" };
  if (typeof saved === "string") return saved === fallback.label ? fallback : { label: saved };
  return saved ?? fallback;
}

const announcementFields = z.strictObject({
  announcementTitle: z.string().trim().min(1).max(120),
  highlights: z.array(z.strictObject({
    label: z.string().trim().max(32), text: z.string().trim().max(600),
  })).max(32).transform(rows => rows.filter(row => row.text)),
  environment: z.array(z.string().trim().max(1000)).max(32).transform(lines => lines.filter(Boolean)),
  lineupIntro: z.string().trim().max(1800),
  lineupNotes: z.record(z.string().min(1).max(160), z.string().trim().max(1200))
    .refine(notes => Object.keys(notes).length <= 100),
});
export type AnnouncementFields = z.infer<typeof announcementFields>;
export const announcementFieldNames: Record<keyof AnnouncementFields, string> = {
  announcementTitle: "公告标题", highlights: "更新要点", environment: "环境观察",
  lineupIntro: "阵容观察", lineupNotes: "阵容点评",
};
export type HomeRecommendation = z.infer<typeof recommendation>;
export type PreviousRecommendations = { build: string; published?: HomeRecommendation[]; draft?: HomeRecommendation[] };
export type OwnerContentState = {
  revision: number; baseVersion: string; published: GuideFields | HomeFields | AnnouncementFields; draft?: GuideFields | HomeFields | AnnouncementFields;
  previousRecommendations?: PreviousRecommendations;
  guideOverlayConflicts?: { unlockExample?: { content: GuideUnlockExample | null }; stageBoards?: OwnerStage[] };
  guideStageRepositoryIds?: string[];
};

export function setHomeRecommendationTier(rows: HomeRecommendation[], target: Pick<HomeRecommendation, "sectionId" | "teamId">,
  tier: HomeRecommendation["tier"], currentlyRecommended: boolean): HomeRecommendation[] {
  const current = rows.find(row => row.sectionId === target.sectionId && row.teamId === target.teamId);
  if (current?.tier === tier) return rows;
  const next: HomeRecommendation = { ...target, ...current };
  if (tier) {
    next.tier = tier;
    if (currentlyRecommended && !next.override) next.override = "include";
  } else {
    delete next.tier;
  }
  if (!current) return [...rows, next];
  const hasOverrides = next.tier || next.override || next.group || next.position !== undefined ||
    next.timing !== undefined || next.upgrade !== undefined;
  return hasOverrides ? rows.map(row => row === current ? next : row) : rows.filter(row => row !== current);
}

export function reuseHomeRecommendation(rows: HomeRecommendation[], previous: HomeRecommendation): HomeRecommendation[] {
  const index = rows.findIndex(row => row.sectionId === previous.sectionId && row.teamId === previous.teamId);
  const current = rows[index];
  const next = { ...current, ...previous };
  if (previous.override && previous.group === undefined) delete next.group;
  if ((previous.override || current?.group !== next.group) && previous.position === undefined) delete next.position;
  if (!current) return [...rows, next];
  if (current.override === next.override && current.position === next.position && current.timing === next.timing && current.upgrade === next.upgrade &&
      current.group === next.group && current.tier === next.tier) return rows;
  return rows.map((row, i) => i === index ? next : row);
}

const mutation = { revision: z.number().int().nonnegative(), baseVersion: z.string().min(1).max(512_000).optional(), publish: z.boolean() };
export const ownerContentMutation = z.union([
  z.strictObject({ ...mutation, target: guideTarget, fields: guideFields, acknowledgedWarnings: z.array(z.string().max(320)).max(160).optional() }),
  z.strictObject({ ...mutation, target: homeTarget, fields: homeFields }),
  z.strictObject({ ...mutation, target: announcementTarget, fields: announcementFields }),
]);
export type OwnerContentMutation = z.infer<typeof ownerContentMutation>;

export function guideOverlayIssues(section: Section, current: GuideFields, next: GuideFields, data: Season) {
  const issues: { severity: "error" | "warning"; message: string }[] = [];
  if (next.primaryTeamId && next.primaryTeamId !== current.primaryTeamId && !guidePrimaryOption(section, next.primaryTeamId))
    issues.push({ severity: "error", message: "请选择这套攻略内的有效主线或变种棋盘" });
  if (next.unlockExample && JSON.stringify(next.unlockExample) !== JSON.stringify(current.unlockExample)) {
    const target = guideUnlockTarget(next.unlockExample.title, data.units);
    const known = new Set(data.units.map(unit => unit.id));
    if (!next.unlockExample.lineups.length) issues.push({ severity: "error", message: "请至少添加一组解锁名单，或移除解锁示例" });
    next.unlockExample.lineups.forEach((lineup, index) => {
      const prefix = `第 ${index + 1} 组「${lineup.label}」`;
      if (!lineup.unitIds.length || lineup.unitIds.some(id => !known.has(id)))
        issues.push({ severity: "error", message: prefix + "含空名单或无效棋子" });
      const check = checkGuideUnlock(target, lineup, data.units);
      if (check && !check.satisfied) issues.push({ severity: "warning", message: prefix + " · " + check.message });
    });
  }
  for (const board of next.stageBoards ?? []) {
    const prior = current.stageBoards?.find(entry => entry.teamId === board.teamId);
    if (prior && sameOwnerStage(board, prior)) continue;
    issues.push(...ownerStageIssues(section, board, data));
  }
  return issues;
}

export function applyOwnerHomeRecommendations(
  base: PatchRecommendationBatch | undefined,
  rows: HomeFields["recommendations"],
  patch: { seasonId: string; build: string; effectiveAt?: string },
): PatchRecommendationBatch | undefined {
  if (!rows) return base;
  const batch = base?.seasonId === patch.seasonId && base.build === patch.build ? base : undefined;
  if (!batch && !rows.length) return;
  const key = ({ sectionId, teamId }: { sectionId: string; teamId: string }) => JSON.stringify([sectionId, teamId]);
  const entries = new Map<string, PatchRecommendation>();
  for (const entry of batch?.entries ?? []) {
    const { override, pinOrder, position, group, tier, ...data } = entry;
    const openingCard = entry.launchEntry && override === "include";
    entries.set(key(entry), {
      ...data,
      ...(group && (openingCard || group !== "featured") && { group }),
      // A patch exclusion also applies in automatic mode. An explicit owner include or pin below can restore it.
      ...(override === "exclude" && { override }),
      ...((openingCard || entry.retainWithoutStats) && override === "include" && { override }),
    });
  }
  rows.forEach((row, index) => {
    if (!row.override && !row.group && !row.tier && row.timing === undefined && row.upgrade === undefined) return;
    const id = key(row);
    const entry = entries.get(id) ?? { sectionId: row.sectionId, teamId: row.teamId, status: "recommended", note: "" };
    entries.set(id, {
      ...entry,
      ...(row.timing !== undefined && { timing: row.timing }),
      ...(row.upgrade !== undefined && { upgrade: row.upgrade }),
      ...(row.override && { override: row.override }),
      ...(row.override === "pin" && { pinOrder: index }),
      ...(row.group && { group: row.group }),
      ...(row.tier && { tier: row.tier }),
      ...(row.position !== undefined && (row.override === "pin" || row.override === "include") && { position: row.position }),
    });
  });
  return {
    ...batch,
    seasonId: patch.seasonId,
    build: patch.build,
    reviewedAt: batch?.reviewedAt ?? patch.effectiveAt ?? "1970-01-01T00:00:00.000Z",
    entries: [...entries.values()],
  };
}
