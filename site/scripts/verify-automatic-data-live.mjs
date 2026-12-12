import { appendFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { moduleReceipt } from "../domain/data-freshness.ts";
import htmlParser from "next/dist/compiled/node-html-parser/index.js";
import { activePatchBadge } from "../domain/version-updates.ts";
import { beijingDateTime } from "../lib/beijing-time.ts";
import { normalizeRank, rankFromUrl } from "../domain/rank-scope.mjs";

const defaultOrigin = "https://tftnotes.com";
const time = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
const normalized = text => text.replace(/\s+/g, " ").trim();

export function candidateData(current, family) {
  const build = String(current.build ?? "");
  const sampled = time(family.updatedAt);
  const effective = time(current.effectiveAt);
  const version = current.metaTftPatch?.patch + (current.metaTftPatch?.bPatch ?? "");
  if (!/^\d+$/.test(build) || String(family.build) !== build || !Number.isFinite(effective) || !(sampled >= effective) ||
      !/^s\d+-(?:pbe|live)$/.test(current.seasonId ?? "") || typeof family.seasonId !== "string" || !family.seasonId.startsWith(current.seasonId + "-") ||
      !/^\d+\.\d+[a-z]?$/.test(version) || version !== family.patch) {
    throw new Error("候选的构建、赛季、补丁或体系采样时间未对齐");
  }
  const scope = current.patchWindowDays === undefined ? undefined :
    { rank: normalizeRank(current.tierFilter), days: current.patchWindowDays };
  if (scope && (scope.rank !== rankFromUrl(family.statsUrl) || scope.days !== family.days)) {
    throw new Error("候选的体系段位或窗口未对齐");
  }
  return { build, seasonId: family.seasonId, sampleAt: new Date(sampled).toISOString(), badge: activePatchBadge(current),
    ...(scope && { scope }) };
}

export function readHomeMarkers(markup) {
  const home = htmlParser.parse(markup);
  const boundaries = new Set(home.querySelectorAll("template").map(node => node.id));
  const committed = new Set();
  // Next's streamed HTML is initially inside <div hidden id="S:…">. Count
  // only regions for which React actually emits the boundary replacement.
  for (const script of home.querySelectorAll("script")) {
    if (script.hasAttribute("src") || ![undefined, "", "text/javascript", "application/javascript"].includes(script.getAttribute("type"))) continue;
    for (const [, boundary, region] of script.rawText.matchAll(/(?:^|[;\n])\s*\$RC\("(B:[\w-]+)","(S:[\w-]+)"\)(?=\s*(?:;|$))/g)) {
      if (boundaries.has(boundary)) committed.add(region);
    }
  }

  function visibleScope(node) {
    let scope = "document";
    for (let entry = node; entry?.tagName; entry = entry.parentNode) {
      if (["TEMPLATE", "NOSCRIPT", "SCRIPT"].includes(entry.tagName) || entry.getAttribute("aria-hidden") === "true" ||
          /(?:^|\s)(?:hidden|sr-only)(?:\s|$)/.test(entry.getAttribute("class") ?? "") ||
          /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)(?:\s*!important)?\s*(?:;|$)/i.test(entry.getAttribute("style") ?? "")) return;
      if (entry.hasAttribute("hidden")) {
        if (entry.tagName !== "DIV" || !committed.has(entry.id)) return;
        if (scope === "document") scope = entry.id;
      }
    }
    return scope;
  }

  const badges = home.querySelectorAll("a.season-patch-link").flatMap(node => {
    const scope = visibleScope(node);
    return scope ? [{ scope, text: normalized(node.text), build: node.getAttribute("title"), href: node.getAttribute("href") }] : [];
  });
  const samples = home.querySelectorAll(".home-patch-sample time").flatMap(node => {
    const scope = visibleScope(node);
    return scope ? [{ scope, text: normalized(node.text), sampleAt: node.getAttribute("datetime"),
      ...(node.hasAttribute("data-sample-days") && { days: Number(node.getAttribute("data-sample-days")),
        rank: node.getAttribute("data-sample-rank") ?? "" }),
      current: /^(?:数据|体系)更新(?:\s|$)/.test(normalized(node.parentNode.text)) }] : [];
  });
  return { badges, samples };
}

