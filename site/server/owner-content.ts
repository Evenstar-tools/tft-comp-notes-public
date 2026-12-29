import { isDeepStrictEqual } from "node:util";
import { contentHistoryTime } from "@/domain/content-history";
import season from "@/data/season.json";
import { season as currentSeason } from "@/data/index";
import currentPatch from "@/data/current-patch.json";
import statHistory from "@/data/stats-history.json";
import publishedHomeSelectionContinuity from "@/data/published-home-selection-continuity.json";
import type { ContentBlock, Publication, Section } from "@/domain/document";
import { recommendationGroupAllowsGuide, recommendationGroups } from "@/domain/guide-family-stats";
import { guideBoardMoves } from "@/domain/guide-identities";
import { heroAugmentCategory } from "@/domain/hero-augments";
import { sectionTeams } from "@/domain/document-flow";
import { authoredParagraphs, guideBoardName, isEditorialSection, readingNotes, sourceSummary } from "@/domain/guide-reading";
import { boardPublicSlug, boardPublicSlugFor, canonicalGuidePath, guidePublicSlug } from "@/domain/guide-slugs";
import { exportGuideOverlays, guidePrimaryOption, readGuideOverlays, type GuideOverlays } from "@/domain/owner-guide-overlays";
import { embeddedOwnerStageCount, exceedsOwnerStageLimit, isOwnerStageParent, ownerStageBoards, sameOwnerStage, stageSlug } from "@/domain/owner-guide-stages";
import { can } from "@/domain/roles";
import { tierPlacementText } from "@/domain/tier-placements";
import type { WebEditEntry } from "@/domain/publication-review";
import {
  announcementFieldNames, guideContentBlocks, guideOverlayIssues, homeContentBlocks,
  type AnnouncementFields, type GuideFields, type HomeFields, type OwnerContentMutation, type OwnerContentState, type OwnerContentTarget, type PreviousRecommendations,
} from "@/domain/owner-content";
import type { Team } from "@/domain/types";
import { editionScope, isLiveLaunchTransition, isOfficialEdition, isS19LaunchUpgrade, isVersionUpdate, pbeUpdateEdition, sameEdition, versionUpdateLink } from "@/domain/version-updates";
import { ApiError, database, databaseConfigured, type SignedInUser } from "./access";
import { recordAudit, type Actor } from "./auth/audit";
import { contentRevisionWrites, readContentHistory, readContentRevision, type ContentHistoryKey } from "./content-history";
import { currentPatchRecommendations } from "./patch-recommendations";
import { announcementBaseline, announcementId, announcementKey, updateCatalog } from "./update-catalog";

type GuideEdits = Partial<Pick<GuideFields, "title" | "opening">> & {
  boards?: Record<string, Partial<Pick<GuideFields, "boardTitle" | "notes" | "blocks">>>;
  overlays?: GuideOverlays;
};
type HomeSelection = NonNullable<Publication["retainedHomeSelections"]>[number];
type HomeEdits = Partial<Omit<HomeFields, "recommendations">> & {
  recommendations?: { build: string; rows: NonNullable<HomeFields["recommendations"]>; retained?: HomeSelection[] };
};
type ContentRow = { revision: number; published: string; drafts: string };
type ScopedRow = ContentRow & { scope: string };
export type PublishedOwnerRow = Pick<ContentRow, "published"> & { scope: string; target: string };
const homeTarget = "home";
const announcementPrefix = "update:";
const announcementScope = editionScope(season.id) ?? season.id;
const homeScope = () => JSON.stringify([currentPatch.seasonId]);
function inheritedHomeScope() {
  const previous = pbeUpdateEdition(currentPatch.seasonId);
  if (previous && isLiveLaunchTransition(currentPatch) && isS19LaunchUpgrade(previous, currentPatch.seasonId))
    return JSON.stringify([previous]);
}
// An editor opened under a prior build must refresh before saving season-wide content.
const homeRevisionBase = () => Number(currentPatch.build) * 1_000_000;

function editableGuide(section: Section) {
  return !isEditorialSection(section) && !isVersionUpdate(section) && sectionTeams(section).length > 0;
}

function activeHomeFields(publication: Publication): HomeFields {
  const recommendations = currentPatchRecommendations(publication)?.entries
    .filter(entry => entry.override || entry.group === "featured" || entry.tier)
    .sort((a, b) => (a.pinOrder ?? Infinity) - (b.pinOrder ?? Infinity))
    .map(({ sectionId, teamId, timing, upgrade, override, group, tier, position }) => ({
      sectionId, teamId, ...(timing !== undefined && { timing }), ...(upgrade !== undefined && { upgrade }), ...(override && { override }),
      ...(group === "featured" && { group }), ...(tier && { tier }),
      ...(position !== undefined && { position }),
    })) ?? [];
  return { introTitle: "", intro: "", blocks: [...homeContentBlocks], recommendations, cardNotes: {}, tierConditions: {}, tierPlacements: {} };
}

function guideFields(data: Publication["season"], section: Section, board: Team): GuideFields {
  const primary = sectionTeams(section).find(team => team.id === section.primaryTeamId) ??
    section.team ?? sectionTeams(section)[0] ?? board;
  return {
    title: section.title,
    boardTitle: guideBoardName(board) || board.name,
    opening: sourceSummary(section) ?? readingNotes(section, primary, data).opening,
    notes: board.notes ?? "",
    blocks: [...guideContentBlocks],
    primaryTeamId: section.ownerPrimaryTeamId ?? null,
    unlockExample: section.unlockExample ?? null,
    ...(isOwnerStageParent(section, board) && { stageBoards: ownerStageBoards(section, board) }),
  };
}

function targetHome(publication: Publication) {
  if (!sameEdition(publication.season.id, currentPatch.seasonId))
    throw new ApiError(409, "首页版本已更新，请刷新");
  const baseline = activeHomeFields(publication);
  // Placements always start empty, so leaving them out keeps editors opened before they existed saving normally.
  const { tierPlacements: _placements, ...versioned } = baseline;
  return { scope: homeScope(), target: homeTarget, draftKey: homeTarget, baseline,
    revisionBase: homeRevisionBase(), baseVersion: JSON.stringify([currentPatch.seasonId, currentPatch.build, versioned]) };
}

