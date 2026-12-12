import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { changeSignals, compatibleFamilyBoard, exactFamilyBoardSignature, heroAugmentSourceUnits, makeReviewQueue, matchBoundCluster, sourceProfile } from "./family-review.mjs";
import { crossCheck } from "./family-evidence.mjs";
import { saveCompTrendBatch } from "./refresh-comp-trends.mjs";
import { familyIsolationLimit, isolationCapacity, refreshCohort, loadLookup } from "./refresh-cohort.mjs";
import { refreshNativeGuideConditions } from "./native-guide-conditions.mjs";
import { rankFromUrl } from "../domain/rank-scope.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (key) => args.includes(key) ? args[args.indexOf(key) + 1] : undefined;
const noTrends = args.includes("--no-trends");
const trendsOnly = args.includes("--trends-only");
const siteSnapshot = resolve(root, "data/guide-family-stats.json");
const out = resolve(arg("--output") || siteSnapshot);
const trendOutput = noTrends ? undefined : (arg("--trends") || (out === siteSnapshot ? resolve(root, "data/comp-trends.json") : undefined));
const reviewPath = resolve(arg("--review") || resolve(root, "outputs/family-review/review.json"));
const historyPath = resolve(arg("--history") || resolve(dirname(reviewPath), "family-history.json"));
const catalogPath = arg("--catalog") || resolve(root, "outputs/family-review/catalog.json");
const previousReviewPath = arg("--previous-review");
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
async function writeJson(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const temp = file + "." + process.pid + ".tmp";
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", "utf8");
  await rename(temp, file);
}

async function capture(cohort) {
  const channel = arg("--browser") || (process.platform === "win32" ? "msedge" : "chromium");
  const browser = await chromium.launch({ channel });
  try {
    const page = await browser.newPage({ locale: "en-US" });
    const response = (path, filters) => page.waitForResponse((res) => {
      const url = new URL(res.url());
      return res.ok() && url.hostname === "api-hc.metatft.com" && url.pathname === "/tft-comps-api/" + path &&
        Object.entries(filters).every(([k, v]) => url.searchParams.get(k) === v);
    }, { timeout: 45000 });
    const [modelRes] = await Promise.all([
      response("comps_data", { queue: cohort.apiQueue }),
      page.goto(cohort.compsUrl, {waitUntil:"domcontentloaded", timeout:45000}),
    ]);
    async function sample(days) {
      const query = new URLSearchParams({ ...cohort.filters, days: String(days), permit_filter_adjustment: "false" });
      const url = new URL("comps_stats?" + query, modelRes.url()).href;
      const res = await page.request.get(url, { timeout: 30000 });
      if (!res.ok()) throw Error("体系战绩请求失败：" + res.status());
      return { data: await res.json(), url };
    }
    const [main, daily, model] = await Promise.all([sample(cohort.windowDays),
      trendOutput && cohort.trendWindowDays !== cohort.windowDays ? sample(cohort.trendWindowDays) : undefined, modelRes.json()]);
    return { stats: main.data, statsUrl: main.url, model, daily };
  } finally {
    await browser.close();
  }
}

function histogram(row) {
  if (!Array.isArray(row.places) || row.places.length !== 9) throw Error("名次桶应有八个名次及合计：" + row.cluster);
  const places = row.places.slice(0, 8);
  const games = places.reduce((a,b)=>a+b,0);
  if (places.some(n => !Number.isSafeInteger(n) || n < 0) || games !== row.count || games !== row.places[8]) {
    throw Error("名次桶与样本合计不符：" + row.cluster);
  }
  return { places, games, mean:games ? places.reduce((a,n,i)=>a+n*(i+1),0)/games : null,
    winRate:games ? places[0]/games : null, topFourRate:games ? places.slice(0,4).reduce((a,b)=>a+b,0)/games : null };
}

