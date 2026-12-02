import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { sectionTeams } from "../domain/document-flow.ts";
import { recommendationGroups, recommendationTiers } from "../domain/guide-family-stats.ts";
import { editionScope } from "../domain/version-updates.ts";
import { prepareFamilyPublication } from "./export-family-catalog.mjs";

const dataRoot = new URL("../data/", import.meta.url);
const openingGroups = new Set(recommendationGroups.map(({ id }) => id));
const officialSource = /^(?:[^.]+\.)*(?:leagueoflegends\.com|riotgames\.com)$|^lol\.qq\.com$/;
const siteExplorer = "https://www.metatft.com/explorer";
const boardId = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const openingCardId = new RegExp("^guide-card-patch-([a-zA-Z0-9_-]+)-(" + boardId + ")$");
const htmlEntities = { amp: "&", quot: '"', "#x27": "'", "#39": "'", lt: "<", gt: ">" };
const cardText = html => html.replace(/<[^>]*>/g, "").replace(/&(amp|quot|#x27|#39|lt|gt);/gi,
  (_, name) => htmlEntities[name.toLowerCase()]).trim();

export function readOpeningRecommendations(html) {
  let group;
  const cards = [];
  for (const match of html.matchAll(/<(section|article)\b[^>]*>/g)) {
    const [tag, name] = match;
    const classes = /\sclass="([^"]*)"/.exec(tag)?.[1].split(/\s+/) ?? [];
    if (name === "section" && classes.includes("home-patch-group")) {
      group = /\saria-labelledby="home-patch-([a-zA-Z0-9]+)"/.exec(tag)?.[1];
      if (!openingGroups.has(group)) throw new Error("本版推荐含无法识别的分组");
    } else if (name === "article" && classes.includes("home-patch-card")) {
      if (!group) throw new Error("本版推荐缺少分组");
      const identity = openingCardId.exec(/\sid="([^"]+)"/.exec(tag)?.[1] ?? "");
      if (!identity) throw new Error("本版推荐含无法识别的棋盘标识");
      const [id, sectionId, teamId] = identity;
      const tier = /\sdata-tier="([^"]+)"/.exec(tag)?.[1];
      const start = match.index + tag.length;
      const closing = html.indexOf("</article>", start);
      const body = closing >= 0 ? html.slice(start, closing) : "";
      const advice = new RegExp(`<dl\\b[^>]*\\sid="${id}-note"[^>]*>([\\s\\S]*?)</dl>`).exec(body)?.[1] ?? "";
      const textByLabel = new Map([...advice.matchAll(/<dt>(时机|升等)<\/dt><dd>([\s\S]*?)<\/dd>/g)]
        .map(([, label, text]) => [label, cardText(text)]));
      const note = new RegExp(`<p\\b[^>]*\\sid="${id}-note"[^>]*>([\\s\\S]*?)</p>`).exec(body)?.[1];
      cards.push({ sectionId, teamId, group, ...(recommendationTiers.includes(tier) && { tier }),
        ...(textByLabel.has("时机") && { timing: textByLabel.get("时机") }),
        ...(textByLabel.has("升等") && { upgrade: textByLabel.get("升等") }),
        ...(note !== undefined && { note: cardText(note) }) });
    }
  }
  if (!cards.length || new Set(cards.map(card => card.teamId)).size !== cards.length) {
    throw new Error("无法从正式站读取完整的本版推荐名单");
  }
  return cards;
}

function checkLaunchInputs(previous, patch, season, now) {
  if (previous.seasonId !== "s19-pbe" || patch.seasonId !== "s19-live" ||
      !(patch.queue === undefined || ["1100", "RANKED", "RANKED_TFT"].includes(String(patch.queue).toUpperCase())) ||
      patch.metaTftPatch?.patch !== "19.1" || (patch.metaTftPatch.bPatch ?? "") !== "" ||
      !/^[1-9]\d*$/.test(patch.build) ||
      !/^\d{4}-\d{2}-\d{2}T/.test(patch.effectiveAt) ||
      !(Date.parse(patch.effectiveAt) > Date.parse(previous.effectiveAt)) || !(Date.parse(patch.effectiveAt) <= now) ||
      !/^[a-z0-9-]+$/.test(patch.updateId ?? "")) throw new Error("请提供已经生效的 S19 正式服首版构建和实装时间");
  const source = new URL(patch.sourceUrl);
  if (source.protocol !== "https:" || !officialSource.test(source.hostname))
    throw new Error("sourceUrl 须指向本次实装的 Riot 或国服公告");
  if (!new RegExp("^s19-live-19\\.1\\.\\d+\\." + patch.build + "$").test(season.id) ||
      ![season.units, season.traits, season.items].every(rows => Array.isArray(rows) && rows.length)) {
    throw new Error("请提供与实装构建匹配且已复核的正式服赛季资料");
  }
}