function targetGuide(publication: Publication, target: Extract<OwnerContentTarget, { sectionId: string }>) {
  const section = publication.sections.find(entry => entry.id === target.sectionId && editableGuide(entry));
  const board = section && sectionTeams(section).find(entry => entry.id === target.teamId && entry.pieces.length);
  if (!section || !board) throw new ApiError(404, "未找到可编辑的攻略棋盘");
  const edition = (section.gameData ?? publication.season).id;
  if (!sameEdition(edition, publication.season.id)) throw new ApiError(409, "该攻略属于其他赛季");
  const baseline = guideFields(section.gameData ?? publication.season, section, board);
  return { edition, scope: editionScope(edition) ?? edition, target: section.id, draftKey: board.id, baseline, section, board,
    data: sameEdition(edition, currentSeason.id) ? currentSeason : publication.season,
    baseVersion: JSON.stringify([edition, section.id, board.id, baseline, embeddedOwnerStageCount(board)]) };
}

function announcementEntries(publication: Publication) {
  return updateCatalog(publication).activeVersions;
}

function targetAnnouncement(publication: Publication, id: string) {
  const version = announcementEntries(publication).find(entry => announcementId(entry) === id);
  if (!version) throw new ApiError(404, "未找到可编辑的公告");
  const baseline = announcementBaseline(version);
  return {
    scope: announcementScope, target: announcementPrefix + id, draftKey: id, baseline,
    baseVersion: JSON.stringify([announcementScope, id, baseline]),
  };
}

export function applyAnnouncementEdits(base: AnnouncementFields, edits?: Partial<AnnouncementFields>): AnnouncementFields {
  if (!edits) return base;
  const lineupNotes = { ...base.lineupNotes };
  for (const [id, note] of Object.entries(edits.lineupNotes ?? {})) {
    if (Object.hasOwn(lineupNotes, id)) lineupNotes[id] = note;
  }
  return { ...base, ...edits, lineupNotes };
}

export async function publishedAnnouncementEdits() {
  if (!databaseConfigured()) return new Map<string, Partial<AnnouncementFields>>();
  const { results } = await database().prepare(
    "SELECT scope, target, published FROM owner_content WHERE scope IN (?, ?) AND target LIKE 'update:%' AND published<>'{}'",
  ).bind(announcementScope, pbeUpdateEdition(season.id) ?? announcementScope).all<PublishedOwnerRow>();
  return new Map(results.map(row => [announcementKey(row.scope, row.target.slice(announcementPrefix.length)),
    JSON.parse(row.published) as Partial<AnnouncementFields>]));
}

async function readRow(scope: string, target: string) {
  return await database().prepare("SELECT revision, published, drafts FROM owner_content WHERE scope=? AND target=?")
    .bind(scope, target).first<ContentRow>();
}

function guideScopePrecedence(scope: string, edition: string) {
  if (scope === edition) return 3;
  if (scope === editionScope(edition)) return 2;
  if (sameEdition(scope, edition)) return 1;
  return isS19LaunchUpgrade(scope, edition) ? 0 : -1;
}

function selectedGuideRow<T extends { scope: string }>(edition: string, rows: T[]) {
  return rows.filter(row => guideScopePrecedence(row.scope, edition) >= 0)
    .sort((a, b) => guideScopePrecedence(b.scope, edition) - guideScopePrecedence(a.scope, edition) ||
      b.scope.localeCompare(a.scope, undefined, { numeric: true }))[0];
}

async function readGuideRow({ edition, target }: { edition: string; target: string }) {
  const { results } = await database().prepare("SELECT scope, revision, published, drafts FROM owner_content WHERE target=?")
    .bind(target).all<ScopedRow>();
  return selectedGuideRow(edition, results) ?? null;
}
function fieldEdits<T extends object>(base: T, submitted: T): Partial<T> {
  return Object.fromEntries(Object.entries(submitted).filter(([name, value]) =>
    value !== undefined && !isDeepStrictEqual(value, base[name as keyof T])
  )) as Partial<T>;
}
function guideEditsForBoard({ title, opening, boards }: GuideEdits, teamId: string): Partial<GuideFields> {
  return { ...(title !== undefined && { title }), ...(opening !== undefined && { opening }), ...boards?.[teamId] };
}
function guidePublishedFields(baseline: GuideFields, edits: GuideEdits, teamId: string): GuideFields {
  return { ...baseline, ...guideEditsForBoard(edits, teamId) };
}

function guideContentState(context: ReturnType<typeof targetGuide>, row: ContentRow | null): OwnerContentState {
  const edits: GuideEdits = JSON.parse(row?.published ?? "{}");
  const resolved = readGuideOverlays(context.section, edits.overlays, context.data);
  const current = guidePublishedFields({
    ...context.baseline, unlockExample: resolved.section.unlockExample ?? null,
    primaryTeamId: resolved.section.ownerPrimaryTeamId ?? null,
    ...(context.baseline.stageBoards && { stageBoards: ownerStageBoards(resolved.section, context.board) }),
  }, edits, context.draftKey);
  const state = contentState(row, current, storedDraft<GuideFields>(row, context.draftKey), context.baseVersion);
  if (context.baseline.stageBoards) state.guideStageRepositoryIds = context.baseline.stageBoards.map(board => board.teamId);
  const unlockExample = resolved.unlock?.conflict ? { content: resolved.unlock.content } : undefined;
  const stageBoards = resolved.stages.filter(edit => edit.conflict && edit.parentTeamId === context.board.id).map(edit => edit.board);
  if (unlockExample || stageBoards.length) state.guideOverlayConflicts = { unlockExample, stageBoards };
  return state;
}
const homeBoardKey = ({ sectionId, teamId }: HomeSelection) => JSON.stringify([sectionId, teamId]);

function homeBoardMoves(publication: Publication) {
  const boards = new Map(publication.sections.filter(editableGuide).map(section =>
    [section.id, new Set(sectionTeams(section).map(team => team.id))]));
  const aliases = new Map<string, string>();
  for (const { from, to, teamIds } of guideBoardMoves) {
    for (const teamId of teamIds) {
      if (!boards.get(from)?.has(teamId) && boards.get(to)?.has(teamId))
        aliases.set(homeBoardKey({ sectionId: from, teamId }), to);
    }
  }
  return aliases;
}

