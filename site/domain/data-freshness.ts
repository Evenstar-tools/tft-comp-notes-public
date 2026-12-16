import trends from "../data/comp-trends.json" with { type: "json" };
import currentPatch from "../data/current-patch.json" with { type: "json" };
import emblems from "../data/emblem-stats.json" with { type: "json" };
import guideCarries from "../data/guide-carry-stats.json" with { type: "json" };
import guideFamilies from "../data/guide-family-stats.json" with { type: "json" };
import placements from "../data/guide-placement.json" with { type: "json" };
import heroes from "../data/hero-stats.json" with { type: "json" };
import items from "../data/item-wearers.json" with { type: "json" };
import specialItems from "../data/special-item-wearers.json" with { type: "json" };
import traits from "../data/trait-stats.json" with { type: "json" };

const HOUR_MS = 60 * 60 * 1000;
const FAST_LIMIT_HOURS = 14;
const DAILY_LIMIT_HOURS = 32;

type Snapshot = Record<string, unknown>;
type ModuleDefinition = {
  data: Snapshot;
  limitHours: number;
  timeKey: string;
  collection: string;
  list?: boolean;
  pendingAux?: readonly string[];
};

// Field and empty-collection definitions mirror verify-data-integrity.py:17–45 (MODULES, PENDING_AUXILIARY, SAMPLE_TIMES).
const MODULES = {
  "guide-family-stats": { data: guideFamilies, limitHours: FAST_LIMIT_HOURS, timeKey: "updatedAt",
    collection: "rows", list: true, pendingAux: ["smallSamples", "previous", "totalFinishes"] },
  "comp-trends": { data: trends, limitHours: FAST_LIMIT_HOURS, timeKey: "capturedAt",
    collection: "series", list: true, pendingAux: ["batches", "discoveries", "families"] },
  "hero-stats": { data: heroes, limitHours: DAILY_LIMIT_HOURS, timeKey: "updatedAt",
    collection: "rows", pendingAux: ["previous"] },
  "item-wearers": { data: items, limitHours: DAILY_LIMIT_HOURS, timeKey: "updatedAt", collection: "items" },
  "special-item-wearers": { data: specialItems, limitHours: DAILY_LIMIT_HOURS, timeKey: "updatedAt", collection: "items" },
  "emblem-stats": { data: emblems, limitHours: DAILY_LIMIT_HOURS, timeKey: "updatedAt", collection: "emblems" },
  "trait-stats": { data: traits, limitHours: DAILY_LIMIT_HOURS, timeKey: "asOf",
    collection: "rows", pendingAux: ["scopes", "comparison"] },
  "guide-placement": { data: placements, limitHours: DAILY_LIMIT_HOURS, timeKey: "date", collection: "records", list: true,
    pendingAux: ["formationComparisons"] },
  "guide-carry-stats": { data: guideCarries, limitHours: DAILY_LIMIT_HOURS, timeKey: "updatedAt", collection: "rows", list: true },
} satisfies Record<string, ModuleDefinition>;

type ModuleId = keyof typeof MODULES;
type DataSample = {
  id: ModuleId; sampledAt: string | null; pending: boolean;
  launchAt?: string;
  coreCoverage?: ReturnType<typeof placementCoverage>;
};
const moduleIds = Object.keys(MODULES) as ModuleId[];
const rankedQueues = new Set(["RANKED", "RANKED_TFT", "1100"]);
const sampleTimeKeys = ["fullUpdatedAt", "updatedAt", "date", "asOf", "reviewedAt", "capturedAt"];
const liveEdition = /^(s[1-9]\d*-live)(?:-|$)/;
const isoTime = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.(\d+))?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function wholeMatch(pattern: RegExp, value: unknown) {
  if (typeof value !== "string") return null;
  const match = pattern.exec(value);
  return match?.[0] === value ? match : null;
}

