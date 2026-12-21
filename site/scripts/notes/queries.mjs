// notes 命令行的查询层：只组合网站已有函数，返回可直接转成 JSON 的普通对象。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { captureHomeRecommendations, readSiteJson, siteOrigin } from "./site.mjs";
import { siteRoot } from "./site-loader.mjs";

const repoRoot = fileURLToPath(new URL("../", siteRoot));

// ---------- 通用小工具 ----------

export function boardCell(position) {
  if (!Number.isInteger(position) || position < 0 || position > 27) return "—";
  return `${Math.floor(position / 7) + 1}-${position % 7 + 1}`;
}

const round = (value, digits = 2) => typeof value === "number" && Number.isFinite(value) ? Number(value.toFixed(digits)) : undefined;
const percent = value => typeof value === "number" && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : undefined;

export function absoluteUrl(path) {
  return path?.startsWith("/") ? siteOrigin + path : path;
}

function names(site) {
  const { mod } = site;
  const unit = id => mod.data.unitMap.get(id)?.name ?? id;
  const item = id => {
    const found = mod.data.itemMap.get(id);
    return found ? mod.gearLibrary.itemName(found) : id;
  };
  const trait = id => {
    const found = mod.data.traitMap.get(id);
    return found ? found.gameName ?? found.name : id;
  };
  return { unit, item, trait };
}

/** 与首页一致的可读攻略章节（排除编辑说明和版本更新）。 */
function guideSections(site) {
  const { mod, live } = site;
  const { readableSection, sectionTeams } = mod.documentFlow;
  return live.sections.filter(section => readableSection(section) && !mod.reading.isEditorialSection(section) &&
    !mod.versionUpdates.isVersionUpdate(section) && (section.kind === "guide" || sectionTeams(section).length));
}

function searchIndex(site) {
  site.cache ??= {};
  site.cache.searchIndex ??= new Map(site.mod.siteSearch.siteSearchGuideIndex(site.live).map(entry => [entry.section.id, entry]));
  return site.cache.searchIndex;
}

function sectionData(site, section) {
  return section.gameData ?? site.live.season;
}

function boardTeams(site, section) {
  const entry = searchIndex(site).get(section.id);
  if (entry) return entry.teams;
  const { mod } = site;
  return mod.reading.primaryFirst(mod.documentFlow.sectionTeams(section)
    .filter(board => !mod.rerollStages.isArchivedRerollBoard(section, board.id)), section.primaryTeamId);
}

function boardTierLabel(site, section, team) {
  return searchIndex(site).get(section.id)?.boardLabels.get(team.id);
}

function guideTitle(site, section) {
  return site.mod.traitNames.displayGuideName(section.title);
}

function boardLinks(site, section, team) {
  const { slugs } = site.mod;
  const path = slugs.canonicalGuidePath(section, team?.id);
  return {
    guideSlug: slugs.guidePublicSlug(section.id),
    boardSlug: team ? slugs.boardPublicSlugFor(section, team.id) : undefined,
    path,
    url: absoluteUrl(path),
  };
}

function boardSummary(site, section, team, primary) {
  const { mod } = site;
  const data = sectionData(site, section);
  const name = names(site);
  return {
    teamId: team.id,
    name: mod.reading.guideBoardName(team),
    kind: mod.reading.guideBoardKind(section, team, primary),
    population: mod.reading.boardLevel(section, team),
    tier: boardTierLabel(site, section, team),
    units: team.pieces.map(piece => name.unit(piece.unitId)),
    style: mod.reading.guideFacets(section, team, data).style || undefined,
    ...boardLinks(site, section, team),
  };
}

// ---------- 定位攻略与棋盘 ----------