function movedHomeRows<T extends HomeSelection>(rows: T[], aliases: ReadonlyMap<string, string>): T[] {
  if (!aliases.size) return rows;
  const direct = new Set(rows.map(homeBoardKey));
  return rows.flatMap(row => {
    const sectionId = aliases.get(homeBoardKey(row));
    if (!sectionId) return [row];
    // An edit already saved on the new guide takes precedence over its old key.
    return direct.has(homeBoardKey({ sectionId, teamId: row.teamId })) ? [] : [{ ...row, sectionId }];
  });
}

function movedHomeEdits(edits: HomeEdits, aliases: ReadonlyMap<string, string>): HomeEdits {
  const { recommendations } = edits;
  if (!recommendations || !aliases.size) return edits;
  return { ...edits, recommendations: {
    ...recommendations, rows: movedHomeRows(recommendations.rows, aliases),
    ...(recommendations.retained && { retained: movedHomeRows(recommendations.retained, aliases) }),
  } };
}

function activeHomeEdits({ recommendations, ...fields }: HomeEdits): Partial<HomeFields> {
  // The row's season and queue determine where edits apply. Its build records when they were saved.
  return { ...fields, ...(recommendations && { recommendations: recommendations.rows }) };
}

function publishedHomeFields(row?: Pick<ContentRow, "published"> | null, previous?: Pick<ContentRow, "published"> | null) {
  const { recommendations, cardNotes } = JSON.parse(previous?.published ?? "{}") as HomeEdits;
  const inherited: HomeEdits = {
    ...(recommendations && { recommendations }),
    ...(cardNotes && { cardNotes }),
  };
  return { inherited, stored: JSON.parse(row?.published ?? "{}") as HomeEdits };
}

async function readHomeRows(scope: string, aliases: ReadonlyMap<string, string>) {
  const previousScope = inheritedHomeScope();
  const [row, previous] = await Promise.all([
    readRow(scope, homeTarget),
    previousScope ? readRow(previousScope, homeTarget) : undefined,
  ]);
  const { inherited, stored } = publishedHomeFields(row, previous);
  return { row, inherited: movedHomeEdits(inherited, aliases), stored: movedHomeEdits(stored, aliases) };
}

function stillRetained(item: HomeSelection, rows: NonNullable<HomeFields["recommendations"]>) {
  return rows.some(row => row.sectionId === item.sectionId && row.teamId === item.teamId && !!row.tier && !row.override);
}

function retainedHomeSelections(edits: HomeEdits, aliases: ReadonlyMap<string, string>) {
  const legacy = publishedHomeSelectionContinuity;
  const { recommendations } = edits;
  if (!recommendations || currentPatch.seasonId !== legacy.seasonId || currentPatch.build === legacy.build) return;
  // Only known public selections are eligible for fallback. Ratings on other rows do not imply selection.
  return movedHomeRows(legacy.selections, aliases).filter(item => stillRetained(item, recommendations.rows) &&
    (recommendations.build === legacy.build || recommendations.retained?.some(
      saved => item.sectionId === saved.sectionId && item.teamId === saved.teamId,
    )));
}
function homeEditsForStorage({ recommendations, ...fields }: Partial<HomeFields>): HomeEdits {
  return { ...fields, ...(recommendations && { recommendations: { build: currentPatch.build, rows: recommendations } }) };
}
function storedDraft<T extends object>(row: ContentRow | null, key: string): Partial<T> | undefined {
  return (JSON.parse(row?.drafts ?? "{}") as Record<string, Partial<T>>)[key];
}
function contentState<T extends OwnerContentState["published"]>(row: ContentRow | null, published: T, draft: Partial<T> | undefined, baseVersion: string, revisionBase = 0): OwnerContentState {
  return {
    revision: revisionBase + (row?.revision ?? 0),
    baseVersion,
    published,
    ...(draft && { draft: { ...published, ...draft } }),
  };
}

function announcementState(row: ContentRow | null, published: AnnouncementFields, draftKey: string, baseVersion: string) {
  const draft = storedDraft<AnnouncementFields>(row, draftKey);
  return contentState(row, published, draft && applyAnnouncementEdits(published, draft), baseVersion);
}

function announcementChanges(base: AnnouncementFields, next: AnnouncementFields): Partial<AnnouncementFields> {
  const { lineupNotes, ...changes } = fieldEdits(base, next);
  const notes = lineupNotes && Object.fromEntries(Object.entries(lineupNotes).filter(([id, note]) => base.lineupNotes[id] !== note));
  return { ...changes, ...(notes && Object.keys(notes).length && { lineupNotes: notes }) };
}
// Older databases already tag both lists with their actual build, which can differ after a rollover.
function storedRecommendationHistory(row: ContentRow | null) {
  const history = new Map<string, PreviousRecommendations>();
  const published = JSON.parse(row?.published ?? "{}") as HomeEdits;
  const draft = storedDraft<HomeEdits>(row, homeTarget) ?? {};
  for (const [source, edits] of [["published", published], ["draft", draft]] as const) {
    if (!edits.recommendations) continue;
    const { build, rows } = edits.recommendations;
    const entry = history.get(build) ?? { build };
    entry[source] = rows;
    history.set(build, entry);
  }
  return history;
}

async function homeContentState(row: ContentRow | null, published: HomeFields, baseVersion: string, aliases: ReadonlyMap<string, string>) {
  const draft = storedDraft<HomeEdits>(row, homeTarget);
  const state = contentState(row, published, draft && activeHomeEdits(movedHomeEdits(draft, aliases)), baseVersion, homeRevisionBase());
  const stored = storedRecommendationHistory(row);
  const archived = await database().prepare(
    "SELECT body FROM owner_recommendation_history WHERE scope=? AND build<? ORDER BY build DESC LIMIT 1",
  ).bind(homeScope(), Number(currentPatch.build)).first<{ body: string }>();
  if (archived) {
    const record = JSON.parse(archived.body) as PreviousRecommendations;
    stored.set(record.build, record);
  }
  // A more recent build in this queue without a web record must not display an older build's adjustments.
  const season = currentPatch.seasonId.split("-")[0];
  const channel = isOfficialEdition(currentPatch.seasonId) ? "ranked" : "pbe";
  const candidates = [...stored.keys(), ...statHistory.filter(period => period.season === season && period.channel === channel)
    .map(period => period.build)];
  const previous = Math.max(...candidates.map(Number).filter(id => id > 0 && id < Number(currentPatch.build)));
  if (Number.isFinite(previous)) {
    const entry = stored.get(String(previous));
    state.previousRecommendations = { build: String(previous),
      ...(entry?.published && { published: movedHomeRows(entry.published, aliases) }),
      ...(entry?.draft && { draft: movedHomeRows(entry.draft, aliases) }),
    };
  }
  return state;
}

