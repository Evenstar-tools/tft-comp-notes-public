import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { describeIsolatedFamily, heroAugmentSourceUnits } from "./family-review.mjs";
import { formatGithubRefreshSlot, githubRefreshHealth } from "./github-refresh-health.mjs";
import { isolationCapacity, refreshCohort } from "./refresh-cohort.mjs";
import { featureReviewReason } from "../domain/guide-features.mjs";
import { normalizeRank } from "../domain/rank-scope.mjs";

const site = new URL("../", import.meta.url);
const repo = fileURLToPath(new URL("../../", import.meta.url));
const time = value => Date.parse(value) || 0;
const queueName = value => typeof value === "string" ? value.toUpperCase() : "";
const patchVersion = value => /^(?:PBE\s+)?(\d+)\.(\d+)([a-z]?)(?:\s|$)/i.exec(value ?? "");
const currentVersion = current => (current.metaTftPatch?.patch ?? "") + (current.metaTftPatch?.bPatch ?? "");
const int = value => typeof value === "number" || /^\d+$/.test(value ?? "") ? Number(value) : NaN;

function newerPatch(value, baseline) {
  const newer = patchVersion(value), older = patchVersion(baseline);
  if (!newer || !older) return false;
  return (Number(newer[1]) - Number(older[1]) || Number(newer[2]) - Number(older[2]) ||
    newer[3].toLowerCase().localeCompare(older[3].toLowerCase())) > 0;
}

function freshest(batches) {
  return batches.reduce((latest, entry) => time(entry.capturedAt) > time(latest?.capturedAt) ? entry : latest, undefined);
}

function strongUncollected({ family, trends, batch, review }) {
  const clues = new Map();
  const bound = new Map();
  function markBound(model, id) {
    if (id !== undefined) bound.set(`${model}:${id}`, true);
  }
  for (const row of [...(family.rows ?? []), ...(family.smallSamples ?? [])]) markBound(family.model, row.clusterId);
  for (const row of family.isolatedBindings ?? []) markBound(family.model, row.clusterId);
  for (const row of review?.isolatedBindings ?? []) markBound(review.model, row.clusterId);
  if (batch) for (const series of trends.series ?? []) {
    for (const point of series.points ?? []) if (point.batchId === batch.id) markBound(batch.model, point.clusterId);
  }
  function add(entry, model, fallbackId) {
    const id = entry.clusterId ?? fallbackId;
    const key = `${model}:${id}`;
    if (id === undefined || bound.has(key) || clues.has(key) || entry.binding || entry.sectionId || entry.teamId ||
        !Number.isSafeInteger(entry.games) || entry.games < 100 || !Number.isFinite(entry.mean) || entry.mean < 1 || entry.mean > 4.40 ||
        heroAugmentSourceUnits(entry.sourceKey).length) return;
    clues.set(key, {
      id: String(id), name: entry.name || entry.guide || entry.sourceKey || `体系 ${id}`,
      reason: entry.reason || entry.proposal || "尚未关联攻略", mean: entry.mean, games: entry.games,
    });
  }
  if (batch) for (const entry of trends.discoveries ?? []) {
    if (entry.batchId === batch.id && (entry.kind === "new" || /^待/.test(entry.status ?? ""))) {
      add(entry, batch.model, entry.id);
    }
  }
  const groups = new Map((review?.allGroups ?? []).map(group => [String(group.id), group]));
  for (const entry of review?.queue?.normal ?? []) {
    add({ ...groups.get(String(entry.id)), ...entry }, review.model, entry.id);
  }
  for (const entry of review?.review ?? []) {
    if (/尚未关联攻略|模型更新，请重新配对/.test(entry.reason ?? "")) {
      add({ ...groups.get(String(entry.id)), ...entry }, review.model, entry.id);
    }
  }
  return [...clues.values()].sort((a, b) => a.mean - b.mean || b.games - a.games || a.id.localeCompare(b.id));
}