function compareObserved(expected, catalog, markers) {
  const observed = { catalog: { build: catalog?.build ?? null, seasonId: catalog?.seasonId ?? null,
    boards: Array.isArray(catalog?.boards) ? catalog.boards.length : null }, home: markers };
  if (!observed.catalog.boards) return { state: "catalog-unavailable", observed };
  if (String(catalog.build) !== expected.build || catalog.seasonId !== expected.seasonId) {
    return { state: "different-build", observed };
  }
  const matching = markers.badges.filter(badge => badge.build === expected.build && badge.text === expected.badge && badge.href === "/updates");
  if (!matching.length) return { state: "different-marker", observed };
  const scopes = new Set(matching.map(badge => badge.scope));
  const visible = markers.samples.filter(sample => scopes.has(sample.scope));
  const distinct = new Map(visible.map(sample => [JSON.stringify([sample.sampleAt, sample.text, sample.current, sample.days, sample.rank]), sample]));
  if (distinct.size !== 1) return { state: distinct.size ? "ambiguous-sample" : "missing-sample", observed };
  const sample = distinct.values().next().value;
  observed.sample = sample;
  if (!sample.current) return { state: "previous-batch", observed };
  if (expected.scope && (sample.rank !== expected.scope.rank || sample.days !== expected.scope.days)) {
    return { state: "different-scope", observed };
  }
  const sampled = time(sample.sampleAt);
  if (!Number.isFinite(sampled) || sample.text !== beijingDateTime.format(new Date(sampled))) {
    return { state: "invalid-sample-marker", observed };
  }
  const expectedTime = time(expected.sampleAt);
  return { state: sampled === expectedTime ? "exact" : sampled > expectedTime ? "superseded" : "stale-sample", observed };
}

export function compareModuleReceipts(expected, health) {
  const observed = Array.isArray(health?.modules) ? health.modules : [];
  return Object.entries(expected).map(([id, candidate]) => {
    const entries = observed.filter(row => row.id === id);
    const live = entries.length === 1 ? entries[0] : undefined;
    const receipt = live?.receipt;
    let state = "missing";
    if (receipt && live.ok === true && receipt.sampledAt === live.sampledAt) {
      if (isDeepStrictEqual(candidate, receipt)) state = "exact";
      else if (Date.parse(receipt.sampledAt) > Date.parse(candidate.sampledAt) &&
          Number.isSafeInteger(receipt.records) && receipt.records > 0 && Number.isFinite(receipt.games) &&
          typeof receipt.example?.key === "string" && Number.isFinite(receipt.example.games)) state = "superseded";
      else state = "different";
    } else if (live?.ok === false) state = "unhealthy";
    return { id, state, expected: candidate, observed: receipt ?? null };
  });
}

