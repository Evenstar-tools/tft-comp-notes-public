import { contentHistoryTime } from "@/domain/content-history";
import { season } from "@/data";
import currentPatch from "@/data/current-patch.json";
import placement from "@/data/guide-placement.json";
import { sectionTeams } from "@/domain/document-flow";
import { guideBoardSearchAliases, resolveGuideSectionId } from "@/domain/guide-slugs";
import { guideSearchKey } from "@/domain/guide-search";
import { currentFixedBoardStats, type PlacementBatch } from "@/domain/guide-placement";
import { mergedGuideIds } from "@/domain/legacy-guide-redirects";
import type { RepositoryBoardRevision } from "@/domain/publication-record";
import { composeWebGuide, webGuideIssues, type WebGuideBoardSummary, type WebGuideDraft, type WebGuideInput, type WebGuideIssue } from "@/domain/web-guide";
import { usedPopulation } from "@/domain/team";
import { ApiError, database, type SignedInUser } from "./access";
import { recordAudit } from "./auth/audit";
import { contentRevisionWrites, readContentHistory, readContentRevision, webGuideHistoryKey } from "./content-history";
import { webGuidePublicationEventJson, webGuideRecording, withWebGuideRecording, type WebGuidePublicationEvent } from "./web-guide-recording";
import { installPublication, publishedSnapshotSource, expectedSnapshotId } from "./publication";
import { readSavedTeam } from "./teams";

type Row = { slug: string; body: string; revision: number; updated_by: string; updated_at: number; published_revision: number | null };
export type WebGuideSummary = {
  slug: string; title: string; revision: number; updatedBy: string; updatedAt: number; teamIds: string[];
  publicationId: string; liveRevision?: number;
  status: "draft" | "live" | "changed" | "offline";
  boards: WebGuideBoardSummary[];
};

const readDraft = (row: Row) => JSON.parse(row.body) as WebGuideDraft;

async function row(slug: string) {
  return await database().prepare("SELECT * FROM web_guides WHERE slug=?").bind(slug).first<Row>();
}

export async function listWebGuides(): Promise<WebGuideSummary[]> {
  const [{ results }, { publication }] = await Promise.all([
    database().prepare("SELECT * FROM web_guides ORDER BY updated_at DESC").all<Row>(),
    publishedSnapshotSource(),
  ]);
  const live = new Map(publication.webGuides?.map(guide => [guide.id, guide]));
  return results.map(entry => {
    const draft = readDraft(entry);
    const active = live.get(entry.slug);
    // Legacy snapshots predate revision markers. Compare the rendered guide without first-seen dates.
    const comparable = (value: unknown) => JSON.stringify(value, (key, item) => key === "recordedAt" ? undefined : item);
    const liveRevision = active?.webGuideRevision ?? (active && entry.published_revision === entry.revision &&
      comparable(active) === comparable(composeWebGuide(draft, season)) ? entry.revision : undefined);
    const boards: WebGuideBoardSummary[] = draft.boards.map(({ team, stats }) => {
      const sample = stats !== false && currentFixedBoardStats(placement as PlacementBatch, currentPatch.build, season.id, team);
      return {
        teamId: team.id, name: team.name, population: usedPopulation(team.pieces),
        stats: stats === false ? "off" : sample ? { mean: sample.mean ?? null, games: sample.games } : "pending",
      };
    });
    return {
      slug: entry.slug, title: draft.title, teamIds: boards.map(board => board.teamId), boards,
      revision: entry.revision, updatedBy: entry.updated_by, updatedAt: entry.updated_at,
      publicationId: publication.id, liveRevision,
      status: !active ? (entry.published_revision === null ? "draft" : "offline")
        : liveRevision === entry.revision ? "live" : "changed",
    };
  });
}

export async function readWebGuide(slug: string) {
  const entry = await row(slug);
  if (!entry) throw new ApiError(404, "找不到这篇网页攻略");
  const draft = readDraft(entry);
  return { draft, revision: entry.revision, issues: await checkDraft(draft) };
}