export async function readOwnerContent(publication: Publication, target: OwnerContentTarget): Promise<OwnerContentState> {
  if ("announcement" in target) {
    const context = targetAnnouncement(publication, target.announcement);
    const row = await readRow(context.scope, context.target);
    return announcementState(row, applyAnnouncementEdits(context.baseline, JSON.parse(row?.published ?? "{}")),
      context.draftKey, context.baseVersion);
  }
  if ("home" in target) {
    const context = targetHome(publication);
    const aliases = homeBoardMoves(publication);
    const { row, stored, inherited } = await readHomeRows(context.scope, aliases);
    return homeContentState(row, { ...context.baseline, ...activeHomeEdits({ ...inherited, ...stored }) }, context.baseVersion, aliases);
  }
  const context = targetGuide(publication, target);
  const row = await readGuideRow(context);
  return guideContentState(context, row);
}

async function saveRow(
  context: ContentHistoryKey & { revisionBase?: number; inheritedScope?: string },
  row: ContentRow | null, mutation: OwnerContentMutation, actor: Actor,
  published: object, draft: object, fields: object, restoring: boolean, baseline?: GuideFields,
): Promise<ContentRow> {
  const revision = row?.revision ?? 0;
  if (revision + (context.revisionBase ?? 0) !== mutation.revision)
    throw new ApiError(409, "编辑内容已有新版本，请重新打开后再保存");
  const drafts = JSON.parse(row?.drafts ?? "{}") as Record<string, object>;
  if (mutation.publish || (!restoring && !Object.keys(draft).length)) delete drafts[context.draftKey];
  else drafts[context.draftKey] = draft;
  const proposed: ContentRow = {
    revision: revision + 1,
    published: mutation.publish ? JSON.stringify(published) : row?.published ?? "{}",
    drafts: JSON.stringify(drafts),
  };
  const write = database().prepare(
    `INSERT INTO owner_content (scope, target, revision, published_revision, published, drafts)
      SELECT ?, ?, ?, ?, ?, ?
      WHERE ?=0 OR EXISTS (SELECT 1 FROM owner_content WHERE scope=? AND target=?)
        OR EXISTS (SELECT 1 FROM owner_content WHERE scope=? AND target=? AND revision=?)
      ON CONFLICT(scope, target) DO UPDATE SET
        revision=excluded.revision,
        published_revision=owner_content.published_revision + CASE WHEN owner_content.published<>excluded.published THEN 1 ELSE 0 END,
        published=excluded.published, drafts=excluded.drafts
      WHERE owner_content.revision=?`,
  ).bind(context.scope, context.target, proposed.revision, proposed.published === "{}" ? 0 : 1, proposed.published,
    proposed.drafts, revision, context.scope, context.target, context.inheritedScope ?? null, context.target, revision, revision);
  const archive = [];
  if ("home" in mutation.target) {
    const history = storedRecommendationHistory(row);
    history.set(currentPatch.build, storedRecommendationHistory(proposed).get(currentPatch.build) ?? { build: currentPatch.build });
    // Archive legacy rows before overwriting them. The revision guard and content write share one transaction.
    archive.push(...[...history.values()].map(entry => database().prepare(
      `INSERT INTO owner_recommendation_history (scope, build, body) SELECT ?, ?, ?
       WHERE COALESCE((SELECT revision FROM owner_content WHERE scope=? AND target=?), 0)=?
       ON CONFLICT(scope,build) DO UPDATE SET body=excluded.body WHERE excluded.build=?`,
    ).bind(context.scope, Number(entry.build), JSON.stringify(entry), context.scope, context.target, revision, Number(currentPatch.build))));
  }
  const kind = mutation.publish ? "publish" : restoring ? "restore" : "draft";
  const results = await database().batch([
    ...archive, write, ...contentRevisionWrites(context, proposed.revision + (context.revisionBase ?? 0), kind, fields, actor, undefined, baseline),
  ]);
  if (!results[archive.length].meta.changes) throw new ApiError(409, "编辑内容已有新版本，请重新打开后再保存");
  return proposed;
}

function validateRecommendationTargets(
  publication: Publication, rows: HomeFields["recommendations"], current: HomeFields["recommendations"] = [],
) {
  if (!rows?.length) return;
  const eligible = new Map(publication.sections.filter(editableGuide).map(section =>
    [section.id, { boards: new Set(sectionTeams(section).filter(team => team.pieces.length).map(team => team.id)),
      heroAugment: section.category === heroAugmentCategory }]));
  const key = ({ sectionId, teamId }: NonNullable<HomeFields["recommendations"]>[number]) => JSON.stringify([sectionId, teamId]);
  const unchanged = new Map(current.map(row => [key(row), row]));
  for (const row of rows) {
    if (isDeepStrictEqual(unchanged.get(key(row)), row)) continue;
    const guide = eligible.get(row.sectionId);
    if (!guide?.boards.has(row.teamId)) throw new ApiError(400, "推荐名单包含不可用的阵容棋盘");
    if (row.group && !recommendationGroupAllowsGuide(row.group, guide.heroAugment))
      throw new ApiError(400, "该阵容不适用这个推荐分组");
  }
}

function guideStorage<T extends ContentHistoryKey & { edition: string }>(context: T, row: ScopedRow | null) {
  return !row ? context : sameEdition(row.scope, context.edition) ? { ...context, scope: row.scope }
    : { ...context, inheritedScope: row.scope };
}

async function ownerHistoryContext(publication: Publication, target: OwnerContentTarget) {
  if ("announcement" in target) return targetAnnouncement(publication, target.announcement);
  if ("home" in target) return targetHome(publication);
  const context = targetGuide(publication, target);
  return guideStorage(context, await readGuideRow(context));
}

export function ownerContentAuditTarget(target: OwnerContentTarget) {
  return "home" in target ? "home" : "announcement" in target
    ? `announcement:${target.announcement}` : `guide:${target.sectionId}/${target.teamId}`;
}