export function summarizeRefresh({ current, trends, family, bindings, placement, recommendations, review, upstream,
  modules = [], profile, refreshOutcome, mainSuggestions: mainReviews = [], tierLines }) {
  const batch = freshest(trends.batches ?? []);
  const latestSample = [family.updatedAt, batch?.capturedAt].filter(value => time(value))
    .sort((a, b) => time(b) - time(a))[0] ?? null;
  const observationDays = new Set((trends.batches ?? []).filter(entry => time(entry.capturedAt))
    .map(entry => new Date(entry.capturedAt).toISOString().slice(0, 10))).size;
  const currentPatch = currentVersion(current);
  // The review comes from the family response. The separate trend request can finish later.
  const reviewFloor = Math.max(time(family.updatedAt), time(current.effectiveAt));
  const usableReview = review?.set === family.set && queueName(review?.matchQueue ?? review?.queue) === queueName(family.queue) &&
    time(review?.updatedAt) > 0 && time(review.updatedAt) >= reviewFloor &&
    (review.patch === currentPatch || newerPatch(review.patch, currentPatch)) ? review : undefined;
  const relevantBatch = batch && time(batch.capturedAt) >= time(current.effectiveAt) &&
    (batch.patch === currentPatch || newerPatch(batch.patch, currentPatch)) ? batch : undefined;
  const clues = strongUncollected({ family, trends, batch: relevantBatch, review: usableReview });

  const patch = [upstream?.patch, usableReview?.patch, batch?.patch, family.patch].find(value => newerPatch(value, currentPatch));
  const builds = [upstream?.build, batch?.build, family.build].map(int).filter(Number.isSafeInteger);
  const build = builds.length ? Math.max(...builds) : undefined;
  const knownModel = int(family.model ?? batch?.model);
  const model = [upstream?.model, usableReview?.model, batch?.model]
    .map(int).find(value => Number.isSafeInteger(value) && Number.isSafeInteger(knownModel) && value > knownModel);
  const alerts = [];
  if (tierLines?.fallback) alerts.push("参与分档的常规体系少于 8 套，沿用固定分档线");

  const isolated = new Map([...(family.isolatedBindings ?? []),
    ...(usableReview?.model === family.model ? usableReview?.isolatedBindings ?? [] : [])]
    .map(row => [row.clusterId, row]));
  if (isolated.size) {
    const { summary: capacity, held } = isolationCapacity([...isolated.values()],
      bindings?.rows ?? [...family.rows, ...(family.smallSamples ?? []), ...isolated.values()]);
    alerts.push(...Array.from(isolated.values(), (row, i) =>
      (i ? "" : capacity + "。") + describeIsolatedFamily(row) + (held.has(row.clusterId) ? "（站主暂缓恢复）" : "")));
  }
  if (placement && placement.build === current.build) {
    const guideRecords = placement.records ?? [];
    const names = new Map(recommendations?.entries?.map(row => [row.sectionId, row.name ?? row.title]));
    for (const sample of guideRecords) {
      const ref = sample.featureOf;
      if (!ref || sample.sourcePeriod) continue;
      const system = ref.clusterId
        ? family.build === current.build && family.rows?.find(row => String(row.clusterId) === ref.clusterId && row.sectionId === ref.sectionId && row.teamId === ref.teamId)
        : guideRecords.find(row => row.systemSample && !row.sourcePeriod && row.sectionId === ref.sectionId && row.conditions?.teamId === ref.teamId);
      const reason = featureReviewReason(sample, system?.mean);
      if (reason) alerts.push(`${system?.name || names.get(ref.sectionId) || ref.sectionId} · ${sample.feature?.name}：${reason}`);
    }
  }
  if (patch) alerts.push(`检测到较新的小版本 ${patch}（当前 ${currentPatch}）`);
  if (Number.isSafeInteger(build) && build > int(current.build)) {
    alerts.push(`检测到较新的构建 ${build}（当前 ${current.build}），需核对实装和样本`);
  }
  if (model !== undefined) alerts.push(`检测到较新的体系模型 ${model}（当前 ${knownModel}），需复核绑定`);
  if (bindings && Array.isArray(bindings.rows)) {
    const mapModel = int(bindings.model);
    if (Number.isSafeInteger(mapModel) && Number.isSafeInteger(knownModel) && mapModel !== knownModel) {
      alerts.push(`体系映射模型 ${mapModel} 与当前战绩模型 ${knownModel} 不一致`);
    } else {
      const present = new Set([...(family.rows ?? []), ...(family.smallSamples ?? [])]
        .filter(row => row?.clusterId !== undefined && row?.clusterId !== null)
        .map(row => String(row.clusterId)));
      const classified = new Set((family.isolatedBindings ?? []).map(row => row.clusterId));
      const missing = bindings.rows.filter(row => !present.has(String(row.clusterId)) && !classified.has(row.clusterId));
      if (missing.length) {
        const preview = missing.slice(0, 5).map(row => `${row.clusterId} ${row.name || row.sectionId}`).join("、");
        alerts.push(`有 ${missing.length} 条已绑定体系缺失战绩（${preview}）`);
      }
    }
  }
  if (recommendations && Array.isArray(recommendations.entries) &&
      recommendations.seasonId === current.seasonId && String(recommendations.build) === String(current.build)) {
    const boardKeysFor = list => {
      const keys = new Set();
      for (const row of list ?? []) {
        if (!row?.sectionId) continue;
        keys.add(row.sectionId);
        for (const tid of [row.teamId, row.landingTeamId, ...(row.sharedTeamIds ?? [])]) {
          if (tid) keys.add(`${row.sectionId}:${tid}`);
        }
      }
      return keys;
    };
    const boundKeys = bindings && Array.isArray(bindings.rows) ? boardKeysFor(bindings.rows) : null;
    const effectiveMs = time(current.effectiveAt);
    const updatedMs = time(family.updatedAt);
    const familyCurrent = family.patch === currentPatch &&
      (!Number.isFinite(effectiveMs) || !Number.isFinite(updatedMs) || updatedMs >= effectiveMs);
    const inGrace = familyCurrent && Number.isFinite(effectiveMs) && Number.isFinite(updatedMs) &&
      updatedMs < effectiveMs + 12 * 60 * 60 * 1000;
    const activeRows = familyCurrent
      ? [...(family.rows ?? []), ...(inGrace ? [...(family.smallSamples ?? []), ...(family.previous?.rows ?? [])] : [])]
      : [];
    const activeKeys = boardKeysFor(activeRows);
    const missingRecommended = [...new Set(recommendations.entries
      .filter(entry => {
        if (entry.status !== "recommended" || entry.override) return false;
        const key = entry.teamId ? `${entry.sectionId}:${entry.teamId}` : entry.sectionId;
        if (boundKeys && !boundKeys.has(key)) return false;
        return !activeKeys.has(key);
      })
      .map(entry => entry.sectionId))];
    if (missingRecommended.length) {
      alerts.push(`有 ${missingRecommended.length} 条首页推荐阵容缺少有效体系战绩（${missingRecommended.join("、")}）`);
    }
  }
  if (usableReview?.review?.length) {
    const broken = usableReview.review.filter(entry => !isolated.has(entry.id) &&
      /本批没有原分组|主盘已变|^代表棋盘有变$/.test(entry.reason ?? ""));
    if (broken.length) {
      const preview = broken.slice(0, 5).map(entry => `${entry.id} ${entry.guide || ""}`.trim()).join("、");
      alerts.push(`本批有 ${broken.length} 条已绑定体系未通过代表盘校验（${preview}）`);
    }
  }
  if (clues.length) alerts.push(`有 ${clues.length} 条未收录强阵待复核（至少 100 场，均名 ≤ 4.40）`);
  const mainSuggestions = mainReviews.filter(review => review.reason === "better");
  const missingMainSamples = mainReviews.filter(review => review.reason === "missing");
  for (const [title, entries] of [["建议换主阵", mainSuggestions], ["待补同口径样本", missingMainSamples]]) {
    if (!entries.length) continue;
    const examples = entries.slice(0, 3).map(entry => entry.title).join("、");
    alerts.push(`有 ${entries.length} 篇攻略${title}（${examples}）`);
  }
  if (refreshOutcome === "failure") alerts.push("本轮采集失败，查看工作流日志和复核清单");

  const warnings = [...(upstream?.warnings ?? [])];
  if (review && !usableReview) warnings.push("复核清单较旧或与当前批次范围不一致");
  const upstreamStatus = !upstream ? "未检查" : [
    upstream.patch && "补丁 " + upstream.patch, upstream.build && "构建 " + upstream.build,
    upstream.model && "模型 " + upstream.model,
  ].filter(Boolean).join(" · ") || "本次未取得可比数据";
  const upstreamEvidence = upstream ? {
    patch: upstream.patch ?? null, build: upstream.build ?? null, model: upstream.model ?? null,
    lookupPatch: upstream.lookupPatch ?? null, sampledAt: upstream.sampledAt ?? null,
    warnings: [...(upstream.warnings ?? [])],
  } : null;
  return { needsAttention: alerts.length > 0, alerts, warnings, modules, profile, refreshOutcome, upstream: upstreamEvidence,
    latestSample, pendingSample: time(usableReview?.updatedAt) > time(family.updatedAt) ? usableReview.updatedAt : undefined,
    observationDays, currentPatch, currentBuild: current.build, upstreamStatus, clues, mainSuggestions, missingMainSamples };
}