// Boards come from the author's library when they pick them, otherwise the
// copy already saved in the draft (another member may be finishing it).
async function resolveBoards(user: SignedInUser, input: WebGuideInput, previous: WebGuideDraft | null) {
  const ids = input.boards.map(board => board.teamId);
  if (new Set(ids).size !== ids.length) throw new ApiError(400, "同一张棋盘不能加两次");
  const saved = new Map(previous?.boards.map(({ team }) => [team.id, team]));
  const refresh = new Set(input.refreshTeamIds);
  const libraryIds = ids.filter(id => refresh.has(id) || !saved.has(id));
  const { results } = libraryIds.length ? await database().prepare(
    "SELECT body, revision FROM teams WHERE owner_id=? AND id IN (SELECT value FROM json_each(?))",
  ).bind(user.userId, JSON.stringify(libraryIds)).all<{ body: string; revision: number }>() : { results: [] };
  const library = new Map(results.map(entry => readSavedTeam(entry)).map(team => [team.id, team]));
  return input.boards.map(({ teamId, carry, tank, second, stats }) => {
    const team = refresh.has(teamId) || !saved.has(teamId) ? library.get(teamId) : saved.get(teamId);
    if (!team) throw new ApiError(400, "有一张棋盘不在你的阵容库里，请先在编辑器里存到云端");
    return { team: { ...team }, carry, tank, ...(second?.length && { second }), ...(stats === false && { stats }) };
  });
}

function requireWebGuideRevision(entry: Row | null, expectedRevision: number) {
  if (!entry || entry.revision !== expectedRevision)
    throw new ApiError(409, "这篇攻略刚被其他人改过，请刷新后再保存");
  return entry;
}

export async function readWebGuideHistory(slug: string, params?: URLSearchParams) {
  if (!await row(slug)) throw new ApiError(404, "找不到这篇网页攻略");
  return readContentHistory<WebGuideDraft>(webGuideHistoryKey(slug), params);
}

export async function restoreWebGuide(user: SignedInUser, slug: string, id: string, expectedRevision: number) {
  const current = requireWebGuideRevision(await row(slug), expectedRevision);
  const previous = await readContentRevision<WebGuideDraft>(webGuideHistoryKey(slug), id);
  if (!previous) throw new ApiError(404, "找不到这个历史版本");
  const saved = await writeWebGuideDraft(user, previous.fields, current, "restore");
  await recordAudit(user, "content.restore", `guide:${slug}`, `把网页攻略恢复成了 ${contentHistoryTime(previous.at)} 的版本`);
  return { ...saved, draft: previous.fields };
}

export async function saveWebGuide(user: SignedInUser, input: WebGuideInput, expectedRevision: number | null) {
  const current = await row(input.slug);
  if (expectedRevision === null && current) throw new ApiError(409, `网址短名「${input.slug}」已有网页攻略，请换一个或打开原稿`);
  if (expectedRevision !== null) requireWebGuideRevision(current, expectedRevision);
  if (expectedRevision === null) {
    const { taken } = await takenSlugs();
    const title = taken(input.slug);
    if (title) throw new ApiError(409, `网址短名「${input.slug}」已被「${title}」使用，请换一个`);
  }
  const { refreshTeamIds: _refreshTeamIds, ...fields } = input;
  const draft: WebGuideDraft = { ...fields, boards: await resolveBoards(user, input, current ? readDraft(current) : null) };
  const result = await writeWebGuideDraft(user, draft, current, "draft");
  await recordAudit(user, current ? "guide.edit" : "guide.create", `guide:${input.slug}`, `${current ? "修改" : "新建"}了网页攻略「${input.title}」`);
  return result;
}