export function ownerContentLabel(target: OwnerContentTarget) {
  return "home" in target ? "首页推荐" : "announcement" in target ? "版本公告" : "攻略棋盘";
}

export async function readOwnerContentHistory(publication: Publication, target: OwnerContentTarget, params?: URLSearchParams) {
  return readContentHistory<OwnerContentMutation["fields"]>(await ownerHistoryContext(publication, target), params);
}

export async function restoreOwnerContent(
  publication: Publication, target: OwnerContentTarget, id: string, revision: number, actor: SignedInUser,
) {
  const context = await ownerHistoryContext(publication, target);
  const entry = await readContentRevision<OwnerContentMutation["fields"]>(context, id);
  if (!entry) throw new ApiError(404, "找不到这个历史版本");
  // The saved entry and target share the same key, so their field types match. Home versions saved before
  // placements existed used the automatic tiers.
  const fields = "home" in target ? { tierPlacements: {}, ...entry.fields } : entry.fields;
  const mutation = { target, revision, baseVersion: context.baseVersion, publish: false, fields } as OwnerContentMutation;
  const saved = await saveOwnerContentMutation(publication, mutation, actor, true);
  await recordAudit(actor, "content.restore", ownerContentAuditTarget(target),
    `把${ownerContentLabel(target)}恢复成了 ${contentHistoryTime(entry.at)} 的版本`);
  return saved;
}

export function saveOwnerContent(publication: Publication, mutation: OwnerContentMutation, actor: SignedInUser) {
  return saveOwnerContentMutation(publication, mutation, actor, false);
}

async function saveOwnerContentMutation(
  publication: Publication, mutation: OwnerContentMutation, actor: SignedInUser, restoring: boolean,
): Promise<OwnerContentState> {
  if ("announcement" in mutation.target && "announcementTitle" in mutation.fields) {
    const context = targetAnnouncement(publication, mutation.target.announcement);
    requireCurrentBase(context.baseVersion, mutation.baseVersion);
    const row = await readRow(context.scope, context.target);
    const current = applyAnnouncementEdits(context.baseline, JSON.parse(row?.published ?? "{}"));
    const next = applyAnnouncementEdits(context.baseline, mutation.fields);
    const saved = await saveRow(context, row, mutation, actor, announcementChanges(context.baseline, next),
      announcementChanges(current, next), next, restoring);
    return announcementState(saved, mutation.publish ? next : current, context.draftKey, context.baseVersion);
  }
  if ("home" in mutation.target) {
    const context = targetHome(publication);
    requireCurrentBase(context.baseVersion, mutation.baseVersion);
    const aliases = homeBoardMoves(publication);
    const { row, stored, inherited } = await readHomeRows(context.scope, aliases);
    const baseline = { ...context.baseline, ...activeHomeEdits(inherited) };
    const current = { ...baseline, ...activeHomeEdits(stored) };
    const next = { ...current, ...mutation.fields } as HomeFields;
    if (next.recommendations) next.recommendations = movedHomeRows(next.recommendations, aliases);
    const changes = fieldEdits(current, next);
    if (!restoring) validateRecommendationTargets(publication, changes.recommendations, current.recommendations);
    const draft = homeEditsForStorage(changes);
    const overrides = homeEditsForStorage(fieldEdits(baseline, next));
    const edited = draft.recommendations;
    // Preserve an explicit empty list and edits that now happen to match the repository defaults.
    overrides.recommendations = edited ?? stored.recommendations;
    if (mutation.publish && edited) {
      const retained = retainedHomeSelections(stored, aliases)?.filter(item => stillRetained(item, edited.rows));
      if (retained?.length) edited.retained = retained;
    }
    const saved = await saveRow(context, row, mutation, actor, overrides, draft, next, restoring);
    return homeContentState(saved, mutation.publish ? next : current, context.baseVersion, aliases);
  }
  if (!("sectionId" in mutation.target)) throw new ApiError(400, "编辑目标无效");
  const context = targetGuide(publication, mutation.target);
  requireCurrentBase(context.baseVersion, mutation.baseVersion);
  const row = await readGuideRow(context);
  const storage = guideStorage(context, row);
  const savedEdits: GuideEdits = JSON.parse(row?.published ?? "{}");
  const current = guideContentState(context, row).published as GuideFields;
  const submitted = mutation.fields as GuideFields;
  const next: GuideFields = { ...current, ...submitted };
  if (restoring) {
    // History written before the overlay fields existed represents the repository defaults.
    next.primaryTeamId = submitted.primaryTeamId === undefined ? context.baseline.primaryTeamId : submitted.primaryTeamId;
    next.unlockExample = submitted.unlockExample === undefined ? context.baseline.unlockExample : submitted.unlockExample;
    next.stageBoards = submitted.stageBoards ?? context.baseline.stageBoards;
    if (submitted.stageBoards) {
      const original = context.baseline.stageBoards ?? [];
      next.stageBoards = [...submitted.stageBoards, ...original.filter(board =>
        !submitted.stageBoards!.some(saved => saved.teamId === board.teamId))];
    }
  }
  const changes = fieldEdits(current, next);
  const editsOverlay = changes.unlockExample !== undefined || changes.stageBoards !== undefined || changes.primaryTeamId !== undefined;
  if (editsOverlay && !can(actor.role, "publish")) throw new ApiError(403, "主线、过渡盘和解锁组别需要发布权限");
  const overlays = { ...savedEdits.overlays };
  if (changes.primaryTeamId !== undefined) {
    const content = next.primaryTeamId ?? null;
    if (content === context.baseline.primaryTeamId) delete overlays.primaryTeamId;
    else {
      const source = context.section.ownerPrimaryTeamId ?? context.section.primaryTeamId ?? sectionTeams(context.section)[0]?.id;
      if (!source || content !== null && !guidePrimaryOption(context.section, content))
        throw new ApiError(400, "请选择这套攻略内的有效主线或变种棋盘");
      overlays.primaryTeamId = { source, content };
    }
  }
  if (changes.unlockExample !== undefined) {
    if (isDeepStrictEqual(next.unlockExample, context.baseline.unlockExample)) delete overlays.unlock;
    else overlays.unlock = { source: context.baseline.unlockExample ?? null, content: next.unlockExample ?? null };
  }
  if (changes.stageBoards) {
    const submitted = changes.stageBoards;
    const original = context.baseline.stageBoards;
    if (!original || original.some(board => !submitted.some(entry => entry.teamId === board.teamId)))
      throw new ApiError(400, "仓库阶段盘只能编辑");
    if (exceedsOwnerStageLimit(context.board, original, submitted)) throw new ApiError(400, "一条主线最多三张过渡盘");
    const stages = { ...overlays.stages };
    const retiredSlugs = { ...overlays.retiredSlugs };
    const reserved = new Set([...Object.values(stages).map(edit => edit.slug), ...Object.values(retiredSlugs)]);
    const known = new Set(publication.sections.flatMap(section => sectionTeams(section).map(team => team.id)));
    for (const board of submitted) {
      const source = original.find(entry => entry.teamId === board.teamId);
      const prior = stages[board.teamId];
      if (prior && prior.parentTeamId !== context.board.id || !source && (known.has(board.teamId) || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(board.teamId)))
        throw new ApiError(400, "过渡盘 ID 无效或已被使用");
      if (source && sameOwnerStage(source, board)) {
        if (isDeepStrictEqual(source, current.stageBoards?.find(entry => entry.teamId === board.teamId))) continue;
        delete stages[board.teamId];
        continue;
      }
      if (isDeepStrictEqual(board, current.stageBoards?.find(entry => entry.teamId === board.teamId))) continue;
      const previousSlug = prior?.slug ?? retiredSlugs[board.teamId];
      const slug = source ? boardPublicSlugFor(context.section, board.teamId)
        : previousSlug && !sectionTeams(context.section).some(team => boardPublicSlugFor(context.section, team.id) === previousSlug)
          ? previousSlug : stageSlug(context.section, board.population, reserved);
      reserved.add(slug);
      delete retiredSlugs[board.teamId];
      stages[board.teamId] = { parentTeamId: context.board.id, slug, source: source ?? null, board };
    }
    for (const board of current.stageBoards ?? []) {
      if (submitted.some(entry => entry.teamId === board.teamId)) continue;
      if (stages[board.teamId]) retiredSlugs[board.teamId] = stages[board.teamId].slug;
      delete stages[board.teamId];
    }
    if (Object.keys(stages).length) overlays.stages = stages;
    else delete overlays.stages;
    if (Object.keys(retiredSlugs).length) overlays.retiredSlugs = retiredSlugs;
    else delete overlays.retiredSlugs;
  }
  if (mutation.publish && editsOverlay) {
    const issues = guideOverlayIssues(context.section, current, next, context.data);
    const confirmed = "acknowledgedWarnings" in mutation ? mutation.acknowledgedWarnings ?? [] : [];
    const blocking = issues.filter(issue => issue.severity === "error" || !confirmed.includes(issue.message));
    if (blocking.length) throw new ApiError(400, blocking.map(issue => issue.message).join("；"));
  }
  const { title, opening, boardTitle, notes, blocks } = fieldEdits(context.baseline, next);
  const board = { ...(boardTitle !== undefined && { boardTitle }), ...(notes !== undefined && { notes }), ...(blocks && { blocks }) };
  const boards = { ...savedEdits.boards };
  if (Object.keys(board).length) boards[context.draftKey] = board;
  else delete boards[context.draftKey];
  const overrides = { title, opening, ...(Object.keys(boards).length && { boards }), ...(Object.keys(overlays).length && { overlays }) };
  const saved = await saveRow(storage, row, mutation, actor, overrides, changes, next, restoring,
    editsOverlay && !restoring ? current : undefined);
  return guideContentState(context, saved);
}