function isRecord(value: unknown): value is Snapshot {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isRankedQueue(value: unknown) {
  return (typeof value === "string" || typeof value === "number") && rankedQueues.has(String(value).toUpperCase());
}

// verify-data-integrity.py:74 (timestamp) accepts offset-aware ISO times with microsecond precision.
function sampleInstant(value: unknown) {
  if (typeof value !== "string") return null;
  const match = wholeMatch(isoTime, value);
  if (!match || value.startsWith("0000-")) return null;
  const day = value.slice(0, 10);
  const midnight = new Date(`${day}T00:00:00Z`);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || !Number.isFinite(+midnight) || midnight.toISOString().slice(0, 10) !== day) return null;
  return { ms, subMs: Number((match[1] ?? "").padEnd(6, "0").slice(3, 6)) / 1000 };
}

// verify-data-integrity.py:158 (module_scope) normalizes legacy stats metadata before checking a pending snapshot.
function pendingScope(id: ModuleId, data: Snapshot) {
  const value = Object.hasOwn(data, "seasonId") ? data.seasonId : data.edition;
  const scope = typeof value === "string" ? liveEdition.exec(value)?.[1] : undefined;
  const { queue, patch } = data;
  if (id === "guide-placement" && typeof patch === "string") {
    return { scope, queue, patch: patch.replace(/^Ranked /, "") };
  }
  if (id === "hero-stats" || id === "item-wearers" || id === "special-item-wearers") {
    const version = wholeMatch(/^(S\d+) (PBE|Ranked) (\d+\.\d+[a-z]?)$/, data.version);
    if (version) return { scope: version[2] === "Ranked" ? `${version[1].toLowerCase()}-live` : undefined,
      queue: version[2], patch: version[3] };
  }
  if (id === "emblem-stats" && typeof data.set === "string") {
    return { scope: data.mode === "PBE" ? undefined : `${data.set.toLowerCase()}-live`, queue: data.mode, patch };
  }
  if (id === "trait-stats" && Number.isInteger(data.season)) {
    return { scope: queue === "PBE" ? undefined : `s${data.season}-live`, queue, patch };
  }
  return { scope, queue, patch };
}

// verify-data-integrity.py:122 (current_patch) and :277 (check_pending_module).
function isPending(id: ModuleId, data: Snapshot, current: Snapshot) {
  const { seasonId, build, label, metaTftPatch, effectiveAt } = current;
  if (current.launchTransition !== true || typeof seasonId !== "string" || liveEdition.exec(seasonId)?.[1] !== seasonId ||
      !wholeMatch(/^[1-9]\d*$/, build) || typeof label !== "string" || !label.trim() || !sampleInstant(effectiveAt) ||
      !isRecord(metaTftPatch) || !wholeMatch(/^\d+\.\d+$/, metaTftPatch.patch) ||
      (Object.hasOwn(metaTftPatch, "bPatch") && metaTftPatch.bPatch !== "") ||
      (Object.hasOwn(current, "queue") && !isRankedQueue(current.queue))) return false;

  const { scope, queue, patch } = pendingScope(id, data);
  if (scope !== seasonId || !isRankedQueue(queue) || patch !== metaTftPatch.patch || data.build !== build ||
      (id === "trait-stats" && data.sourcePatch != null && data.sourcePatch !== patch) ||
      sampleTimeKeys.some(key => data[key] != null)) return false;

  const definition: ModuleDefinition = MODULES[id];
  const { collection, list, pendingAux } = definition;
  const records = data[collection];
  const empty = id === "guide-placement" ? Array.isArray(records) && records.every(row =>
    isRecord(row) && row.games === 0 && !row.observedOn && !row.placementCounts && !row.retainedReason) :
    list ? Array.isArray(records) && records.length === 0 : isRecord(records) && Object.keys(records).length === 0;
  return empty && !pendingAux?.some(key => {
    const value = data[key];
    if (Array.isArray(value)) return value.length > 0;
    if (isRecord(value)) return Object.keys(value).length > 0;
    return Boolean(value);
  });
}