async function writeWebGuideDraft(user: SignedInUser, draft: WebGuideDraft, current: Row | null, kind: "draft" | "restore") {
  const { slug } = draft;
  const issues = await checkDraft(draft);
  const db = database();
  const now = Date.now();
  const revision = (current?.revision ?? 0) + 1;
  const body = JSON.stringify(draft);
  const write = current
    ? db.prepare("UPDATE web_guides SET body=?, revision=revision+1, updated_by=?, updated_at=? WHERE slug=? AND revision=?")
      .bind(body, user.displayName, now, slug, current.revision)
    : db.prepare("INSERT OR IGNORE INTO web_guides (slug, body, revision, updated_by, updated_at) VALUES (?,?,1,?,?)")
      .bind(slug, body, user.displayName, now);
  const [result] = await db.batch([write, ...contentRevisionWrites(webGuideHistoryKey(slug), revision, kind, draft, user, now)]);
  if (!result.meta.changes) {
    throw new ApiError(409, !current
      ? `网址短名「${slug}」已有网页攻略，请换一个或打开原稿`
      : "这篇攻略刚被其他人改过，请刷新后再保存");
  }
  return { revision, issues };
}

async function takenSlugs(own?: string) {
  const { publication } = await publishedSnapshotSource();
  const web = new Set(publication.webGuides?.map(guide => guide.id) ?? []);
  const others = publication.sections.filter(section => section.id !== own || !web.has(section.id));
  const taken = (slug: string) => {
    const section = others.find(entry => entry.id === slug || entry.id === resolveGuideSectionId(slug));
    if (section) return section.title;
    if (mergedGuideIds.includes(slug) || (/^\d{4}$/.test(slug) && mergedGuideIds.includes("sample-block-" + slug)))
      return "已合并的旧攻略";
  };
  return { others, taken };
}