const bindings = await readJson(resolve(root,"data/guide-family-map.json"));
const season = await readJson(resolve(root,"data/season.json"));
const currentPatch = await readJson(resolve(root, "data/current-patch.json"));
const published = await readJson(resolve(root, "data/guide-family-stats.json"));
const prior = await readJson(out).catch(e=>{if(e.code==="ENOENT") return null; throw e});
const cohort = refreshCohort(currentPatch);
const patchStart = Date.parse(currentPatch.effectiveAt);
if (!/^\d+$/.test(currentPatch.build) || !Number.isFinite(patchStart) ||
    bindings.set !== cohort.set || !cohort.queueMatches(bindings.queue) ||
    !season.id.startsWith(cohort.edition + ".")) {
  throw Error("当前赛季、补丁、构建、生效时间或体系绑定范围未对齐。");
}
const patch = cohort.version;
const sourceUrl = cohort.rank ? cohort.compsUrl + "?" + new URLSearchParams({ rank: cohort.rank }) : cohort.compsUrl;
const catalog = await readJson(catalogPath);
if (catalog.seasonId !== season.id || !catalog.boards?.length) throw Error("缺少当前赛季公开攻略目录，保留上一批。");
const publicBoards = catalog.boards.filter(b => b.edition === season.id);
const publicBoardById = new Map(publicBoards.map(board => [board.teamId, board]));
if (!publicBoards.length) throw Error("当前攻略目录与站点版本不一致。");
const { stats, model, statsUrl, daily } = await capture(cohort);
function checkStats(stats) {
  if (stats.filter_adjustment || stats.tft_set !== bindings.set || model.tft_set !== bindings.set ||
    [stats.queue_id, model.queue_id].some(queue => !cohort.queueMatches(queue)) ||
    stats.cluster_id !== model.cluster_id || model.results.data.cluster_id !== model.cluster_id ||
    (stats.resolved_patch && (stats.resolved_patch.patch !== cohort.patch ||
      (stats.resolved_patch.b_patch_version ?? "") !== cohort.bPatch)) ||
    !Number.isFinite(stats.updated) || stats.updated < patchStart) {
    throw Error("队列、赛季、补丁或模型不一致，保留原批次。");
  }
}
checkStats(stats);
if (daily) checkStats(daily.data);
const groups = model.results.data.cluster_details;
const history = await readJson(historyPath).catch(e=>{if(e.code==="ENOENT") return {}; throw e});
async function fetchJson(url, timeout = 30000) {
  const res = await fetch(url, {signal:AbortSignal.timeout(timeout)});
  if (!res.ok) throw Error(url+" "+res.status);
  return res.json();
}
const lookup = await loadLookup(cohort, fetchJson);
const localUnits = new Map(season.units.map(u=>[u.nameEn.toLowerCase().trim(),u.id]));
const unitNames = new Map(season.units.map(unit => [unit.id, unit.name]));
const forms = {DA_Nunu19:"nunu-willump",DA_AkaliKDA19:"akali-kda",DA_Akali_TrueDamage19:"akali-true-damage"};
const unitIds = new Map(lookup.units.filter(u=>u.apiName && (u.name || forms[u.apiName])).map(u=>[u.apiName,forms[u.apiName] ?? localUnits.get(u.name.toLowerCase().trim())]));
const evidence = arg("--evidence") ? await readJson(arg("--evidence")) : [];
function readDistributions(sample) {
  const distributions = new Map();
  for (const row of sample.results.filter(r => r.cluster !== "")) {
    const id = String(row.cluster);
    if (distributions.has(id)) throw Error("重复组号：" + id);
    distributions.set(id, histogram(row));
  }
  const total = sample.results.find(row => row.cluster === "")?.places[0];
  if (!total || [...distributions.values()].reduce((n, row) => n + row.games, 0) !== total) {
    throw Error("分组样本量与榜单不符。");
  }
  return { distributions, total };
}
const { distributions, total } = readDistributions(stats);
const trendStats = daily && readDistributions(daily.data);
const reviewed = new Set();
const matchedBoardIds = new Set();
const rows = [];
const review = [];
const smallSamples = [];
const isolatedBindings = [];
function isolate(binding, group, match, reason) {
  const sourceCarries = [...new Set(sourceProfile(group, unitIds).builds.filter(build => build.role === "输出")
    .map(build => unitNames.get(build.unitId) ?? build.apiId))];
  const { roster, added, removed } = match;
  const item = { clusterId: binding.clusterId, guide: binding.name, reason, roster, sourceCarries };
  isolatedBindings.push(item);
  review.push({ ...item, id: item.clusterId, added, removed, status: "待复核" });
}
const updatedAt = new Date(stats.updated).toISOString();
if ([prior, published].some(batch => Date.parse(updatedAt) < Date.parse(batch?.updatedAt))) {
  throw Error("来源批次早于当前快照。");
}
const modelChanged = bindings.model !== model.cluster_id;
const comparable = prior && prior.set===bindings.set && prior.queue===bindings.queue &&
  prior.patch===patch && prior.days===cohort.windowDays && prior.model===model.cluster_id && rankFromUrl(prior.statsUrl) === cohort.rank;