function placementCoverage(batch: Snapshot) {
  const cores = (Array.isArray(batch.records) ? batch.records : []).filter(row =>
    isRecord(row) && row.systemSample && !row.sourcePeriod && !row.windowHours && !row.detailOnly && !row.promotionCore);
  const retained = cores.filter(row => row.retainedReason).map(row => ({
    sectionId: row.sectionId, date: row.observedOn, reason: row.retainedReason,
  }));
  const sampled = cores.filter(row => typeof row.observedOn === "string" && typeof batch.date === "string" &&
    row.observedOn >= batch.date && !row.retainedReason);
  const eligible = cores.filter(row => row.games >= 100 && Number.isFinite(row.mean)).length;
  const stale = cores.filter(row => !sampled.includes(row) && !(row.retainedReason &&
    [0, 24 * HOUR_MS].includes(Date.parse(String(batch.date)) - Date.parse(row.observedOn))));
  return { total: cores.length, sampled: sampled.length, eligible, retained, stale: stale.map(row => row.sectionId) };
}

// Public readback uses aggregate values and one stable example, never private boards or raw source URLs.
export function moduleReceipt(id: ModuleId, data: Snapshot = MODULES[id].data) {
  const { sampledAt } = readDataSample(id, data);
  const rows = data[MODULES[id].collection];
  if (!isRecord(rows) && !Array.isArray(rows)) throw new Error(id + " 缺少数据集合");
  const records: [string, Snapshot][] = Object.entries(rows).filter((pair): pair is [string, Snapshot] => isRecord(pair[1]));
  const batches = Array.isArray(data.batches) ? data.batches.filter(isRecord) : [];
  const batch = batches.find(row => row.capturedAt === sampledAt);
  const counts = records.filter(([, row]) => !row.sourcePeriod).map(([key, row]) => {
    const points = Array.isArray(row.points) ? row.points : [];
    const value = id === "comp-trends" ? points.find(point => point.batchId === batch?.id) : row;
    const games = id === "trait-stats" ? Object.values(row).flat().reduce<number>((n, count) => n + Number(count), 0) :
      Number(value?.games ?? value?.totalGames ?? 0);
    const team = isRecord(row.conditions) ? row.conditions.teamId : row.teamId;
    return { key: String(row.clusterId ?? row.id ?? team ?? row.sectionId ?? key), games };
  });
  const example = counts.reduce((best, item) => best.games >= item.games ? best : item, { key: "", games: -1 });
  return { sampledAt, records: counts.length, games: counts.reduce((sum, item) => sum + item.games, 0), example };
}

// verify-data-integrity.py:305 (check_module) takes the greatest batch instant for comp-trends, preserving the source string.
export function readDataSample(id: ModuleId, data: Snapshot = MODULES[id].data, current: Snapshot = currentPatch): DataSample {
  if (data.sampleStatus === "pending") {
    const pending = isPending(id, data, current);
    return { id, sampledAt: null, pending, ...(pending && { launchAt: String(current.effectiveAt) }) };
  }
  if (id === "guide-placement") {
    const sampledAt = data.fullUpdatedAt ?? data.date;
    return { id, pending: false, sampledAt: typeof sampledAt === "string" ? sampledAt : null, coreCoverage: placementCoverage(data) };
  }

  const { timeKey } = MODULES[id];
  if (id !== "comp-trends") {
    const value = data[timeKey];
    return { id, sampledAt: typeof value === "string" ? value : null, pending: false };
  }

  let sampledAt: string | null = null;
  let latest: ReturnType<typeof sampleInstant> = null;
  for (const batch of Array.isArray(data.batches) ? data.batches : []) {
    const value = isRecord(batch) ? batch[timeKey] : null;
    const instant = sampleInstant(value);
    if (typeof value !== "string" || !instant) return { id, sampledAt: null, pending: false };
    if (!latest || instant.ms > latest.ms || (instant.ms === latest.ms && instant.subMs > latest.subMs)) {
      latest = instant;
      sampledAt = value;
    }
  }
  return { id, sampledAt, pending: false };
}

const builtDataSamples = moduleIds.map(id => readDataSample(id));
const builtReceipts = new Map(moduleIds.map(id => [id, moduleReceipt(id)]));