// The first short name no published guide, merged guide or web draft uses.
export async function freeWebGuideSlug(base: string) {
  const { taken } = await takenSlugs();
  for (let index = 1; index < 50; index++) {
    const slug = index === 1 ? base : `${base}-${index}`;
    if (!taken(slug) && !(await row(slug))) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

async function checkDraft(draft: WebGuideDraft): Promise<WebGuideIssue[]> {
  const { others, taken } = await takenSlugs(draft.slug);
  const issues = webGuideIssues(draft, season, taken);
  for (const board of draft.boards) {
    const owner = others.find(section => sectionTeams(section).some(team => team.id === board.team.id));
    if (owner) issues.push({ severity: "error", board: board.team.name, message: `这张棋盘已用在「${owner.title}」，请在编辑器里复制成新棋盘再加入` });
  }
  for (const alias of draft.aliases ?? []) {
    const term = guideSearchKey(alias);
    const owner = others.find(section => [section.title, ...(section.searchAliases ?? []),
      ...sectionTeams(section).flatMap(team => guideBoardSearchAliases(section.id, team.id))].some(name => guideSearchKey(name) === term));
    if (owner) issues.push({ severity: "warning", message: `外号「${alias}」和「${owner.title}」重名，搜索时两篇都会出现` });
  }
  return issues;
}

async function installWebGuides(user: SignedInUser,
  change: (guides: NonNullable<RepositoryBoardRevision["webGuides"]>, publishedAt: string) => RepositoryBoardRevision["webGuides"],
  webGuide?: { draft: WebGuideDraft; revision: number },
  withdraw?: GuideChange,
) {
  const { publication, repository, storedWebGuides } = await publishedSnapshotSource();
  if (withdraw) {
    if (withdraw.publicationId !== publication.id) throw new ApiError(409, "发布版本已变化，请重新核对下线范围");
    if (!publication.webGuides?.some(guide => guide.id === withdraw.slug)) throw new ApiError(409, "这篇攻略当前没有上线");
  }
  const id = crypto.randomUUID();
  const publishedAt = new Date().toISOString();
  const webGuides = change((repository ? storedWebGuides : publication.webGuides) ?? [], publishedAt) ?? [];
  if (repository) {
    await installPublication({
      kind: "repository-board-revision", id, previousId: publication.id, publishedAt,
      boardOverrides: publication.boardOverrides ?? [], ...(webGuides.length && { webGuides }),
    }, user, { webGuide, withdraw });
  } else {
    // An older full snapshot is live: keep it whole and swap the web guides inside it.
    const previous = new Set(publication.webGuides?.map(guide => guide.id) ?? []);
    const sections = publication.sections.filter(section => !previous.has(section.id));
    await installPublication({ ...publication, id, previousId: publication.id, publishedAt,
      sections: [...sections, ...webGuides], webGuides }, user, { webGuide, withdraw });
  }
  return id;
}

export async function publishWebGuide(user: SignedInUser, slug: string, expectedRevision: number, confirmWarnings: boolean) {
  const entry = await row(slug);
  if (!entry || entry.revision !== expectedRevision) throw new ApiError(409, "这篇攻略刚被其他人改过，请刷新后再发布");
  const draft = readDraft(entry);
  const issues = await checkDraft(draft);
  const errors = issues.filter(issue => issue.severity === "error");
  if (errors.length) throw new ApiError(400, `还有 ${errors.length} 处需要先改好：${errors[0].board ? errors[0].board + "：" : ""}${errors[0].message}`);
  if (issues.length && !confirmWarnings) throw new ApiError(409, "还有提示没有确认，请逐条核对后勾选确认再发布");
  const rawSection = { ...composeWebGuide(draft, season), webGuideRevision: entry.revision };
  const first = entry.published_revision === null;
  const { results } = first ? { results: [] } : await database().prepare(`
    SELECT ${webGuidePublicationEventJson} AS event
    FROM owner_content_revisions AS entry
    WHERE entry.scope='web_guide' AND entry.kind='publish' AND entry.target=? AND entry.draft_key=?
  `).bind(slug, slug).all<{ event: string }>();
  const history = webGuideRecording(results.map(({ event }) => JSON.parse(event) as WebGuidePublicationEvent)).get(slug);
  let section: ReturnType<typeof composeWebGuide> = rawSection;
  await installWebGuides(user, (guides, at) => {
    const previous = guides.find(guide => guide.id === slug);
    section = withWebGuideRecording(rawSection, history, previous, { at, first });
    return [...guides.filter(guide => guide.id !== slug), section];
  }, { draft, revision: entry.revision });
  await recordAudit(user, "guide.publish", `guide:${slug}`, `发布了网页攻略「${draft.title}」`);
  return section;
}

type GuideChange = Pick<WebGuideSummary, "slug" | "revision" | "updatedAt" | "publicationId">;

export async function unpublishWebGuide(user: SignedInUser, expected: GuideChange) {
  const { slug } = expected;
  await installWebGuides(user, guides => guides.filter(guide => guide.id !== slug), undefined, expected);
  await recordAudit(user, "guide.unpublish", `guide:${slug}`, `下线了网页攻略「${slug}」`);
}

export async function deleteWebGuide(user: SignedInUser, { slug, revision, updatedAt, publicationId }: GuideChange) {
  const { publication } = await publishedSnapshotSource();
  if (publication.id !== publicationId) throw new ApiError(409, "发布版本已变化，请重新核对草稿");
  const expected = await expectedSnapshotId(publicationId);
  if (publication.webGuides?.some(guide => guide.id === slug)) throw new ApiError(409, "请先下线再删除");
  const db = database();
  const key = webGuideHistoryKey(slug);
  const [result] = await db.batch([
    db.prepare(`DELETE FROM web_guides WHERE slug=? AND revision=? AND updated_at=?
      AND (SELECT value FROM settings WHERE key='published_id') IS ?`).bind(slug, revision, updatedAt, expected),
    // Preserve the deleted guide's history without attaching it to a future guide with the same short name.
    db.prepare("UPDATE owner_content_revisions SET target=? WHERE changes()=1 AND scope=? AND target=? AND draft_key=?")
      .bind(`${slug}/${crypto.randomUUID()}`, key.scope, key.target, key.draftKey),
  ]);
  if (!result.meta.changes) throw new ApiError(409, "草稿或发布版本已变化，请重新核对");
  await recordAudit(user, "guide.delete", `guide:${slug}`, `删除了网页攻略草稿「${slug}」`);
}