const priorIds = prior && new Set([...prior.rows, ...(prior.smallSamples ?? []), ...(prior.isolatedBindings ?? [])]
  .map(row => row.clusterId));
for (const b of bindings.rows) {
  if (priorIds && !priorIds.has(b.clusterId)) review.push({id:b.clusterId,guide:b.name,reason:"新收录体系"});
  if (reviewed.has(b.clusterId)) throw Error("映射表重复纳入分组：" + b.clusterId);
  reviewed.add(b.clusterId);
  const group = groups[b.clusterId];
  const metric = distributions.get(b.clusterId);
  if (modelChanged) {
    const roster = group?.units_string?.split(",").map(value => value.trim()).filter(Boolean).sort() ?? [];
    review.push({id:b.clusterId,guide:b.name,reason:"模型更新，请重新配对",roster});
    continue;
  }
  const match = matchBoundCluster(b, group, unitIds);
  const sameRoster = match.status === "exact";
  const { landingRoster, reviewHold, ...info } = b;
  if (!match.ok || reviewHold === true) {
    isolate(b, group, match, !match.ok ? match.reason : "站主暂缓恢复体系，待复核");
    continue;
  }
  delete info.representativeUnits;
  delete info.boardSignatures;
  const anchor = publicBoardById.get(info.teamId);
  const augmentUnits = heroAugmentSourceUnits(group.name_string);
  const heroAugment = anchor?.special === "英雄强化" && augmentUnits.some(apiId => info.carryIds.includes(unitIds.get(apiId)));
  if (!anchor || anchor.sectionId !== info.sectionId || (!heroAugment && (anchor.special || augmentUnits.length))) {
    isolate(b, group, match, "主盘已变或应独立检索");
    continue;
  }
  if (published.isolatedBindings?.some(row => row.clusterId === b.clusterId)) {
    const evidence = { id: b.clusterId, guide: b.name, teamId: b.teamId, reason: "原隔离体系重新匹配",
      match: match.status, roster: match.roster, added: match.added, removed: match.removed };
    review.push(evidence);
    console.log("体系恢复复核依据 " + JSON.stringify(evidence));
  }
  if (match.status === "drift") {
    review.push({id:b.clusterId,guide:b.name,reason:match.reason,roster:match.roster,added:match.added,removed:match.removed});
  }
  if (heroAugment) info.heroAugment = true;
  const verifyBoard = board => {
    const signature = exactFamilyBoardSignature(board, group, unitIds, info.carryIds);
    if (signature) (info.boardSignatures ??= {})[board.teamId] = signature;
    else if (board?.publishedRosterChanged) {
      review.push({ id: b.clusterId, guide: b.name, teamIds: [board.teamId], reason: "站主换人后的棋盘缺少同一体系的名单或条件依据，留待复核" });
    }
  };
  verifyBoard(anchor);
  if (!metric) {
    smallSamples.push({ ...info, places: [0, 0, 0, 0, 0, 0, 0, 0], games: 0, mean: null, winRate: null, topFourRate: null });
    review.push({ id: b.clusterId, guide: b.name, reason: "当前补丁暂无对局，留在攻略检索", games: 0 });
    continue;
  }
  if (metric.games < 100) {
    smallSamples.push({...info,...metric});
    review.push({id:b.clusterId,guide:b.name,reason:"不足 100 场，留在攻略检索",games:metric.games});
    continue;
  }
  const ids = [...new Set([info.landingTeamId, ...(info.sharedTeamIds ?? [])].filter(Boolean))];
  const sourceRoster = landingRoster && sameRoster ? match.roster.map(id => unitIds.get(id)) : undefined;
  const compatible = ids.filter(id => compatibleFamilyBoard({ ...info, landingRoster }, publicBoardById.get(id), anchor, sourceRoster));
  if (info.sharedTeamIds) info.sharedTeamIds = info.sharedTeamIds.filter(id => compatible.includes(id));
  if (info.landingTeamId && !compatible.includes(info.landingTeamId)) delete info.landingTeamId;
  if (compatible.length !== ids.length) {
    review.push({ id: b.clusterId, guide: b.name, reason: "变阵主 C、搜牌条件或目录已变",
      teamIds: ids.filter(id => !compatible.includes(id)) });
  }
  for (const id of compatible) verifyBoard(publicBoardById.get(id));
  const teamIds = [...new Set([info.teamId, ...compatible])];
  if (teamIds.some(id => matchedBoardIds.has(id))) throw Error("同一棋盘绑定多个体系：" + teamIds.join(", "));
  for (const id of teamIds) matchedBoardIds.add(id);
  rows.push({...info,...metric});
  const prev=comparable && prior.rows.find(r=>r.clusterId===b.clusterId);
  if(prev && prev.games && prior.totalFinishes) {
    const change=metric.mean-prev.mean;
    const pickDelta=8*(metric.games/total-prev.games/prior.totalFinishes);
    if (Math.abs(change)>=0.25 || Math.abs(pickDelta)>=0.10) {
      review.push({id:b.clusterId,guide:b.name,reason:"同口径异动，复核公告与对局",before:{mean:prev.mean,games:prev.games},
        after:{mean:metric.mean,games:metric.games},meanChange:change,playersPerLobbyChange:pickDelta});
    }
  }
}
for (const [id,metric] of distributions) {
  if (id==="-1" || (!modelChanged && reviewed.has(id))) continue;
  const group=groups[id];
  review.push({id,reason:"尚未关联攻略",sourceKey:group?.name_string,roster:group?.units_string,...metric});
}
const allGroups = [...distributions].filter(([id])=>id!=="-1").map(([id,m])=>({
  id, sourceKey:groups[id]?.name_string, roster:groups[id]?.units_string, games:m.games, mean:m.mean,
  tempo:groups[id]?.levelling, equipmentRoles:[...new Set(sourceProfile(groups[id],unitIds).builds.map(b=>b.apiId+"/"+b.role))].sort(),
  playersPerLobby:8*m.games/total, winRate:m.winRate, topFourRate:m.topFourRate,
}));
const isolation = isolatedBindings.length ? { isolatedBindings } : {};
const observation = {set:bindings.set,queue:bindings.queue,patch,days:cohort.windowDays,updatedAt,model:model.cluster_id,allGroups,
  ...(cohort.rank && { rank: cohort.rank }),...isolation};