const markdown = value => String(value).replace(/\s+/g, " ").replaceAll("@", "＠").replace(/[\\`*_{}\[\]<>]/g, "\\$&");

export function refreshSummaryMarkdown(report) {
  const status = { success: "采集完成", failure: "采集失败", "dry-run": "仅预览", skipped: "采集未启动" }[report.refreshOutcome];
  const lines = ["## 数据刷新巡检", "",
    `- 本轮配置：${markdown(report.profile ?? "本地巡检")}${status ? " · " + status : ""}`,
    `- 更新模块：${report.modules.map(markdown).join("、") || "无 site/data 变更"}`,
    `- 最新样本：${markdown(report.latestSample ?? "暂无")}`,
    ...(report.pendingSample ? [`- 待复核样本：${markdown(report.pendingSample)}`] : []),
    `- 阵容趋势：${report.observationDays} 个 UTC 观测日`,
    `- 当前版本：${markdown(report.currentPatch)} · 构建 ${markdown(report.currentBuild ?? "未知")}`,
    `- 上游巡检：${markdown(report.upstreamStatus)}`,
    ...(report.fullRuns ?? []).map(run => "- " + markdown(run.summary)),
    ...(report.githubRefresh ?? []).filter(slot => ["candidate", "unchanged"].includes(slot.state))
      .map(slot => "- GitHub " + markdown(formatGithubRefreshSlot(slot))),
    `- 判定：${report.needsAttention ? "有事项待核对" : "本次无待核对事项"}`,
  ];
  if (report.alerts.length) lines.push("", "### 待核对", ...report.alerts.map(alert => "- " + markdown(alert)));
  if (report.warnings.length) lines.push("", "### 巡检提示", ...report.warnings.map(warning => "- " + markdown(warning)));
  for (const [heading, entries] of [["建议换主阵", report.mainSuggestions], ["待补同口径样本", report.missingMainSamples]]) {
    if (!entries?.length) continue;
    lines.push("", "### " + heading);
    for (const { title, main, candidate, reason, delta } of entries) {
      const { sample } = candidate;
      const comparison = reason === "better" ? `比 ${main.title} 低 ${delta.toFixed(2)}` : "主阵暂无同口径样本";
      const baseline = main.sample ? `（当前 ${main.sample.scope} ${main.sample.mean.toFixed(2)} · ${main.sample.games} 场）` : "";
      lines.push(`- ${markdown(title)} → ${markdown(candidate.title)} · ${sample.scope} ${sample.mean.toFixed(2)} · ${sample.games} 场 · ${markdown(comparison)}${baseline}`);
    }
  }
  if (report.clues.length) {
    lines.push("", "### 阵容线索");
    for (const clue of report.clues.slice(0, 10)) {
      lines.push(`- ${markdown(clue.name)} · 均名 ${clue.mean.toFixed(2)} · ${clue.games} 场 · ${markdown(clue.reason)}`);
    }
    if (report.clues.length > 10) lines.push(`- 另有 ${report.clues.length - 10} 条，见巡检 JSON`);
  }
  return lines.join("\n") + "\n";
}

export async function checkUpstream(current, family, fetcher = fetch) {
  let cohort;
  try {
    cohort = refreshCohort(current);
  } catch (error) {
    return { warnings: [error.message] };
  }
  if (!cohort.queueMatches(family.queue) || family.set !== cohort.set) {
    return { warnings: ["当前赛季或队列与已发布体系不一致"] };
  }
  const api = "https://api-hc.metatft.com/tft-comps-api/";
  const scoped = data => data.tft_set === cohort.set && cohort.queueMatches(data.queue_id);
  const modelQuery = new URLSearchParams({ queue: cohort.apiQueue, patch: "current" });
  const statsQuery = new URLSearchParams({ ...Object.fromEntries(modelQuery), days: String(cohort.windowDays), permit_filter_adjustment: "true",
    ...(cohort.rank && { rank: cohort.rank }) });
  const endpoints = [
    ...(cohort.pbe ? [["lookup", cohort.lookupUrl, data => {
      const metadata = data._metadata;
      const match = /^rls-(\d+\.\d+)\.\d+\.(\d+)\./i.exec(metadata?.release ?? "");
      if (metadata?.set !== cohort.set || queueName(metadata.patch) !== cohort.queue || !match) return;
      return { build: int(match[2]), lookupPatch: match[1] };
    }]] : []),
    ["comps_data", api + "comps_data?" + modelQuery, data =>
      scoped(data) && Number.isSafeInteger(int(data.cluster_id)) ? { model: int(data.cluster_id) } : undefined],
    ["comps_stats", api + "comps_stats?" + statsQuery, data => {
      const resolved = data.resolved_patch;
      if (!scoped(data) || (data.filter_adjustment?.rank_filter && normalizeRank(data.filter_adjustment.rank_filter) !== cohort.rank) ||
          !Number.isSafeInteger(int(data.cluster_id)) ||
          !/^\d+\.\d+$/.test(resolved?.patch ?? "") || !/^[a-z]?$/.test(resolved?.b_patch_version ?? "")) return;
      const sampledAt = new Date(Number.isFinite(data.updated) ? data.updated : NaN);
      return {
        statsModel: int(data.cluster_id),
        patch: resolved.patch + (resolved.b_patch_version ?? ""),
        sampledAt: Number.isFinite(sampledAt.valueOf()) ? sampledAt.toISOString() : null,
      };
    }],

  ];
  const results = await Promise.allSettled(endpoints.map(async ([source, url, extract]) => {
    const response = await fetcher(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`${source} 返回 HTTP ${response.status}`);
    const observation = extract(await response.json());
    if (!observation) throw new Error(`${source} 的数据结构或赛季队列未对齐`);
    return observation;
  }));
  const observations = { warnings: [] };
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") Object.assign(observations, result.value);
    else observations.warnings.push(`上游 ${endpoints[index][0]} 本次未取得可比数据（${result.reason?.message ?? "请求失败"}）`);
  }
  if (observations.statsModel !== undefined && observations.statsModel !== observations.model) {
    observations.warnings.push("上游 comps_data 与 comps_stats 的体系模型不一致");
  }
  delete observations.statsModel;
  if (observations.patch && !observations.sampledAt) observations.warnings.push("上游 comps_stats 缺少可核对的采样时间");
  return observations;
}

const defaultRepoSlug = process.env.GITHUB_REPOSITORY || process.env.TFT_NOTES_REPOSITORY || "Evenstar-tools/tft-comp-notes-public";
const inspectionIssueTitle = "[数据巡检] 待核对新补丁或新阵容线索";

function resolveGithubToken(useCliFallback) {
  const envToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (envToken) return envToken.trim();
  if (!useCliFallback) return "";
  const probe = spawnSync("gh", ["auth", "token"], { encoding: "utf8", timeout: 3000 });
  return probe.status === 0 ? probe.stdout.trim() : "";
}

export async function checkGithubAlerts(repoSlug = defaultRepoSlug, fetcher = fetch, options) {
  const alerts = [];
  const warnings = [];
  const headers = { Accept: "application/vnd.github+json" };
  const token = resolveGithubToken(fetcher === fetch);
  if (token) headers.Authorization = "Bearer " + token;
  try {
    const res = await fetcher(`https://api.github.com/repos/${repoSlug}/issues?state=open&per_page=30`, {
      headers, signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      warnings.push(`GitHub 巡检 Issue 未核实（HTTP ${res.status}）`);
    } else {
      const issues = await res.json();
      if (!Array.isArray(issues)) throw new Error("返回结构异常");
      const open = issues.find(item => !item.pull_request && item.title === inspectionIssueTitle);
      if (open) alerts.push(`GitHub 存在未关闭巡检 Issue #${open.number}（${open.html_url}）`);
    }
  } catch (error) {
    warnings.push(`GitHub 巡检 Issue 暂未取得（${error?.message ?? "网络异常"}）`);
  }
  let refresh, fullRuns;
  try {
    const read = async (path, format = "json") => {
      const res = await fetcher(`https://api.github.com/repos/${repoSlug}/actions${path}`, {
        headers, signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return format === "text" ? res.text() : res.json();
    };
    const health = await githubRefreshHealth(read, options);
    refresh = health.refresh;
    fullRuns = health.fullRuns;
    alerts.push(...health.alerts);
    warnings.push(...health.warnings);
  } catch (error) {
    warnings.push(`GitHub Actions 运行状态暂未取得（${error?.message ?? "网络异常"}）`);
  }
  return { alerts, warnings, refresh, fullRuns };
}

export function formatDotSummary(report) {
  const findings = [...report.alerts, ...report.warnings];
  const manual = (report.fullRuns ?? []).filter(run => !findings.includes(run.summary)).map(run => run.summary + "\n").join("");
  if (findings.length) {
    return `● 待核对（${findings.length} 项）｜${findings.join("；")}\n` + manual;
  }
  return `○ 正常 · 无待核对事项（当前 ${report.currentPatch} · 构建 ${report.currentBuild ?? "未知"}）\n` + manual;
}

function changedModules() {
  const result = spawnSync("git", ["status", "--porcelain=v1", "-z", "--", "site/data/"], { cwd: repo, encoding: "utf8" });
  if (result.status !== 0) return [];
  return [...new Set(result.stdout.split("\0").flatMap(entry => {
    const match = /^site\/data\/(.+)\.json$/.exec(entry.slice(3));
    return match ? [match[1]] : [];
  }))].sort();
}

async function main() {
  const { values } = parseArgs({ options: {
    "summary-out": { type: "string" }, "json-out": { type: "string" },
    "check-upstream": { type: "boolean" }, "check-github": { type: "boolean" },
    dot: { type: "boolean" }, repo: { type: "string" },
    profile: { type: "string" }, "refresh-outcome": { type: "string" }, "main-suggestions": { type: "boolean" },
  } });
  const readJson = async path => JSON.parse(await readFile(new URL(path, site), "utf8"));
  const optionalJson = path => readJson(path).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  const [current, trends, family, bindings, placement, recommendations, review] = await Promise.all([
    readJson("data/current-patch.json"), readJson("data/comp-trends.json"), readJson("data/guide-family-stats.json"),
    optionalJson("data/guide-family-map.json"), optionalJson("data/guide-placement.json"),
    optionalJson("data/patch-recommendations.json"),
    optionalJson("outputs/family-review/review.json"),
  ]);
  const [upstream, github, guideDiagnostics] = await Promise.all([
    values["check-upstream"] ? checkUpstream(current, family) : undefined,
    values["check-github"] ? checkGithubAlerts(values.repo || defaultRepoSlug, fetch, { current, family }) : undefined,
    values["main-suggestions"] && placement ? repositoryGuideDiagnostics() : undefined,
  ]);
  const report = summarizeRefresh({ current, trends, family, bindings, placement, recommendations, review, upstream, ...guideDiagnostics,
    modules: changedModules(), profile: values.profile, refreshOutcome: values["refresh-outcome"] });
  if (github) {
    report.alerts.push(...github.alerts);
    report.warnings.push(...github.warnings);
    report.githubRefresh = github.refresh;
    report.fullRuns = github.fullRuns;
    report.needsAttention ||= github.alerts.length > 0 || github.warnings.length > 0;
  }
  const summary = refreshSummaryMarkdown(report);
  for (const [target, content] of [[values["summary-out"], summary], [values["json-out"], JSON.stringify(report, null, 2) + "\n"]]) {
    if (!target) continue;
    const file = resolve(target);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, "utf8");
  }
  if (!values["summary-out"]) {
    process.stdout.write(values.dot ? formatDotSummary(report) : summary);
  }
}

async function repositoryGuideDiagnostics() {
  // The preflight runs before dependencies are installed. Only load the site when a report requests suggestions.
  const { loadSite, repositoryCompOverview } = await import("./notes/site.mjs");
  const site = await loadSite();
  const { live, mod, data } = site;
  const mainSuggestions = mod.mainSuggestions.guideMainSuggestions(live, data.familyStats, data.placement, data.currentPatch,
    mod.patchRecommendations.currentPatchRecommendations(live)?.reviewedRollingPatch);
  return { mainSuggestions, tierLines: (await repositoryCompOverview(site)).tierLines };
}

export async function repositoryMainSuggestions() {
  return (await repositoryGuideDiagnostics()).mainSuggestions;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