const boardKey = (sectionId, teamId) => JSON.stringify([sectionId, teamId]);

function launchBoardEvidence(previous, { catalog, boardQuery }) {
  const { seasonId, build } = previous.patch;
  if (catalog?.seasonId !== previous.publication.season.id || catalog.build !== build || !Array.isArray(catalog.boards))
    throw new Error("公开棋盘目录与切服前的赛季或构建不符");
  if (boardQuery?.seasonId !== seasonId || boardQuery.edition !== catalog.seasonId || boardQuery.build !== build ||
      !Array.isArray(boardQuery.boards)) throw new Error("线上棋盘重查队列与切服前的赛季或构建不符");
  const keyed = rows => new Map(rows.map(({ sectionId, teamId, ...row }) => [boardKey(sectionId, teamId), row]));
  const activeBoards = catalog.boards.filter(board => typeof board?.edition === "string" && editionScope(board.edition) === seasonId);
  const published = keyed(activeBoards);
  const queued = keyed(boardQuery.boards);
  if (published.size !== activeBoards.length ||
      queued.size !== boardQuery.boards.length) throw new Error("线上棋盘目录或重查队列含重复棋盘");
  return { published, queued };
}

function launchPlacement(previous, { patch: { build }, catalog, boardQuery }) {
  function rankedQuery(source) {
    const url = new URL(source);
    if (url.origin + url.pathname !== siteExplorer ||
        url.searchParams.get("set") !== "TFTSet19" ||
        !["comps", "units"].includes(url.searchParams.get("tab"))) {
      throw new Error("终盘采集定义不是 S19 MetaTFT Explorer 查询");
    }
    for (const [key, value] of [["queue", "1100"], ["patch", "19.1"], ["b_patch", ""], ["days", "3"]]) {
      url.searchParams.set(key, value);
    }
    url.searchParams.delete("rank");
    return url.href;
  }

  const { placement } = previous;
  const refreshable = placement.records.filter(record => !record.sourcePeriod && !record.boardObservation &&
    !record.referencesAugment && !record.conditions?.augmentId && !record.windowHours);
  const evidence = refreshable.some(record => record.querySignature) && launchBoardEvidence(previous, { catalog, boardQuery });
  const records = refreshable.map(record => {
    const { sectionId, conditions, roster, population, sampleScope, sampleNote, sampleLabel,
      detailOnly, promotionCore, systemSample, queryParts, querySignature } = record;
    if (querySignature) {
      const key = boardKey(sectionId, conditions?.teamId);
      const board = evidence.published.get(key);
      if (board?.querySignature !== querySignature) {
        const queued = evidence.queued.get(key);
        if (!queued || queued.signature !== board?.querySignature || !Array.isArray(queued.roster) ||
            !Array.isArray(queued.units) || queued.units.length !== queued.roster.length ||
            queued.units.some(unit => typeof unit !== "string" || !/^[\w-]+-1$/.test(unit)) ||
            JSON.stringify([queued.population, [...queued.roster].sort()]) !== queued.signature)
          throw new Error(`棋盘 ${sectionId}/${conditions?.teamId} 名单已变化且缺少已核对的新查询`);
        const url = new URL(siteExplorer);
        for (const [key, value] of [["tab", "comps"], ["set", "TFTSet19"], ["level", queued.population], ["duplicate_unit_count", "0"]])
          url.searchParams.set(key, value);
        for (const unit of [...queued.units].sort()) url.searchParams.append("unit", unit);
        const equippedFilters = [...new URL(record.url).searchParams].filter(([key]) => key.startsWith("sf["));
        for (const [key, value] of equippedFilters) {
          if (!queued.units.includes(value.split("&", 1)[0]))
            throw new Error(`棋盘 ${sectionId}/${conditions?.teamId} 名单缺少装备筛选的棋子`);
          url.searchParams.append(key, value);
        }
        return { sectionId, population: queued.population, roster: [...queued.roster].sort(),
          conditions: { kind: "full", teamId: conditions.teamId, population: queued.population }, querySignature: queued.signature,
          build, games: 0, sampleScope: equippedFilters.length ? sampleScope : "固定名单 · 不限星级、装备与纹章 · 无重复棋子",
          ...(equippedFilters.length && { sampleNote }), url: rankedQuery(url) };
      }
    }
    return { sectionId, conditions, roster, population, sampleScope, sampleNote, sampleLabel,
      detailOnly, promotionCore, systemSample, games: 0, url: rankedQuery(record.url),
      ...(querySignature && { querySignature, build }),
      ...(queryParts && { queryParts: queryParts.map(({ url, excludeUrl }) => ({
        url: rankedQuery(url), ...(excludeUrl && { excludeUrl: rankedQuery(excludeUrl) }),
      })) }),
    };
  });
  return {
    sampleStatus: "pending", edition: "s19-live-19.1", queue: "RANKED", patch: "Ranked 19.1", build,
    window: "近三天", minGames: placement.minGames, greenThrough: placement.greenThrough, redFrom: placement.redFrom,
    records, renataNasusReference: { url: rankedQuery(placement.renataNasusReference.url) },
    boardComparisons: (placement.boardComparisons ?? []).map(({ sectionId, label, teamId, coreRoster, samples }) => ({
      sectionId, label, teamId, coreRoster,
      samples: samples.map(({ label, scope, url }) => ({ label, scope, url: rankedQuery(url), placementCounts: Array(8).fill(0) })),
    })),
    formationComparisons: [],
  };
}