if (history.latest && Date.parse(updatedAt) < Date.parse(history.latest.updatedAt)) throw Error("批次早于巡检记录。");
const sameBatch = history.latest?.updatedAt === updatedAt && history.latest?.patch === patch &&
  history.latest?.model === model.cluster_id && history.latest?.days === cohort.windowDays && (history.latest?.rank ?? "") === cohort.rank;
const previous = previousReviewPath ? await readJson(previousReviewPath) : sameBatch ? history.previous : history.latest;
const delta = changeSignals(previous?.days === cohort.windowDays && (previous?.rank ?? "") === cohort.rank ? previous : undefined, observation);
for (const entry of evidence) if (entry.set === observation.set && entry.queue === observation.queue && entry.patch === patch && entry.model === model.cluster_id && distributions.has(String(entry.id)) && !review.some(r=>r.id===String(entry.id))) review.push({id:String(entry.id),reason:"本轮人工核对"});
const queue = makeReviewQueue(observation,publicBoards,groups,unitIds,bindings.rows,delta.signals,review);
for (const entry of queue.normal) entry.verification = crossCheck(evidence,entry,observation);
const reviewSnapshot={...observation,...delta,review,queue,matchQueue:observation.queue,catalogPublishedAt:catalog.publishedAt,
  catalogBoards:publicBoards.length,sourceUrl,statsUrl};
await writeJson(reviewPath,reviewSnapshot);
const capacity = isolationCapacity(isolatedBindings.length, bindings.rows.length);
// Only export public binding fields. The complete local review includes the catalog, URLs and raw groups.
const holds = new Set(bindings.rows.filter(row => row.reviewHold).map(row => row.clusterId));
const diagnostics = review.filter(row => row.status === "待复核" || modelChanged)
  .map(({ id, guide, reason, roster, sourceCarries, added, removed }) => ({
    id, guide, reason, roster, sourceCarries, added, removed, reviewHold: holds.has(id),
    reviewer: holds.has(id) ? "站主暂缓，须站主核定" : "数据维护人复核后交站主核定",
  }));
