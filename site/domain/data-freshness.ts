import trends from "../data/comp-trends.json" with { type: "json" };
import currentPatch from "../data/current-patch.json" with { type: "json" };
import emblems from "../data/emblem-stats.json" with { type: "json" };
import guideCarries from "../data/guide-carry-stats.json" with { type: "json" };
import guideFamilies from "../data/guide-family-stats.json" with { type: "json" };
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
  "guide-carry-stats": { data: guideCarries, limitHours: DAILY_LIMIT_HOURS, timeKey: "updatedAt", collection: "rows", list: true },
} satisfies Record<string, ModuleDefinition>;

type ModuleId = keyof typeof MODULES;
type DataSample = { id: ModuleId; sampledAt: string | null; pending: boolean };
const moduleIds = Object.keys(MODULES) as ModuleId[];
const rankedQueues = new Set(["RANKED", "RANKED_TFT", "1100"]);
const sampleTimeKeys = ["updatedAt", "date", "asOf", "reviewedAt", "capturedAt"];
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
  const empty = list ? Array.isArray(records) && records.length === 0 : isRecord(records) && Object.keys(records).length === 0;
  return empty && !pendingAux?.some(key => {
    const value = data[key];
    if (Array.isArray(value)) return value.length > 0;
    if (isRecord(value)) return Object.keys(value).length > 0;
    return Boolean(value);
  });
}

// verify-data-integrity.py:305 (check_module) takes the greatest batch instant for comp-trends, preserving the source string.
export function readDataSample(id: ModuleId, data: Snapshot = MODULES[id].data, current: Snapshot = currentPatch): DataSample {
  if (data.sampleStatus === "pending") return { id, sampledAt: null, pending: isPending(id, data, current) };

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

export function checkDataFreshness(samples: readonly DataSample[] = builtDataSamples, now = Date.now()) {
  const byId = new Map(samples.map(sample => [sample.id, sample]));
  const failures: string[] = [];
  const pending: string[] = [];
  const modules = moduleIds.map(id => {
    const { limitHours } = MODULES[id];
    const sample = byId.get(id);
    if (sample?.pending) {
      pending.push(id);
      return { id, sampledAt: null, ageHours: null, limitHours, ok: true };
    }

    const sampledAt = sample?.sampledAt ?? null;
    const time = sampleInstant(sampledAt);
    const ageHours = time ? (now - time.ms - time.subMs) / HOUR_MS : null;
    const ok = ageHours !== null && ageHours <= limitHours;
    if (ageHours === null) failures.push(`${id} 缺少有效采样时间`);
    else if (!ok) failures.push(`${id} 距上次采样约 ${ageHours.toFixed(2)} 小时（上限 ${limitHours} 小时）`);

    return { id, sampledAt: ageHours === null ? null : sampledAt, ageHours, limitHours, ok };
  });
  const ok = failures.length === 0;
  const reason = !ok ? `${failures.join("，")}。` : pending.length
    ? `${pending.join("、")} 处于正式服开服待采集状态。`
    : "各检查模块的采样时间均在有效期内。";
  return { ok, checkedAt: new Date(now).toISOString(), modules, reason };
}