function requireCurrentBase(baseVersion: string, submitted?: string) {
  if (baseVersion !== submitted) throw new ApiError(409, "公开内容已更新，请比较新版后再保存");
}

function replaceSummary(blocks: ContentBlock[], summaryId: string, opening: string): ContentBlock[] {
  return blocks.map(block => block.id === summaryId ? { ...block, text: opening, elements: undefined } :
    block.children ? { ...block, children: replaceSummary(block.children, summaryId, opening) } : block);
}

function applyGuideEdits(section: Section, edits: GuideEdits): Section {
  const edited: Section = { ...section };
  if (edits.title !== undefined) edited.title = edited.ownerTitle = edits.title;
  if (edits.opening !== undefined) {
    const summary = authoredParagraphs(section).find(block => block.id === section.summaryBlockId);
    edited.ownerOpening = edits.opening;
    if (summary) edited.blocks = replaceSummary(section.blocks, summary.id, edits.opening);
    else if (edits.opening) {
      const id = `web-owner-opening-${section.id}`;
      edited.summaryBlockId = id;
      edited.blocks = [{ id, type: "text", text: edits.opening }, ...section.blocks];
    }
  }
  const editBoard = (team: Team) => {
    const update = edits.boards?.[team.id];
    if (!update) return team;
    return {
      ...team,
      ...(update.boardTitle !== undefined && { webTitle: update.boardTitle, ownerBoardTitle: update.boardTitle }),
      ...(update.notes !== undefined && { notes: update.notes, ownerNotes: update.notes }),
      ...(update.blocks && { ownerBlocks: update.blocks }),
    };
  };
  if (section.team) edited.team = editBoard(section.team);
  if (section.teams) edited.teams = section.teams.map(editBoard);
  return edited;
}

function byTarget<T extends { target: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const entries = grouped.get(row.target);
    if (entries) entries.push(row);
    else grouped.set(row.target, [row]);
  }
  return grouped;
}

async function readPublishedOwnerRows() {
  const { results } = await database().prepare("SELECT scope, target, published FROM owner_content").all<PublishedOwnerRow>();
  return results;
}

export async function exportPublishedOwnerEdits(publication: Publication, rows?: PublishedOwnerRow[]) {
  const { home, guides, announcements, overlays } = publishedOwnerEdits(publication, rows ?? await readPublishedOwnerRows());
  return { home, guides, announcements, ...(overlays.length && { guideOverlays: overlays.map(({ section, edits }) =>
    exportGuideOverlays(section, edits, overlaySeason(publication, section))) }) };
}

function overlaySeason(publication: Publication, section: Section) {
  const data = section.gameData ?? publication.season;
  return sameEdition(data.id, currentSeason.id) ? currentSeason : data;
}