function parseReference(ref) {
  const text = String(ref ?? "").trim();
  if (!text) return {};
  try {
    const url = new URL(text, siteOrigin);
    const match = /^\/guides\/([^/?#]+)/.exec(url.pathname);
    if (match && (text.includes("/guides/") || text.startsWith("http"))) {
      return { id: decodeURIComponent(match[1]), team: url.searchParams.get("team") ?? undefined };
    }
  } catch { /* 不是链接，按名称或 ID 处理 */ }
  const [id, team] = text.split(/[?#]team=|\s*[:：]\s*/);
  return { id, team: team || undefined, text };
}

function resolveDirect(site, id, team) {
  const sections = site.live.sections;
  let request = site.mod.redirects.resolveGuideRequest(id, team, sections);
  for (let hop = 0; request?.redirectTo && hop < 3; hop++) {
    const next = parseReference(request.redirectTo);
    request = site.mod.redirects.resolveGuideRequest(next.id, next.team, sections);
  }
  if (!request?.section) return;
  const teams = site.mod.documentFlow.sectionTeams(request.section);
  return { section: request.section, team: teams.find(board => board.id === request.teamId) };
}

/** 把攻略 ID、英文短名、短链、棋盘 ID 或关键词解析成具体攻略（和棋盘）。 */
export function resolveGuide(site, ref, teamRef) {
  const parsed = parseReference(ref);
  if (!parsed.id) return;
  const team = teamRef ?? parsed.team;
  const direct = resolveDirect(site, parsed.id, team);
  if (direct) return { ...direct, via: "id" };
  const { sectionTeams } = site.mod.documentFlow;
  for (const section of site.live.sections) {
    const board = sectionTeams(section).find(entry => entry.id === parsed.id);
    if (board) return { section, team: board, via: "board" };
  }
  const [best] = findGuides(site, parsed.text ?? parsed.id).rows;
  if (!best) return;
  const section = site.live.sections.find(entry => entry.id === best.sectionId);
  const board = sectionTeams(section).find(entry => entry.id === best.matchedBoards?.[0]?.teamId);
  return { section, team: board, via: "search" };
}

// ---------- 攻略搜索 ----------

/** 和首页「全部攻略」搜索同一套匹配：名称、外号、拼音、棋子、羁绊、人口、玩法。 */
export function findGuides(site, query = "") {
  const { mod } = site;
  const text = query.trim();
  const intent = mod.homeSearch.homeSearchIntent(text, "all");
  const rows = [];
  for (const section of guideSections(site)) {
    const entry = searchIndex(site).get(section.id);
    const teams = boardTeams(site, section);
    if (!teams.length) continue;
    const data = sectionData(site, section);
    const facet = mod.reading.guideFacets(section, teams[0], data);
    const matches = mod.homeSearch.matchHomeGuide(intent.text, {
      section, data, catalog: site.season, teams,
      style: mod.reading.guidePlaystyle(section) ?? facet.style,
      category: section.category === "纹章阵容" ? "纹章 转职" : "",
      augment: mod.heroAugments.heroAugmentForGuide(section),
      itemAliases: mod.rosterImport.itemAliases, scope: intent.scope, families: entry?.families ?? [],
      isTransition: board => mod.reading.guideBoardKind(section, board, teams[0]) === "过渡",
      hasCarrySample: (board, unitId, stars) => mod.carryStats.guideCarryRows(data.id, section.id, board.id)
        .some(row => row.carryId === unitId && row.stars === stars && row.slots === 3 && row.games >= mod.carryStats.carryMinGames),
    });
    if (!matches.length) continue;
    const tiers = [...new Set(teams.map(board => boardTierLabel(site, section, board)).filter(Boolean))];
    rows.push({
      sectionId: section.id,
      title: guideTitle(site, section),
      category: section.category,
      rank: matches[0].rank,
      tiers,
      boards: teams.length,
      populations: [...new Set(teams.map(board => mod.reading.boardLevel(section, board)))].sort((a, b) => a - b),
      matchedBoards: (text ? matches : matches.slice(0, 1)).map(match => ({
        teamId: match.board.id,
        name: mod.reading.guideBoardName(match.board),
        tier: boardTierLabel(site, section, match.board),
        context: match.context ?? match.unitLabel,
        url: absoluteUrl(mod.slugs.canonicalGuidePath(section, match.board.id)),
      })),
      ...boardLinks(site, section),
    });
  }
  const tierOrder = ["推荐", "次选", "待复核", "全部攻略", "英雄强化"];
  rows.sort((a, b) => b.rank - a.rank ||
    tierOrder.indexOf(a.tiers[0]) - tierOrder.indexOf(b.tiers[0]) || a.title.localeCompare(b.title, "zh-CN"));
  return { query: text, total: rows.length, rows };
}

/** 网站顶栏搜索（棋子、羁绊、装备、海克斯、攻略），结果与网站一致。 */
export async function siteSearch(site, query, exclude) {
  const response = await site.mod.siteSearch.performSiteSearch(query, exclude, site.live);
  const strip = value => JSON.parse(JSON.stringify(value, (key, entry) => key === "image" ? undefined : entry));
  const result = strip(response);
  for (const group of result.groups ?? []) {
    for (const hit of group.hits) {
      hit.url = absoluteUrl(hit.href);
      for (const list of ["holders", "carries", "examples"]) {
        for (const row of hit.gear?.[list] ?? []) row.url = absoluteUrl(row.href);
      }
    }
  }
  return result;
}

// ---------- 攻略与棋盘详情 ----------

export function guideDetail(site, ref) {
  const found = resolveGuide(site, ref);
  if (!found) return;
  const { section } = found;
  const teams = boardTeams(site, section);
  const systems = guideSystems(site, section);
  return {
    sectionId: section.id,
    title: guideTitle(site, section),
    category: section.category,
    edition: sectionData(site, section).id,
    primaryTeamId: teams[0]?.id,
    ...boardLinks(site, section),
    boards: teams.map(team => ({
      ...boardSummary(site, section, team, teams[0]),
      systems: systems.filter(system => system.boardIds.includes(team.id))
        .map(system => system.clusterId ?? (system.mean === undefined ? "无数据" : system.source)),
    })),
    systems,
  };
}

/** 攻略详情页「体系」栏：与 app/guides/[id]/page.tsx 相同的组装方式。 */
function guideSystems(site, section) {
  const { mod, live, data } = site;
  const recommendations = mod.patchRecommendations.currentPatchRecommendations(live);
  const teams = mod.documentFlow.sectionTeams(section);
  const systems = mod.variantStrip.guideSystems(section, data.familyStats, sectionData(site, section).id, data.currentPatch,
    data.placement.minGames, recommendations?.reviewedRollingPatch).map(system => {
    const boards = teams.filter(board => system.boardIds.includes(board.id));
    const sample = mod.guidePlacement.guideCorePlacement(section, boards, system.teamId, { boundOnly: true, systemOnly: true });
    if (mod.placement.isApprovedSystemSample(sample)) return { ...system, preferredCore: sample };
    if (system.stat) return system;
    const boundBoard = sample?.conditions?.teamId;
    const approvedCore = boundBoard && mod.variantStrip.approvedGuideSystemCore(sample, boundBoard, data.currentPatch.build);
    return approvedCore ? { ...system, approvedCore } : system;
  });
  return systems.map(system => {
    const stat = system.preferredCore ? undefined : system.stat;
    const core = system.preferredCore ?? system.approvedCore;
    return {
      title: mod.traitNames.displayGuideName(system.title),
      teamId: system.teamId,
      boardIds: system.boardIds,
      source: system.preferredCore ? "体系样本" : stat ? "体系聚类" : core ? "核心样本" : "暂无体系数据",
      clusterId: stat?.clusterId,
      clusterName: stat?.sourceName,
      landingTeamId: stat?.landingTeamId,
      games: stat?.games ?? core?.games,
      mean: round(stat?.mean ?? core?.mean, 3),
      topFourRate: round(stat?.topFourRate ?? core?.topFourRate, 4),
      winRate: round(stat?.winRate ?? core?.winRate, 4),
      url: stat?.url ?? core?.url,
      sampledAt: stat ? data.familyStats.updatedAt : core ? core.observedOn ?? data.placement.date : undefined,
      sampleScope: stat ? `${data.familyStats.patch} · 近 ${data.familyStats.days} 天` : [core?.patch, core?.window, core?.sampleScope].filter(Boolean).join(" · ") || undefined,
    };
  });
}

function placementView(rating, site) {
  if (!rating) return;
  const kind = site.mod.placement.placementEvidenceKind(rating);
  const kinds = { fixed: "固定盘", core: "核心样本", lineup: "名单共现", augment: "海克斯样本" };
  return {
    kind: kinds[kind] ?? kind,
    games: rating.games,
    gamesText: site.mod.gameCount.formatGameCount(rating.games),
    mean: round(rating.mean, 3),
    topFourRate: round(rating.topFourRate, 4),
    winRate: round(rating.winRate, 4),
    url: rating.url,
    queryParts: rating.queryParts,
    sampleScope: [rating.patch, rating.window, rating.sampleScope].filter(Boolean).join(" · ") || undefined,
    sampleNote: rating.sampleNote,
    sampleLabel: rating.sampleLabel,
    observedOn: rating.observedOn ?? rating.date,
    systemSample: rating.systemSample ?? undefined,
    promotionCore: rating.promotionCore ?? undefined,
    detailOnly: rating.detailOnly ?? undefined,
    population: rating.conditions?.population ?? rating.population,
    boundTeamId: rating.conditions?.teamId,
  };
}

export async function boardDetail(site, ref, teamRef) {
  const found = resolveGuide(site, ref, teamRef);
  if (!found) return;
  const { mod, data } = site;
  const { section } = found;
  const teams = boardTeams(site, section);
  const team = found.team ?? teams[0];
  if (!team) return;
  const gameData = sectionData(site, section);
  const name = names(site);
  const notes = mod.reading.readingNotes(section, team, gameData);
  const traits = mod.team.traitCounts(team.pieces, gameData.units, gameData.traits, gameData.items)
    .map(trait => ({ id: trait.id, name: trait.gameName ?? trait.name, count: trait.count, level: trait.level, active: trait.active }));
  const roleOf = unitId => notes.roles.find(role => role.units?.includes(unitId))?.label;
  const pieces = [...team.pieces].sort((a, b) => a.position - b.position).map(piece => ({
    unitId: piece.unitId, name: name.unit(piece.unitId), stars: piece.stars, cell: boardCell(piece.position), position: piece.position,
    items: piece.items.map(id => ({ id, name: name.item(id) })), role: roleOf(piece.unitId),
    alternate: piece.alternate ? { unitId: piece.alternate.unitId, name: name.unit(piece.alternate.unitId), stars: piece.alternate.stars,
      items: piece.alternate.items.map(id => ({ id, name: name.item(id) })) } : undefined,
  }));
  const systems = guideSystems(site, section).filter(system => system.boardIds.includes(team.id));
  const recommendations = mod.patchRecommendations.currentPatchRecommendations(site.live);
  const core = mod.guidePlacement.guideDirectoryCorePlacements(section, teams, data.familyStats, recommendations?.reviewedRollingPatch).get(team.id);
  const fixed = mod.guidePlacement.teamPlacement(team, section, "fixed");
  const promotion = mod.guidePlacement.teamPlacement(team, section, "promotion");
  const records = data.placement.records.filter(record => record.conditions?.teamId === team.id).map(record => placementView({
    ...record, patch: data.placement.patch, window: data.placement.window,
  }, site));
  const carries = mod.carryStats.guideCarryRows(gameData.id, section.id, team.id).map(row => ({
    carry: row.carryName ?? name.unit(row.carryId), stars: row.stars, slots: row.slots, tank: row.tankName,
    games: row.games, gamesText: mod.gameCount.formatGameCount(row.games), url: row.url, scope: row.scope,
  }));
  const decision = recommendations?.entries.find(entry => entry.sectionId === section.id && entry.teamId === team.id);
  const home = (await homeRecommendations(site)).cards.filter(card => card.sectionId === section.id && card.teamId === team.id);
  const instruments = Object.entries(team.instrumentPositions ?? {}).map(([id, position]) => ({ id, cell: boardCell(position), position }));
  return {
    sectionId: section.id,
    guide: guideTitle(site, section),
    ...boardSummary(site, section, team, teams[0]),
    revision: team.revision,
    updatedAt: team.updatedAt,
    opening: notes.opening || undefined,
    traits,
    pieces,
    instruments,
    flexSlots: team.flexSlots?.map(slot => ({ cell: boardCell(slot.position), label: slot.label })),
    otherBoards: teams.filter(board => board.id !== team.id).map(board => boardSummary(site, section, board, teams[0])),
    stats: {
      tier: boardTierLabel(site, section, team),
      systems,
      core: placementView(core, site),
      fixed: placementView(fixed, site),
      promotion: placementView(promotion, site),
      records,
      carries,
      batches: {
        family: { patch: data.familyStats.patch, build: data.familyStats.build, model: data.familyStats.model, updatedAt: data.familyStats.updatedAt },
        placement: { patch: data.placement.patch, build: data.placement.build, window: data.placement.window, date: data.placement.date, minGames: data.placement.minGames },
        carries: { patch: data.carryStats.patch, window: data.carryStats.window, updatedAt: data.carryStats.updatedAt },
      },
    },
    home: {
      onHome: home.length > 0,
      cards: home,
      decision: decision && {
        status: mod.recommendationLabels.patchRecommendationLabels[decision.status], group: groupLabel(site, decision.group),
        tier: decision.tier, override: decision.override, note: decision.note || undefined,
      },
    },
  };
}

/** 数据口径：指定了棋盘就看这一盘，否则列出攻略下每一盘。 */
export async function boardStats(site, ref, teamRef) {
  const found = resolveGuide(site, ref, teamRef);
  if (!found) return;
  const explicit = teamRef ?? parseReference(ref).team ?? (found.via === "board" ? found.team?.id : undefined);
  const teams = explicit && found.team ? [found.team] : boardTeams(site, found.section);
  const boards = [];
  for (const team of teams) boards.push(await boardDetail(site, found.section.id, team.id));
  return { sectionId: found.section.id, guide: guideTitle(site, found.section), boards };
}

// ---------- 首页推荐 ----------

function groupLabel(site, id) {
  return site.mod.familyStats.recommendationGroups.find(group => group.id === id)?.label ?? id;
}

export async function homeRecommendations(site) {
  site.cache ??= {};
  site.cache.home ??= (async () => {
    const { mod } = site;
    const captured = await captureHomeRecommendations(site);
    const cards = (captured.cards ?? []).map(card => {
      const section = site.live.sections.find(entry => entry.id === card.rating.sectionId) ??
        site.live.sections.find(entry => mod.documentFlow.sectionTeams(entry).some(board => board.id === card.team.id));
      const rating = card.rating;
      return {
        group: groupLabel(site, card.group),
        groupId: card.group,
        tier: card.tier, tierSource: card.tier ? card.dataMode ? "data" : "owner" : undefined,
        title: mod.traitNames.displayGuideName(card.title),
        sectionId: section?.id,
        teamId: card.team.id,
        board: mod.reading.guideBoardName(card.team),
        population: mod.reading.boardLevel(section, card.team),
        mean: round(rating.mean, 3),
        meanText: typeof rating.mean === "number" ? mod.familyStats.formatRecommendationMean(rating.mean) : undefined,
        games: rating.games,
        gamesText: typeof rating.games === "number" ? mod.gameCount.formatGameCount(rating.games) : undefined,
        winRate: round(rating.winRate, 4),
        topFourRate: round(rating.topFourRate, 4),
        sample: rating.clusterId !== undefined ? `体系 ${rating.clusterId}` : card.coreMean ? "核心样本" : rating.mean !== undefined ? "样本" : "无样本",
        clusterId: rating.clusterId,
        sampleScope: rating.sampleScope,
        statsUrl: rating.url,
        strategy: card.strategy,
        url: section ? absoluteUrl(mod.slugs.canonicalGuidePath(section, card.team.id)) : undefined,
      };
    });
    const groups = mod.familyStats.recommendationGroups.map(group => ({
      // autoLimit 是自动入选的名额；站主手动补入的卡片不占名额，所以一组可以多于它（独立「推荐」组除外）。
      id: group.id, label: group.label, autoLimit: mod.familyStats.homeRecommendationGroupLimit(group.id),
      cards: cards.filter(card => card.groupId === group.id),
    })).filter(group => group.cards.length);
    return {
      patch: { label: site.data.currentPatch.label, build: site.data.currentPatch.build },
      familyBatch: { patch: site.data.familyStats.patch, updatedAt: site.data.familyStats.updatedAt },
      previousBuild: captured.previousBuild ?? false,
      mode: captured.mode,
      total: cards.length,
      groups,
      cards,
    };
  })();
  return site.cache.home;
}

// ---------- 最近改动（按 git 历史） ----------

const contentFiles = ["site/data/public-preview.json", "site/data/s19-reroll-boards.json"];

function git(args) {
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args[0]} 失败：${result.stderr.trim()}`);
  return result.stdout;
}

function fileAt(rev, path) {
  const result = spawnSync("git", ["show", `${rev}:${path}`], { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return result.status === 0 ? JSON.parse(result.stdout) : undefined;
}

function boardVersions(site, preview, reroll) {
  const { sectionTeams } = site.mod.documentFlow;
  const sections = new Map();
  const bodies = new Map();
  const boards = new Map();
  const boardNames = new Map();
  for (const section of preview?.sections ?? []) {
    sections.set(section.id, section.title);
    const { teams: _teams, team: _team, ...body } = section;
    bodies.set(section.id, JSON.stringify(body));
    for (const team of sectionTeams(section)) {
      boards.set(`${section.id}:${team.id}`, JSON.stringify(team));
      boardNames.set(`${section.id}:${team.id}`, site.mod.reading.guideBoardName(team));
    }
  }
  for (const edit of [...(preview?.boardEdits ?? []), ...(preview?.boardLayouts ?? [])]) {
    const key = `${edit.sectionId}:${edit.teamId}`;
    boards.set(key, (boards.get(key) ?? "") + JSON.stringify(edit));
  }
  for (const guide of reroll ?? []) {
    for (const stage of guide.stages ?? []) {
      const key = `${guide.sectionId}:${stage.teamId}`;
      boards.set(key, (boards.get(key) ?? "") + JSON.stringify(stage));
      if (stage.name && !boardNames.has(key)) boardNames.set(key, stage.name);
    }
  }
  return { sections, bodies, boards, boardNames };
}

/** 对比两版攻略快照（public-preview.json + s19-reroll-boards.json），列出新增、改动和下线的攻略与棋盘。 */
export function contentDiff(site, beforeFiles, afterFiles) {
  const { sectionTeams } = site.mod.documentFlow;
  const current = new Map(site.live.sections.map(section => [section.id, section]));
  const before = boardVersions(site, beforeFiles.preview, beforeFiles.reroll);
  const after = boardVersions(site, afterFiles.preview, afterFiles.reroll);
  const title = (sectionId, version) => current.get(sectionId) ? guideTitle(site, current.get(sectionId)) : version.sections.get(sectionId);
  const describe = (key, version) => {
    const [sectionId, teamId] = key.split(":");
    const section = current.get(sectionId);
    const team = section && sectionTeams(section).find(board => board.id === teamId);
    return {
      sectionId, teamId, guide: title(sectionId, version),
      board: team ? site.mod.reading.guideBoardName(team) : version.boardNames.get(key),
      url: section && team ? absoluteUrl(site.mod.slugs.canonicalGuidePath(section, teamId)) : undefined,
    };
  };
  return {
    addedGuides: [...after.sections.keys()].filter(id => !before.sections.has(id)).map(sectionId => ({ sectionId, title: title(sectionId, after) })),
    changedGuides: [...after.bodies].filter(([id, body]) => before.bodies.has(id) && before.bodies.get(id) !== body)
      .map(([sectionId]) => ({ sectionId, title: title(sectionId, after) })),
    removedGuides: [...before.sections.keys()].filter(id => !after.sections.has(id)).map(sectionId => ({ sectionId, title: before.sections.get(sectionId) })),
    addedBoards: [...after.boards.keys()].filter(key => !before.boards.has(key)).map(key => describe(key, after)),
    changedBoards: [...after.boards].filter(([key, value]) => before.boards.has(key) && before.boards.get(key) !== value).map(([key]) => describe(key, after)),
    removedBoards: [...before.boards.keys()].filter(key => !after.boards.has(key)).map(key => describe(key, before)),
  };
}

export function recentChanges(site, { days = 7, since } = {}) {
  // git 把纯日期理解成「那天的此刻」，补上 00:00 才是从那天开头算起。
  const after = since ? (/^\d{4}-\d{2}-\d{2}$/.test(since) ? `${since} 00:00:00` : since) : `${days} days ago`;
  const label = since ? `${since} 以来` : `近 ${days} 天`;
  const log = git(["log", `--since=${after}`, "--format=%H%x1f%h%x1f%cI%x1f%s", "--", ...contentFiles]).trim();
  const commits = log ? log.split("\n").map(line => {
    const [sha, short, date, subject] = line.split("\x1f");
    return { sha, short, date, subject };
  }) : [];
  const files = rev => ({ preview: fileAt(rev, contentFiles[0]), reroll: fileAt(rev, contentFiles[1]) });
  const results = commits.map(commit => {
    const pr = /\(#(\d+)\)\s*$/.exec(commit.subject)?.[1];
    return { ...commit, pr: pr ? Number(pr) : undefined, ...contentDiff(site, files(commit.sha + "^"), files(commit.sha)) };
  });
  return { since: label, commits: results };
}

// ---------- 数据健康 ----------

function runStatus() {
  const result = spawnSync(process.execPath, ["scripts/run-data-refresh.mjs", "--status", "--json"],
    { cwd: fileURLToPath(siteRoot), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (!result.stdout.trim()) throw new Error(`data:status 没有返回结果：${result.stderr.trim()}`);
  return { ...JSON.parse(result.stdout), exitCode: result.status };
}

export async function dataHealth(site, { online = false } = {}) {
  const alertsModule = await import(new URL("scripts/check-refresh-alerts.mjs", siteRoot).href);
  const optional = path => existsSync(new URL(path, siteRoot)) ? readSiteJson(path) : undefined;
  const { data } = site;
  const [current, trends, family, bindings, recommendations, review] = [
    data.currentPatch, readSiteJson("data/comp-trends.json"), data.familyStats, data.familyMap,
    optional("data/patch-recommendations.json"), optional("outputs/family-review/review.json"),
  ];
  const [upstream, github] = online ? await Promise.all([
    alertsModule.checkUpstream(current, family),
    alertsModule.checkGithubAlerts(undefined, fetch, { current, family }),
  ]) : [undefined, undefined];
  const mainSuggestions = site.mod.mainSuggestions.guideMainSuggestions(site.live, family, data.placement, current,
    site.mod.patchRecommendations.currentPatchRecommendations(site.live)?.reviewedRollingPatch);
  const report = alertsModule.summarizeRefresh({
    current, trends, family, bindings, placement: data.placement, recommendations, review, upstream, mainSuggestions,
  });
  if (github) {
    report.alerts.push(...github.alerts);
    report.warnings.push(...github.warnings);
  }
  const status = runStatus();
  const reviewBoards = [];
  for (const section of guideSections(site)) {
    for (const team of boardTeams(site, section)) {
      if (boardTierLabel(site, section, team) !== "待复核") continue;
      reviewBoards.push({
        guide: guideTitle(site, section), board: site.mod.reading.guideBoardName(team), sectionId: section.id, teamId: team.id,
        url: absoluteUrl(site.mod.slugs.canonicalGuidePath(section, team.id)),
      });
    }
  }
  return {
    patch: { label: current.label, build: current.build, seasonId: current.seasonId, effectiveAt: current.effectiveAt, queue: current.queue },
    status: { modules: status.modules, warnings: status.warnings ?? [], errors: status.errors ?? [], exitCode: status.exitCode },
    alerts: {
      online, alerts: report.alerts, warnings: report.warnings, latestSample: report.latestSample,
      upstream: report.upstreamStatus, clues: report.clues,
    },
    review: {
      familyReview: review ? { updatedAt: review.updatedAt, patch: review.patch, items: review.review ?? [] } : undefined,
      boards: reviewBoards,
    },
  };
}

// ---------- 资料：英雄、羁绊、装备、海克斯 ----------

function findUnit(site, query) {
  const key = site.mod.guideSearch.guideSearchKey(query);
  const units = site.season.units;
  const terms = unit => site.mod.unitSearch.unitSearchNames(unit).map(site.mod.guideSearch.guideSearchKey);
  return units.find(unit => unit.id === query) ?? units.find(unit => terms(unit).includes(key)) ??
    units.find(unit => terms(unit).some(term => term.includes(key)));
}

function findTrait(site, query) {
  const key = site.mod.guideSearch.guideSearchKey(query);
  const traits = site.season.traits;
  const terms = trait => site.mod.guideSearch.guideTraitNames(trait).map(site.mod.guideSearch.guideSearchKey);
  return traits.find(trait => trait.id === query) ?? traits.find(trait => terms(trait).includes(key)) ??
    traits.find(trait => terms(trait).some(term => term.includes(key)));
}

export async function heroInfo(site, query) {
  const unit = findUnit(site, query);
  if (!unit) return;
  const { mod, data } = site;
  const name = names(site);
  const result = data.heroStats.rows[unit.id];
  const ranks = mod.heroInsights.rankHeroes(site.season.units, data.heroStats.rows, data.heroStats.minGames);
  const items = mod.heroInsights.commonHeroItems(mod.data.itemMap, data.itemWearers.items, data.itemWearers.minGames)[unit.id] ?? [];
  const guides = findGuides(site, unit.name).rows;
  return {
    id: unit.id, name: unit.name, english: unit.nameEn, cost: unit.cost,
    traits: unit.traits.map(id => name.trait(id)),
    aliases: [...new Map(mod.unitSearch.unitSearchNames(unit).filter(alias => alias !== unit.name).map(alias => [alias.toLowerCase(), alias])).values()],
    abilityName: unit.abilityName, ability: unit.ability, mana: unit.mana,
    unlock: unit.unlock?.text,
    stats: result && {
      games: result.games, gamesText: mod.gameCount.formatGameCount(result.games), mean: round(result.mean, 3),
      topFourRate: round(result.top4Rate, 4), winRate: round(result.winRate, 4),
      costRank: ranks.get(unit.id), source: `${data.heroStats.source} · ${data.heroStats.version} · 近 ${data.heroStats.days} 天`,
      updatedAt: data.heroStats.updatedAt, url: data.heroStats.sourceUrl,
    },
    commonItems: items.map(row => ({
      item: name.item(row.itemId), games: row.games, gamesText: mod.gameCount.formatGameCount(row.games), mean: round(row.mean, 3),
      placementDelta: round(row.placementDelta, 3),
    })),
    guides: guides.slice(0, 12).map(row => ({ title: row.title, tiers: row.tiers, board: row.matchedBoards[0]?.name, context: row.matchedBoards[0]?.context, url: row.matchedBoards[0]?.url ?? row.url })),
    url: absoluteUrl("/heroes?" + new URLSearchParams({ unit: unit.id })),
  };
}

export async function traitInfo(site, query) {
  const trait = findTrait(site, query);
  if (!trait) return;
  const { mod, data } = site;
  const reference = data.traitReference[trait.id] ?? {};
  const counts = data.traitStats.rows?.[trait.id] ?? {};
  const members = site.season.units.filter(unit => unit.traits.includes(trait.id)).sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, "zh-CN"));
  const tiers = (reference.tiers?.length ? reference.tiers : trait.thresholds.map(min => ({ min }))).map(tier => {
    const stats = mod.traitPerformance.tierPerformance(counts[String(tier.min)]);
    return {
      count: tier.min, description: tier.description,
      games: stats?.games, gamesText: stats ? mod.gameCount.formatGameCount(stats.games) : undefined,
      mean: round(stats?.mean, 3), topFourRate: round(stats?.top4, 4), winRate: round(stats?.win, 4),
    };
  });
  const guides = findGuides(site, trait.gameName ?? trait.name).rows;
  return {
    id: trait.id, name: trait.gameName ?? trait.name, summary: reference.summary ?? trait.description,
    thresholds: trait.thresholds,
    members: members.map(unit => ({ id: unit.id, name: unit.name, cost: unit.cost })),
    memberBonuses: reference.memberBonuses?.map(bonus => ({ unit: bonus.unitId && names(site).unit(bonus.unitId), effect: bonus.effect, condition: bonus.condition })),
    emblem: reference.emblem?.name,
    tiers,
    statsSource: `${data.traitStats.queue} ${data.traitStats.patch} · 近 ${data.traitStats.days} 天`,
    statsUpdatedAt: data.traitStats.asOf,
    guides: guides.slice(0, 12).map(row => ({ title: row.title, tiers: row.tiers, url: row.matchedBoards[0]?.url ?? row.url })),
    url: absoluteUrl("/traits?" + new URLSearchParams({ trait: trait.id })),
  };
}

export async function itemInfo(site, query) {
  const search = await siteSearch(site, query);
  const hit = search.groups?.find(group => group.kind === "gear")?.hits[0];
  if (!hit) return;
  const { mod, data } = site;
  const item = mod.data.itemMap.get(hit.id);
  const reference = data.itemReference.items?.[hit.id] ?? data.emblemEquipment.items?.[hit.id];
  const gear = hit.gear ?? {};
  return {
    id: hit.id, name: hit.name, type: hit.detail,
    description: reference?.description ?? item?.description,
    stats: reference?.stats,
    components: (item?.components ?? []).map(id => names(site).item(id)),
    sample: gear.totalGames !== undefined ? { games: gear.totalGames, gamesText: mod.gameCount.formatGameCount(gear.totalGames), source: gear.snapshot?.label, url: gear.snapshot?.href } : undefined,
    holders: (gear.holders ?? []).map(row => ({ name: row.name, games: row.games, gamesText: mod.gameCount.formatGameCount(row.games), mean: round(row.mean, 3), url: row.url })),
    holderOrder: gear.holderOrder,
    carries: (gear.carries ?? []).map(row => ({ name: row.name, games: row.games, gamesText: mod.gameCount.formatGameCount(row.games), mean: round(row.mean, 3), note: row.detail, url: row.url })),
    guides: (gear.examples ?? []).map(row => ({ name: row.name, tier: row.category, detail: row.detail, mean: round(row.mean, 3), games: row.games, url: row.url })),
    routeNote: gear.routeNote,
    url: hit.url,
  };
}

export function augmentInfo(site, query) {
  const { data, mod } = site;
  const key = mod.guideSearch.guideSearchKey(query);
  const rows = data.augmentCatalog.rows;
  const termsOf = row => [row.name, row.english, row.id].filter(Boolean).map(mod.guideSearch.guideSearchKey);
  const entry = rows.find(row => termsOf(row).includes(key)) ?? rows.find(row => termsOf(row).some(term => term.includes(key)));
  const matchingHero = data.heroAugments.find(row => [row.label, row.name, row.id].some(text => text && mod.guideSearch.guideSearchKey(text).includes(key)));
  const hero = matchingHero && mod.heroAugments.heroAugmentForUnit(matchingHero.unitId, site.season.id);
  if (!entry && !hero) return;
  // 与海克斯页（app/augments/page.tsx + AugmentLibrary）同一取数：只认当前赛季、当前补丁的选取快照。
  const library = mod.augmentLibrary;
  const edition = library.currentAugmentEdition(data.currentPatch);
  const results = library.currentSelectionSnapshot(library.selectionSnapshots(data.augmentResults), edition.season, edition.realm, edition.patch);
  const result = entry && results?.rows.find(row => (!edition.launchTransition || (row.games ?? 0) >= 100) &&
    library.matchSelectionEntry(row, rows)?.id === entry.id);
  return {
    id: entry?.id ?? hero.id, name: entry?.name ?? hero.label, english: entry?.english ?? hero.name,
    rarity: entry?.rarity ?? hero.rarity, rounds: entry?.rounds ?? (hero ? [hero.round] : []),
    effect: hero?.effect ?? entry?.effect ?? hero?.ability, kind: entry?.kind,
    heroAugment: hero && { unit: names(site).unit(hero.unitId), role: hero.role,
      gear: hero.gear?.map(entry => ({ label: entry.label, items: entry.items.map(id => names(site).item(id)), note: entry.note })) },
    stats: result && { grade: result.grade, mean: round(result.mean, 3), topFourRate: round(result.top4, 4), games: result.games,
      source: results.sourceName, scope: results.scope, date: results.date, url: results.source },
    statsNote: result ? undefined : "当前赛季补丁暂无海克斯选取战绩（网站海克斯页同样不显示）",
    url: absoluteUrl("/augments?" + new URLSearchParams({ id: entry?.id ?? hero.id })),
  };
}

export { percent };