function launchPublication(previous, season) {
  const sections = previous.sections.map(section => {
    if (section.gameData && editionScope(section.gameData.id) !== "s19-pbe") return section;
    const next = { ...section };
    delete next.gameData;
    return next;
  });
  return { ...previous, season, sections };
}

function validateLaunchBoards(publication, itemIds) {
  const units = new Set(publication.season.units.map(unit => unit.id));
  for (const section of publication.sections) {
    if (editionScope((section.gameData ?? publication.season).id) !== "s19-live") continue;
    for (const board of sectionTeams(section)) {
      for (const piece of board.pieces.flatMap(piece => piece.alternate ? [piece, piece.alternate] : [piece])) {
        if (!units.has(piece.unitId) || piece.items.some(id => !itemIds.has(id)))
          throw new Error(`棋盘 ${section.id}/${board.id} 使用了正式服资料中不存在的棋子或装备`);
      }
    }
  }
}

export function buildS19LaunchChanges(previous, inputs, now = Date.now()) {
  const { patch, season, homeHtml, itemIds } = inputs;
  checkLaunchInputs(previous.patch, patch, season, now);
  const publication = launchPublication(previous.publication, season);
  validateLaunchBoards(publication, itemIds);
  const rendered = prepareFamilyPublication(publication, season);
  validateLaunchBoards(rendered, itemIds);
  const sections = new Map(rendered.sections.map(section => [section.id, section]));
  const decisions = new Map(previous.recommendations.entries.map(entry => [entry.teamId, entry]));
  const entries = readOpeningRecommendations(homeHtml).map(card => {
    const section = sections.get(card.sectionId);
    if (!section || !sectionTeams(section).some(board => board.id === card.teamId))
      throw new Error(`先把推荐棋盘 ${card.sectionId}/${card.teamId} 同步到仓库`);
    const old = decisions.get(card.teamId);
    const summary = section.blocks.find(block => block.id === section.summaryBlockId)?.text;
    const note = [card.note, old?.note, summary].find(value => value?.trim() && !/PBE|均名|平均名次|实测|下调|上调|热补|\d[\d,]*\s*场/i.test(value));
    return { ...card, status: old?.status === "conditional" ? "conditional" : "recommended",
      override: "include", launchEntry: true, note: note || "开局与过渡见攻略" };
  });
  const { build, effectiveAt } = patch;
  const current = { ...patch, label: "19.1", metaTftPatch: { patch: "19.1", bPatch: "" }, launchTransition: true };
  const pending = { sampleStatus: "pending", seasonId: season.id, set: "TFTSet19", queue: "RANKED", patch: "19.1", build };
  const wearers = { ...pending, source: "MetaTFT", version: "S19 Ranked 19.1", window: "最近 3 天", minGames: 100, items: {} };
  return {
    "season.json": season,
    "public-preview.json": publication,
    "current-patch.json": current,
    "patch-recommendations.json": { seasonId: current.seasonId, build, reviewedAt: effectiveAt, entries },
    "patch-recommendation-stats.json": { ...pending, hours: 2, rows: [] },
    "guide-family-map.json": { ...pending, model: null, rows: [] },
    "guide-family-stats.json": { ...pending, days: 3, source: "MetaTFT", sourceUrl: "https://www.metatft.com/comps",
      model: null, totalFinishes: 0, rows: [], smallSamples: [] },
    "guide-placement.json": launchPlacement(previous, inputs),
    "guide-carry-stats.json": { ...pending, window: "近三天", days: 3, minGames: 100, rows: [] },
    "hero-stats.json": { ...pending, source: "MetaTFT", version: "S19 Ranked 19.1", days: 3, minGames: 100, rows: {} },
    "item-wearers.json": wearers,
    "special-item-wearers.json": wearers,
    "emblem-stats.json": { ...pending, set: "S19", mode: "RANKED", source: "MetaTFT", days: 3, minGames: 100, emblems: {} },
    "trait-stats.json": { ...pending, season: 19, sourcePatch: "19.1", days: 3, sources: {}, scopes: {}, rows: {} },
    "comp-trends.json": { ...pending, version: 1, scope: "international", source: "MetaTFT",
      sourceUrl: "https://www.metatft.com/comps", batches: [], series: [], discoveries: [], families: [] },
  };
}