await writeJson(resolve(dirname(reviewPath), "diagnostics/review.json"), {
  patch, model: model.cluster_id, updatedAt, capacity, review: diagnostics,
});
if (isolatedBindings.length) console.warn(capacity);
const inGrace = Date.parse(updatedAt) >= patchStart && Date.parse(updatedAt) < patchStart + 12 * 60 * 60 * 1000;
if (modelChanged || (!rows.length && !(inGrace && smallSamples.length))) {
  throw Error("没有可沿用的体系映射。请查复核清单并校对新模型后重跑。");
}
const limit = familyIsolationLimit(bindings.rows.length);
if (isolatedBindings.length > limit) {
  throw Error(`待复核体系 ${isolatedBindings.length} 项超过本批隔离上限 ${limit}。复核清单已写入，保留上一批战绩快照。`);
}
await writeJson(historyPath,{latest:observation,previous:previous ?? null});
rows.sort((a,b)=>a.mean-b.mean || b.games-a.games || a.clusterId.localeCompare(b.clusterId));
const previousBatch = !cohort.wholePatch && inGrace && [published, published.previous].find(batch =>
  batch?.seasonId === season.id && batch.queue === bindings.queue && rankFromUrl(batch.statsUrl) === cohort.rank &&
  Date.parse(batch.updatedAt) < patchStart);
const { previous: _older, conditionStats: _olderConditions, ...previousSnapshot } = previousBatch || {};
const hiddenIds = new Set(isolatedBindings.map(row => row.clusterId));
if (previousBatch && hiddenIds.size) {
  // The grace-period snapshot is still used for live recommendations.
  for (const key of ["rows", "smallSamples"]) {
    if (previousSnapshot[key]) previousSnapshot[key] = previousSnapshot[key].filter(row => !hiddenIds.has(row.clusterId));
  }
}
// MetaTFT can retain a hotfix group after Riot rolls out another build.
const spansBuilds = Date.parse(updatedAt) - cohort.windowDays * 86400000 < patchStart &&
  [prior, published, published.previous].some(batch =>
    batch?.seasonId === season.id && cohort.queueMatches(batch.queue) &&
    batch.sampleStatus !== "pending" && batch.patch === patch && (batch.build !== currentPatch.build || batch.spansBuilds));
const conditionStats = await refreshNativeGuideConditions({
  plans: await readJson(resolve(root, "data/native-guide-condition-queries.json")),
  rows: rows.filter(row => !row.trendOnly), priors: [prior, published], cohort, model: model.cluster_id, unitIds, seasonId: season.id, patchStart,
  batchTime: stats.updated,
  fetchJson: url => fetchJson(url, 12000),
});
const accepted={seasonId:season.id,set:bindings.set,queue:bindings.queue,patch,build:currentPatch.build,days:cohort.windowDays,updatedAt,model:model.cluster_id,
  spansBuilds:spansBuilds || undefined,
  ...(!cohort.pbe && { rankedScope: "international" }),
  source:"MetaTFT",sourceUrl,statsUrl,totalFinishes:total,rows,smallSamples,...isolation,
  ...(conditionStats.length && { conditionStats }), previous:previousBatch ? previousSnapshot : undefined};
if (trendOutput) {
  const trendBatch = !daily ? accepted : { ...accepted, days: cohort.trendWindowDays, statsUrl: daily.url,
    familyUpdatedAt: updatedAt, updatedAt: new Date(daily.data.updated).toISOString(), totalFinishes: trendStats.total,
    rows: rows.flatMap(row => {
      const metric = trendStats.distributions.get(row.clusterId);
      return metric ? [{ ...row, ...metric }] : [];
    }) };
  const trendReview = !daily ? reviewSnapshot : { ...reviewSnapshot,
    days: trendBatch.days, updatedAt: trendBatch.updatedAt, statsUrl: daily.url,
    allGroups: allGroups.flatMap(group => {
      const metric = trendStats.distributions.get(group.id);
      return metric ? [{ ...group, ...metric, playersPerLobby: 8 * metric.games / trendStats.total }] : [];
    }) };
  await saveCompTrendBatch(resolve(trendOutput), trendBatch, { review: trendReview, patch: currentPatch, unitNames });
}
if (!trendsOnly) await writeJson(out,accepted);
console.log(`${patch}，${updatedAt}，${rows.length} 个体系已对应攻略，${total} 次选手结算。复核清单 ${review.length} 项。`);
if (isolatedBindings.length) console.warn(`本批已隔离待复核体系：${isolatedBindings.map(row => `${row.clusterId} ${row.guide}`).join("、")}`);