function publishedOwnerEdits(publication: Publication, results: PublishedOwnerRow[]) {
  // Empty newer rows shadow inherited rows after an owner clears the published overrides.
  const rows = byTarget(results);
  const editable = publication.sections.filter(editableGuide);
  const overlays: { section: Section; edits: GuideOverlays }[] = [];
  const guides = editable.flatMap(section => {
    const row = selectedGuideRow((section.gameData ?? publication.season).id, rows.get(section.id) ?? []);
    if (!row) return [];
    const { boards, overlays: authored, ...shared }: GuideEdits = JSON.parse(row.published);
    if (authored?.unlock || authored?.stages || authored?.primaryTeamId) overlays.push({ section, edits: authored });
    const ids = new Set(sectionTeams(section).map(team => team.id));
    const activeBoards = Object.entries(boards ?? {}).filter(([id]) => ids.has(id));
    const fields = { ...shared, ...(activeBoards.length && { boards: Object.fromEntries(activeBoards) }) };
    return Object.keys(fields).length ? [{ sectionId: section.id, fields }] : [];
  });
  const homeRows = sameEdition(publication.season.id, currentPatch.seasonId) ? rows.get(homeTarget) : undefined;
  const { stored, inherited } = publishedHomeFields(
    homeRows?.find(row => row.scope === homeScope()),
    homeRows?.find(row => row.scope === inheritedHomeScope()),
  );
  const aliases = homeBoardMoves(publication);
  const homeEdits = movedHomeEdits({ ...inherited, ...stored }, aliases);
  const home = activeHomeEdits(homeEdits);
  if (home.recommendations) {
    const eligible = new Set(editable.flatMap(section => sectionTeams(section).map(team => JSON.stringify([section.id, team.id]))));
    home.recommendations = home.recommendations.filter(row => eligible.has(JSON.stringify([row.sectionId, row.teamId])));
  }
  const announcements = results.flatMap(row => {
    if (!row.target.startsWith(announcementPrefix) || row.published === "{}") return [];
    return [{ edition: row.scope, announcement: row.target.slice(announcementPrefix.length),
      fields: JSON.parse(row.published) as Partial<AnnouncementFields> }];
  });
  return { home: Object.keys(home).length ? home : undefined, guides, announcements, overlays,
    retained: retainedHomeSelections(homeEdits, aliases) };
}

export async function applyPublishedOwnerContent(publication: Publication, rows?: PublishedOwnerRow[]): Promise<Publication> {
  const { home, guides, retained, overlays } = publishedOwnerEdits(publication, rows ?? await readPublishedOwnerRows());
  if (!home && !guides.length && !overlays.length) return publication;
  const overrides = new Map(guides.map(({ sectionId, fields }) => [sectionId, fields]));
  const authored = new Map(overlays.map(({ section, edits }) => [section.id, edits]));
  const sections = publication.sections.map(section => {
    const fields = overrides.get(section.id);
    const resolved = readGuideOverlays(section, authored.get(section.id), overlaySeason(publication, section)).section;
    return fields ? applyGuideEdits(resolved, fields) : resolved;
  });
  const ownerHome = home && { introTitle: "", intro: "", blocks: [...homeContentBlocks], ...home };
  return { ...publication, sections, ...(ownerHome && { ownerHome }),
    ...(retained?.length && { retainedHomeSelections: retained }) };
}

const fieldLabels: Record<keyof GuideFields | keyof HomeFields, string> = {
  title: "攻略标题", opening: "整套进场说明", boardTitle: "棋盘名称", notes: "当前棋盘运营",
  bannerTitle: "首页标题栏", cardTitles: "推荐卡标题",
  blocks: "区块顺序", introTitle: "首页介绍标题", intro: "首页介绍", recommendations: "本版推荐", cardNotes: "攻略卡片短评",
  tierConditions: "梯队条件", tierPlacements: "梯队排位",
  unlockExample: "解锁组别", stageBoards: "过渡盘", primaryTeamId: "主线棋盘",
};
function editLabels(fields: object) {
  return Object.keys(fields).filter(key => Object.hasOwn(fieldLabels, key)).map(key => fieldLabels[key as keyof typeof fieldLabels]);
}

function publishedDetails(fields: Partial<GuideFields> | Partial<HomeFields>, sections: Map<string, Section>) {
  const blocks: Record<string, string> = { equipment: "核心配装", body: "节奏与解锁要点", conditions: "定阵条件",
    stats: "对局表现", intro: "首页介绍", recommendations: "本版推荐" };
  const details = Object.entries(fields).flatMap(([key, value]) => {
    if (typeof value !== "string" || !Object.hasOwn(fieldLabels, key)) return [];
    return [fieldLabels[key as keyof typeof fieldLabels] + " · " + (value || "已清空")];
  });
  if (fields.blocks) details.push(fields.blocks.map(key => blocks[key]).join(" → "));
  if ("cardNotes" in fields && fields.cardNotes) {
    for (const section of sections.values()) for (const board of sectionTeams(section)) {
      const note = fields.cardNotes[board.id];
      if (note !== undefined) details.push(section.title + " / " + guideBoardName(board) + " · " + (note || "已隐藏"));
    }
  }
  if ("tierConditions" in fields && fields.tierConditions) {
    for (const section of sections.values()) for (const board of sectionTeams(section)) {
      const condition = fields.tierConditions[board.id];
      if (condition === undefined) continue;
      const label = typeof condition === "string" ? condition : condition.label;
      details.push(section.title + " / " + guideBoardName(board) + " · 条件 " + (label || "已隐藏"));
    }
  }
  if ("tierPlacements" in fields && fields.tierPlacements) {
    for (const section of sections.values()) for (const board of sectionTeams(section)) {
      const placement = fields.tierPlacements[board.id];
      if (placement) details.push(section.title + " / " + guideBoardName(board) + " · " + tierPlacementText(placement));
    }
  }
  if ("recommendations" in fields && fields.recommendations) {
    const recommendations = fields.recommendations.flatMap(row => {
      const section = sections.get(row.sectionId);
      const board = section && sectionTeams(section).find(team => team.id === row.teamId);
      if (!section || !board) return [];
      return [[row.override && { pin: "置顶", include: "补入", exclude: "撤下" }[row.override],
        section.title + " / " + (guideBoardName(board) || board.name),
        row.group === "featured" ? "独立推荐" : recommendationGroups.find(group => group.id === row.group)?.label, row.tier, row.position && "组内第 " + row.position + " 位", row.timing, row.upgrade]
        .filter(Boolean).join(" · ")];
    });
    details.push(...(recommendations.length ? recommendations : ["本版推荐没有适用的人工调整"]));
  }
  return details;
}