async function main() {
  const { values } = parseArgs({ options: { patch: { type: "string" }, season: { type: "string" },
    "home-html": { type: "string" }, catalog: { type: "string" }, "board-query": { type: "string" }, apply: { type: "boolean" } } });
  if (!values.patch || !values.season) throw new Error("用法：node scripts/prepare-s19-live-launch.mjs --patch <已实装配置.json> --season <正式服赛季资料.json> [--apply]");
  const read = async (name, root = dataRoot) => JSON.parse((await readFile(root ? new URL(name, root) : name, "utf8")).replace(/^\uFEFF/, ""));
  const readPublished = async (option, path) => {
    if (values[option]) return readFile(values[option], "utf8");
    const response = await fetch(`https://tftnotes.com${path}?rum_ignore=1`, { signal: AbortSignal.timeout(15000), cache: "no-store" });
    if (!response.ok) throw new Error(`正式站 ${path} 返回 HTTP ${response.status}`);
    return response.text();
  };
  const readPublishedJson = async (option, path) => JSON.parse((await readPublished(option, path)).replace(/^\uFEFF/, ""));
  const [patch, season, homeHtml, catalog, boardQuery, publication, current, recommendations, placement, special, traits] = await Promise.all([
    read(values.patch, null), read(values.season, null), readPublished("home-html", "/"),
    readPublishedJson("catalog", "/api/guides/catalog"), readPublishedJson("board-query", "/api/guides/board-query"),
    read("public-preview.json"), read("current-patch.json"),
    read("patch-recommendations.json"), read("guide-placement.json"), read("special-equipment.json"), read("trait-reference.json"),
  ]);
  const itemIds = new Set([...season.items, ...special.items].map(item => item.id));
  for (const [id, trait] of Object.entries(traits)) if (trait.emblem) itemIds.add("emblem-" + id);
  const changes = buildS19LaunchChanges({ patch: current, publication, recommendations, placement },
    { patch, season, homeHtml, itemIds, catalog, boardQuery });
  if (values.apply) {
    const files = Object.keys(changes).map(name => ({ name, url: new URL(name, dataRoot) }));
    const originals = await Promise.all(files.map(({ url }) => readFile(url)));
    let index = 0;
    try {
      for (const { name, url } of files) {
        index++;
        await writeFile(url, JSON.stringify(changes[name], null, 2) + "\n", "utf8");
      }
    } catch (error) {
      await Promise.all(files.slice(0, index).map(({ url }, position) => writeFile(url, originals[position])));
      throw error;
    }
  }
  console.log(JSON.stringify({ applied: Boolean(values.apply), build: patch.build,
    recommendations: changes["patch-recommendations.json"].entries.map(({ sectionId, teamId, group }) => ({ sectionId, teamId, group })) }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