export function checkFastFreshness(family: Snapshot, trends: Snapshot, now = Date.now()) {
  const replacements = new Map<ModuleId, Snapshot>([["guide-family-stats", family], ["comp-trends", trends]]);
  const receipts = new Map(builtReceipts);
  const samples = builtDataSamples.map(sample => {
    const data = replacements.get(sample.id);
    if (!data) return sample;
    receipts.set(sample.id, moduleReceipt(sample.id, data));
    return readDataSample(sample.id, data);
  });
  return checkDataFreshness(samples, now, receipts);
}

export function checkDataFreshness(samples: readonly DataSample[] = builtDataSamples, now = Date.now(),
  receipts = samples === builtDataSamples ? builtReceipts : undefined) {
  const byId = new Map(samples.map(sample => [sample.id, sample]));
  const failures: string[] = [];
  const pending: string[] = [];
  const warnings: string[] = [];
  const modules = moduleIds.map(id => {
    const { limitHours } = MODULES[id];
    const sample = byId.get(id);
    const receipt = receipts?.get(id);
    if (sample?.pending) {
      const elapsed = (now - Date.parse(sample.launchAt ?? "")) / HOUR_MS;
      const expired = !Number.isFinite(elapsed) || elapsed >= 12;
      if (expired) failures.push(`${id} 开服后仍待采集（上限 12 小时）`);
      else {
        pending.push(id);
        if (elapsed >= 4 && limitHours === FAST_LIMIT_HOURS) {
          warnings.push(`${id} 开服 +${elapsed >= 8 ? 8 : 4} 小时仍待采集，请核对模型基线与采集回执`);
        }
      }
      return { id, sampledAt: null, ageHours: null, limitHours, ok: !expired, ...(receipt && { receipt }) };
    }

    const sampledAt = sample?.sampledAt ?? null;
    // Legacy full runs recorded a UTC day only. Never promote a single-board timestamp to the batch clock.
    const dayOnly = id === "guide-placement" && /^\d{4}-\d\d-\d\d$/.test(sampledAt ?? "");
    const time = sampleInstant(dayOnly ? sampledAt + "T00:00:00Z" : sampledAt);
    const age = time ? (now - time.ms - time.subMs) / HOUR_MS : null;
    const ageHours = dayOnly ? null : age;
    const coverage = sample?.coreCoverage;
    const before = failures.length;
    if (age === null) failures.push(`${id} 缺少有效采样时间`);
    else if (age < -5 / 60) failures.push(`${id} 采样时间超前 5 分钟以上`);
    else if (dayOnly && age >= 48) failures.push(`${id} 整批采样日已早于昨日`);
    else if (!dayOnly && age > limitHours) failures.push(`${id} 距上次采样约 ${age.toFixed(2)} 小时（上限 ${limitHours} 小时）`);
    if (coverage?.stale.length) {
      failures.push(`逐盘核心未覆盖 ${coverage.stale.join("、")}`);
    }
    if (coverage?.retained.length) warnings.push(`逐盘留用 ${coverage.retained.length} 条核心，详见 coreCoverage.retained`);
    return { id, sampledAt: age === null ? null : sampledAt, ageHours, limitHours, ok: failures.length === before,
      ...(coverage && { coreCoverage: coverage }), ...(receipt && { receipt }) };
  });
  const placementDay = byId.get("guide-placement")?.sampledAt?.slice(0, 10);
  const familyTime = sampleInstant(byId.get("guide-family-stats")?.sampledAt);
  if (placementDay && familyTime && placementDay < new Date(familyTime.ms).toISOString().slice(0, 10)) {
    warnings.push(`体系与逐盘采样日不同，逐盘为 ${placementDay}（UTC）`);
  }
  const ok = failures.length === 0;
  const reason = !ok ? `${failures.join("，")}。` : pending.length
    ? `${pending.join("、")} 处于正式服开服待采集状态。`
    : "各检查模块的采样时间均在有效期内。";
  return { ok, checkedAt: new Date(now).toISOString(), modules, reason, warnings };
}