export async function verifyAutomaticDataLive(expected, {
  origin = defaultOrigin, timeoutMs = 180_000, intervalMs = 5_000, fetcher = fetch,
  clock = () => performance.now(), sleep = pause,
} = {}) {
  const start = clock(), deadline = start + timeoutMs;
  let attempts = 0, last;
  do {
    attempts++;
    const budget = Math.max(1, Math.min(15_000, Math.ceil(deadline - clock())));
    const request = async (path, format) => {
      const response = await fetcher(new URL(path + "?rum_ignore=1", origin), {
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(budget),
      });
      // A module outside this profile can be stale. Evaluate requested modules separately.
      if (!response.ok && !(path === "/api/health/data" && response.status === 503)) throw new Error(`${path} HTTP ${response.status}`);
      return response[format]();
    };
    const [catalog, home, health] = await Promise.allSettled([
      request("/api/guides/catalog", "json"), request("/", "text"),
      ...(expected.modules ? [request("/api/health/data", "json")] : []),
    ]);
    if (catalog.status === "fulfilled" && home.status === "fulfilled") {
      last = compareObserved(expected, catalog.value, readHomeMarkers(home.value));
      if (["exact", "superseded"].includes(last.state)) {
        const modules = compareModuleReceipts(expected.modules ?? {}, health?.value);
        const family = modules.find(row => row.id === "guide-family-stats");
        if (family?.observed && time(family.observed.sampledAt) !== time(last.observed.sample.sampleAt)) {
          family.state = "different-home-sample";
        }
        const failed = modules.filter(row => !["exact", "superseded"].includes(row.state));
        last.observed.modules = modules;
        if (!failed.length) {
          if (modules.some(row => row.state === "superseded")) last.state = "superseded";
          return { ok: true, ...last, expected, attempts, elapsedMs: Math.round(clock() - start) };
        }
        last = { ...last, state: "partial", failedModules: failed.map(row => row.id),
          ...(health?.status === "rejected" && { error: String(health.reason) }) };
      }
    } else {
      last = { state: "unavailable", errors: [catalog, home].filter(result => result.status === "rejected")
        .map(result => String(result.reason?.message ?? result.reason)) };
    }
    const remaining = deadline - clock();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  } while (clock() < deadline);
  return { ok: false, timedOut: true, ...last, expected, attempts, elapsedMs: Math.round(clock() - start) };
}

async function main() {
  const { values } = parseArgs({ options: {
    candidate: { type: "string" }, receipt: { type: "string" }, module: { type: "string", multiple: true }, origin: { type: "string", default: defaultOrigin },
    "timeout-ms": { type: "string", default: "180000" }, "interval-ms": { type: "string", default: "5000" },
  } });
  if (!values.candidate) throw new Error("请用 --candidate 指定候选工作树根目录");
  const origin = new URL(values.origin);
  const timeoutMs = Number(values["timeout-ms"]), intervalMs = Number(values["interval-ms"]);
  if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash || !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 || timeoutMs > 900_000 || !Number.isSafeInteger(intervalMs) || intervalMs < 1 || intervalMs > 900_000) {
    throw new Error("无效的正式站地址或回查时限");
  }
  const load = async file => JSON.parse(await readFile(resolve(values.candidate, "site/data", file + ".json"), "utf8"));
  const [current, family] = await Promise.all([load("current-patch"), load("guide-family-stats")]);
  const expected = candidateData(current, family);
  if (values.receipt) {
    const { modules } = JSON.parse(await readFile(resolve(values.receipt), "utf8"));
    if (!Array.isArray(modules) || !modules.length || modules.some(id => !/^[a-z][a-z-]+$/.test(id))) throw new Error("采集回执缺少有效模块");
    const requested = values.module ?? modules;
    if (requested.some(id => !modules.includes(id))) throw new Error("重读模块未包含在本批回执内");
    expected.modules = Object.fromEntries(await Promise.all(requested.map(async id => [id, moduleReceipt(id, await load(id))])));
  } else if (values.module) throw new Error("定向读回需要 --receipt");
  const result = await verifyAutomaticDataLive(expected, { origin: origin.origin, timeoutMs, intervalMs });
  if (process.env.GITHUB_OUTPUT && result.ok) await appendFile(process.env.GITHUB_OUTPUT, "live_state=" + result.state + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) {
    const summary = ["### 正式站数据读回", "", result.state === "superseded" ? "有后继批次覆盖，详见当前在线回执" : result.state,
      "", "| 模块 | 结果 | 候选采样 | 在线采样 |", "| --- | --- | --- | --- |",
      ...(result.observed?.modules ?? []).map(row => `| ${row.id} | ${row.state} | ${row.expected.sampledAt} | ${row.observed?.sampledAt ?? "缺失"} |`)];
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary.join("\n") + "\n");
  }
  console.log(JSON.stringify({ origin: origin.origin, ...result }, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
