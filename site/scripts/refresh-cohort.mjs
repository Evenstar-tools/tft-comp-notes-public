import { readFile } from "node:fs/promises";
import { cohortWindowDays, normalizeRank, rankedTiers } from "../domain/rank-scope.mjs";

const rankedQueues = new Set(["RANKED", "RANKED_TFT", "1100"]);
const queueKey = value => String(value ?? "").toUpperCase();

// Only the reviewed mapping can exempt a group. Candidate snapshots are untrusted.
export function isolationCapacity(entries, bindings) {
  const held = new Set(bindings.filter(row => row.reviewHold === true).map(row => row.clusterId));
  const count = entries.filter(row => !held.has(row?.clusterId)).length;
  const limit = Math.min(3, Math.max(1, Math.floor(bindings.length / 5)));
  const summary = `站主暂缓 ${entries.length - count} 项，漂移隔离 ${count}/${limit}，剩余 ${Math.max(0, limit - count)} 个名额${count > limit ? "，停止发布" :
    count === limit ? "，下个新增漂移将停发" : ""}。数据维护人复核，站主核定`;
  return { count, limit, held, summary };
}

export function refreshCohort(current) {
  const season = /^s([1-9]\d*)-(pbe|live)$/.exec(current.seasonId ?? "");
  const { patch, bPatch = season?.[2] === "live" ? "" : undefined } = current.metaTftPatch ?? {};
  if (!season || !/^\d+\.\d+$/.test(patch ?? "") || !/^[a-z]?$/.test(bPatch ?? "#")) {
    throw new Error("current-patch.json 缺少有效赛季或 MetaTFT 补丁映射");
  }
  const [, number, channel] = season;
  const pbe = channel === "pbe";
  const queue = pbe ? "PBE" : "RANKED";
  const queueMatches = value => pbe ? queueKey(value) === queue : rankedQueues.has(queueKey(value));
  if (current.queue !== undefined && !queueMatches(current.queue)) throw new Error("current-patch.json 的赛季与队列不一致");
  const tiers = current.tierFilter === undefined ? [] : Array.isArray(current.tierFilter)
    ? current.tierFilter : String(current.tierFilter).split(",");
  const normalized = tiers.map(value => String(value).trim().toUpperCase());
  if (current.tierFilter !== undefined && (pbe || !normalized.length || normalized.some(rank => !rankedTiers.includes(rank)))) {
    throw new Error("tierFilter 须为正式服有效段位列表");
  }
  const rank = normalizeRank(normalized);
  const windowDays = cohortWindowDays(current);
  const trendWindowDays = current.trendWindowDays ?? windowDays;
  if (![windowDays, trendWindowDays].every(days => Number.isSafeInteger(days) && days > 0) || trendWindowDays > windowDays) {
    throw new Error("采集与趋势窗口须为有效天数，趋势不得长于主窗口");
  }
  const set = "TFTSet" + number;
  const apiQueue = pbe ? "PBE" : "1100";
  return {
    pbe, set, queue, queueMatches, apiQueue, patch, bPatch, version: patch + bPatch, build: String(current.build ?? ""),
    season: "S" + number, edition: current.seasonId + "-" + patch,
    label: pbe ? "PBE" : "Ranked", rank, windowDays, trendWindowDays, wholePatch: current.patchWindowDays !== undefined,
    filters: { queue: apiQueue, patch, b_patch: bPatch, days: String(windowDays), ...(rank && { rank }) },
    lookupUrl: `https://data.metatft.com/lookups/${set}_${pbe ? "pbe" : "latest"}_en_us.json`,
    compsUrl: `https://www.metatft.com/${pbe ? "pbe-comps" : "comps"}`,
  };
}

export function verifyLookup(lookup, cohort) {
  const metadata = lookup._metadata;
  const release = metadata?.release ?? "";
  const pbeLookup = String(metadata?.patch ?? "").toLowerCase() === "pbe" || /\.pbe$/i.test(release);
  if (metadata?.set !== cohort.set || (cohort.pbe ? metadata.patch !== "pbe" : pbeLookup) ||
      /^rls-(\d+\.\d+)\./.exec(release)?.[1] !== cohort.patch) {
    throw new Error("MetaTFT lookup does not match the active season and patch");
  }
}

// A checked-in Riot crosswalk supplies identifiers only while MetaTFT's
// ranked alias still returns the PBE dictionary. Queries keep their ranked scope.
export async function loadLookup(cohort, fetchLookup) {
  const lookup = await fetchLookup(cohort.lookupUrl);
  try {
    verifyLookup(lookup, cohort);
    return lookup;
  } catch (error) {
    if (cohort.pbe || String(lookup?._metadata?.patch).toLowerCase() !== "pbe" ||
        !/^\d+$/.test(cohort.build)) throw error;
    const path = new URL(`../data/ranked-lookup/${cohort.set}-${cohort.patch}-${cohort.build}-en_us.json`, import.meta.url);
    const reference = JSON.parse(await readFile(path, "utf8").catch(reason => {
      if (reason.code === "ENOENT") throw error;
      throw reason;
    }));
    const { set, patch, build, locale } = reference.rankedReference ?? {};
    if (set !== cohort.set || patch !== cohort.patch || build !== cohort.build || locale !== "en_us" ||
        ![reference.units, reference.items, reference.traits].every(rows => Array.isArray(rows) && rows.length)) throw error;
    return reference;
  }
}

export function verifyItemWindow(data, cohort, itemId) {
  const version = data.unit_games?.[0]?.patch;
  if (data.filter_adjustment || !cohort.queueMatches(data.queue_id) || data.tft_set !== cohort.set ||
      data.unit_games?.length !== 1 || !Array.isArray(version) || version.length !== 2 ||
      version[0] !== cohort.patch || version[1] !== cohort.bPatch ||
      !Number.isFinite(data.updated) || data.updated <= 0) {
    throw new Error("Unexpected MetaTFT cohort for " + itemId);
  }
}

export function archiveBatchId(cohort, date, history) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) throw new Error("无效的归档数据日");
  const season = cohort.season.toLowerCase();
  if (!cohort.pbe) {
    const tiers = new Set(cohort.rank?.split(","));
    const suffix = rankedTiers.filter(tier => tiers.has(tier)).join("-").toLowerCase();
    return `ranked-${season}-${cohort.version}${suffix ? "-" + suffix : ""}${cohort.wholePatch ? "-d" + cohort.windowDays : ""}`;
  }
  if (!/^\d+$/.test(cohort.build)) throw new Error("缺少已核验的 PBE 构建号");
  const id = `pbe-${season}-${date}-${cohort.version}`;
  const legacy = history.find(entry => entry.id === id);
  return !legacy || String(legacy.build) === cohort.build ? id : `${id}-${cohort.build}`;
}