export async function listWebEdits(publication: Publication, kind: "drafts" | "published"): Promise<WebEditEntry[]> {
  const query = kind === "drafts"
    ? "SELECT scope,target,drafts AS edits,published FROM owner_content ORDER BY target"
    : "SELECT scope,target,published AS edits,published FROM owner_content ORDER BY target";
  const { results } = await database().prepare(query).all<{ scope: string; target: string; edits: string; published: string }>();
  const entries: WebEditEntry[] = [];
  const sections = new Map(publication.sections.filter(editableGuide).map(section => [section.id, section]));
  const rows = byTarget(results);
  const selected = new Map([...sections.values()].map(section =>
    [section.id, selectedGuideRow((section.gameData ?? publication.season).id, rows.get(section.id) ?? [])]));
  const announcements = new Map(announcementEntries(publication).map(entry => [announcementId(entry), entry]));
  for (const row of results) {
    if (row.target.startsWith(announcementPrefix)) {
      const id = row.target.slice(announcementPrefix.length);
      const version = row.scope === announcementScope ? announcements.get(id) : undefined;
      const saved = JSON.parse(row.edits);
      const edits: Partial<AnnouncementFields> = kind === "drafts" ? saved[id] ?? {} : saved;
      const fields = Object.keys(edits).map(key => announcementFieldNames[key as keyof AnnouncementFields]).filter(Boolean);
      if (fields.length) entries.push({
        title: "更新公告 · " + (edits.announcementTitle ?? (version ? version.title : id)),
        fields, ...(version
          ? { href: versionUpdateLink(version.id) + (kind === "drafts" ? "&ownerEdit=1" : "") }
          : { unavailable: "该公告已归档" }),
      });
      continue;
    }
    if (row.target === homeTarget) {
      const active = row.scope === homeScope() && sameEdition(publication.season.id, currentPatch.seasonId);
      if (!active && kind === "published") continue;
      const saved = JSON.parse(row.edits);
      const home = kind === "drafts" ? saved[homeTarget] ?? {} : saved;
      const edits = activeHomeEdits(active ? movedHomeEdits(home, homeBoardMoves(publication)) : home);
      const fields = editLabels(edits);
      if (fields.length) entries.unshift({ title: "首页 · 本版推荐", fields,
        ...(active ? { href: "/?ownerEdit=1" } : { unavailable: "原赛季首页已归档" }),
        ...(kind === "published" && { details: publishedDetails(edits, sections) }) });
      continue;
    }
    const section = sections.get(row.target);
    const matchesSection = section && selected.get(section.id) === row;
    if (section && !matchesSection && guideScopePrecedence(row.scope, (section.gameData ?? publication.season).id) >= 0) continue;
    if (kind === "published" && !matchesSection) continue;
    const published: GuideEdits = JSON.parse(row.published);
    const title = published.title ?? section?.title ?? guidePublicSlug(row.target);
    if (matchesSection && published.overlays) {
      const resolved = readGuideOverlays(section, published.overlays, overlaySeason(publication, section));
      const primary = section.primaryTeamId ?? sectionTeams(section)[0]?.id;
      const issue = (teamId: string | undefined, label: string, details: string, conflict: boolean) => {
        if ((kind === "drafts") !== conflict) return;
        const board = sectionTeams(section).find(team => team.id === teamId);
        entries.push({ title, fields: [label], details: [details], ...(conflict && (board
          ? { href: canonicalGuidePath(section, board.id, { ownerEdit: "1" }) }
          : { unavailable: "当前版本没有可续改的主盘" })) });
      };
      if (resolved.unlock) issue(primary, resolved.unlock.conflict ? "线上解锁组别与仓库更新有冲突" : "解锁组别",
        resolved.unlock.content?.title ?? "已移除解锁示例", resolved.unlock.conflict);
      if (resolved.primary) {
        const board = sectionTeams(section).find(team => team.id === resolved.primary?.content);
        issue(primary, resolved.primary.conflict ? "线上主线与仓库更新有冲突" : "主线棋盘",
          board ? guideBoardName(board) : "原主线棋盘已移除", resolved.primary.conflict);
      }
      for (const edit of resolved.stages) issue(edit.parentTeamId, edit.conflict ? "线上过渡盘与仓库更新有冲突" : "过渡盘",
        edit.board.name, edit.conflict);
    }
    if (kind === "published") {
      const fields = editLabels(published);
      if (fields.length) entries.push({ title, fields, details: publishedDetails(published, sections) });
    }
    const edits = kind === "drafts" ? JSON.parse(row.edits) as Record<string, Partial<GuideFields>> : published.boards ?? {};
    const boards = new Map((matchesSection ? sectionTeams(section) : []).map(team => [team.id, team]));
    for (const [teamId, edit] of Object.entries(edits)) {
      const board = boards.get(teamId);
      if (kind === "published" && !board) continue;
      const fields = editLabels(edit);
      const editable = board?.pieces.length && section && sameEdition((section.gameData ?? publication.season).id, publication.season.id);
      if (fields.length) entries.push({ title, board: published.boards?.[teamId]?.boardTitle ??
        (board ? guideBoardName(board) || board.name : boardPublicSlug(row.target, teamId)), fields,
        ...(kind === "published" ? { details: publishedDetails(edit, sections) } :
          editable ? { href: canonicalGuidePath(row.target, teamId, { ownerEdit: "1" }) } : { unavailable: "当前版本没有可续改的原棋盘" }) });
    }
  }
  if (kind === "drafts") {
    for (const section of sections.values()) {
      for (const team of sectionTeams(section).filter(board => board.boardOverrideConflict)) {
        const href = canonicalGuidePath(section.id, team.id, { ownerEdit: "1" });
        const pending = entries.find(entry => entry.href === href);
        const issue = "线上原盘与仓库更新有冲突";
        if (pending) pending.fields.push(issue);
        else entries.push({ title: section.title, board: guideBoardName(team) || team.name, fields: [issue], href });
      }
    }
  }
  return entries;
}
