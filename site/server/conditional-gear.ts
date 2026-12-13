import source from "@/data/conditional-gear-unit-ids.json";
import references from "@/data/item-reference.json";
import season from "@/data/season.json";
import type { HeroItemSample } from "@/domain/hero-insights";
import { conditionalGearSource, maxLockedGearItems, remainingGearRows } from "@/domain/conditional-gear";
import { gearBuildCohort, gearBuildUnit, type GearBuildCohort } from "@/domain/gear-build-source";

const upstream = "https://api-hc.metatft.com/tft-explorer-api/unit_builds/";
const explorer = "https://www.metatft.com/explorer";
const unitStats = "https://api-hc.metatft.com/tft-stat-api/";
const minGames = conditionalGearSource.minGames;
const limit = 600;
const maximumBytes = 512 * 1024;
const cacheMilliseconds = 5 * 60 * 1000;
const cacheEntries = 40;

export const conditionalGearAvailable = Boolean(gearBuildCohort());

function cohortFilters({ queue, patch, bPatch, rank, windowDays }: GearBuildCohort) {
  return {
    queue, patch, days: String(windowDays), duplicate_unit_count: "0",
    ...(bPatch && { b_patch: bPatch }),
    ...(rank && { rank }),
  };
}

const referenceItems: Readonly<Record<string, { pbeId?: string }>> = references.items;
const gameItems = new Map<string, string>();
const singleGameItems = new Map<string, string>();
for (const item of season.items) {
  const sourceId = referenceItems[item.id]?.pbeId;
  // The extra items from Thief's Gloves are rolled, so its three slots
  // do not offer the player two further item decisions.
  if (!sourceId || item.category !== "completed") continue;
  singleGameItems.set(sourceId, item.id);
  if (item.id !== "TFT_Item_ThiefsGloves") gameItems.set(sourceId, item.id);
}
const sourceItems = new Map([...gameItems].map(([sourceId, itemId]) => [itemId, sourceId]));

type GearQuery = { unitApi: string; stars: "1" | "2" | "3"; lockedItems: string[]; cohort: GearBuildCohort; showSmallSamples?: boolean; singleItems?: boolean };
type GearBuild = { items: [string, string, string]; games: number; mean: number };
type Cohort = { builds: GearBuild[]; asOf: string };
const cache = new Map<string, Cohort & { expires: number }>();

export function readGearQuery(params: URLSearchParams): GearQuery | undefined {
  const lockedItems = params.getAll("item");
  const periodIds = params.getAll("stats");
  const views = params.getAll("view");
  const view = views[0];
  if (params.getAll("unit").length !== 1 || params.getAll("stars").length !== 1 ||
      periodIds.length > 1 || views.length > 1 || (view !== undefined && view !== "table" && view !== "single") ||
      params.size !== 2 + lockedItems.length + periodIds.length + views.length ||
      (view === "single" && lockedItems.length > 0) || lockedItems.length > maxLockedGearItems ||
      new Set(lockedItems).size !== lockedItems.length) return;
  const unitApi = gearBuildUnit(params.get("unit") ?? "");
  const stars = params.get("stars");
  if (!unitApi || lockedItems.some(id => !sourceItems.has(id))
      || (stars !== "1" && stars !== "2" && stars !== "3")) return;
  const cohort = gearBuildCohort(periodIds[0]);
  if (!cohort) return;
  return { unitApi, stars, lockedItems, cohort, showSmallSamples: view === "table", singleItems: view === "single" };
}

async function readGearPayload(response: Response): Promise<unknown> {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maximumBytes) {
    throw new Error("MetaTFT build response unavailable");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel();
        throw new Error("MetaTFT build response too large");
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

function buildRows(payload: unknown, unitApi: string): GearBuild[] {
  const body = payload as { data?: unknown; filter_adjustment?: unknown } | null;
  const data = body?.data;
  if (body?.filter_adjustment || !Array.isArray(data) || data.length > limit) throw new Error("Invalid MetaTFT build table");
  const seen = new Set<string>();
  const builds: GearBuild[] = [];
  for (const row of data) {
    const key = row?.unit_builds;
    const counts = row?.placement_count;
    if (typeof key !== "string" || key.length > 420 || !Array.isArray(counts) || counts.length !== 8
        || counts.some(count => !Number.isSafeInteger(count) || count < 0 || count > 10_000_000)) {
      throw new Error("Invalid MetaTFT build row");
    }
    const [holder, gear, extra] = key.split("&");
    if (holder !== unitApi || gear === undefined || extra !== undefined) {
      throw new Error("Wrong MetaTFT item holder");
    }
    const ids = gear.split("|").map(id => gameItems.get(id));
    const [first, second, third] = ids.sort();
    if (ids.length !== 3 || !first || !second || !third) continue;
    const items: [string, string, string] = [first, second, third];
    const signature = items.join("|");
    if (seen.has(signature)) throw new Error("Duplicate MetaTFT build row");
    seen.add(signature);
    const games = counts.reduce((sum, count) => sum + count, 0);
    if (!games) continue;
    const mean = counts.reduce((sum, count, index) => sum + count * (index + 1), 0) / games;
    builds.push({ items, games, mean });
  }
  return builds.sort((a, b) => b.games - a.games);
}

async function loadCohort(unitApi: string, stars: GearQuery["stars"], cohort: GearBuildCohort): Promise<Cohort> {
  const key = `${cohort.queue}/${cohort.patch}/${cohort.bPatch ?? ""}/${cohort.rank ?? ""}/${cohort.windowDays}/${unitApi}/${stars}`;
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.expires > now) return existing;
  cache.delete(key);
  const filter = new URLSearchParams({
    ...cohortFilters(cohort), compact: "true", formatnoarray: "true",
    permit_filter_adjustment: "false",
    unit_tier_numitems_unique: `${unitApi}-1_${stars}_3`,
    item_holder_unit: `${unitApi}-1`,
  });
  const response = await fetch(`${upstream}${encodeURIComponent(unitApi)}?${filter}`, {
    headers: { Accept: "application/json", Referer: "https://www.metatft.com/" },
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  });
  const builds = buildRows(await readGearPayload(response), unitApi);
  if (cache.size >= cacheEntries) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  const asOf = new Date().toISOString();
  const entry = { builds, asOf, expires: Date.now() + cacheMilliseconds };
  cache.set(key, entry);
  return entry;
}

export async function conditionalGearBuilds({ unitApi, stars, lockedItems, cohort, showSmallSamples }: GearQuery) {
  const { builds, asOf } = await loadCohort(unitApi, stars, cohort);
  const rows = lockedItems.length
    ? remainingGearRows(builds, lockedItems)
    : builds.filter(build => showSmallSamples || build.games >= minGames).slice(0, 3);
  const sourceQuery = new URLSearchParams({
    ...cohortFilters(cohort), tab: "builds", set: source.set,
    unit: `${unitApi}-1_${stars}_3`, item_holder_unit: `${unitApi}-1`,
  });
  const channel = cohort.queue === "PBE" ? "PBE" : "正式服";
  return { rows, patch: `${channel} ${cohort.patch}${cohort.bPatch ?? ""}`, windowDays: cohort.windowDays, minGames, asOf, sourceUrl: `${explorer}?${sourceQuery}`, limit };
}


type UnitDetail = {
  unit?: string;
  tft_set?: string;
  queue_id?: number;
  filter_adjustment?: unknown;
  levels?: { lvl_items: [string | number, string | number]; places: unknown }[];
  tier?: number;
  num_items?: number;
  items?: { itemName: string; places: unknown }[];
};

const singleCache = new Map<string, { expires: number; rows: Promise<HeroItemSample[]> }>();

function placementCounts(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== 8 ||
      value.some(count => !Number.isSafeInteger(count) || count < 0 || count > 10_000_000)) {
    throw new Error("Invalid MetaTFT item placement counts");
  }
  return value;
}

const placementTotal = (counts: number[]) => counts.reduce((sum, count, index) => sum + count * (index + 1), 0);
const gameTotal = (counts: number[]) => counts.reduce((sum, count) => sum + count, 0);

async function fetchUnitDetail(endpoint: string, filter: URLSearchParams, unitApi: string, cohort: GearBuildCohort) {
  const response = await fetch(unitStats + endpoint + "?" + filter, {
    headers: { Accept: "application/json", Referer: "https://www.metatft.com/" },
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  });
  const data = await readGearPayload(response) as UnitDetail;
  if (data?.unit !== unitApi || data.tft_set !== source.set ||
      String(data.queue_id) !== cohort.queue || data.filter_adjustment) {
    throw new Error("Wrong MetaTFT unit cohort");
  }
  return data;
}

async function loadSingleItems({ unitApi, stars, cohort }: GearQuery) {
  const { duplicate_unit_count: _duplicateCount, ...filters } = cohortFilters(cohort);
  const base = new URLSearchParams({ ...filters, unit: unitApi, permit_filter_adjustment: "false" });
  const selected = new URLSearchParams(base);
  selected.set("tier", stars);
  selected.set("num_items", "3");
  const [overall, sample] = await Promise.all([
    fetchUnitDetail("unit_detail_overall", base, unitApi, cohort),
    fetchUnitDetail("unit_detail_items", selected, unitApi, cohort),
  ]);
  if (!Array.isArray(overall.levels) || !Array.isArray(sample.items) ||
      Number(sample.tier) !== Number(stars) || Number(sample.num_items) !== 3) {
    throw new Error("Wrong MetaTFT star or item count");
  }
  const level = overall.levels.find(row => String(row.lvl_items[0]) === stars && Number(row.lvl_items[1]) === 3);
  const baseline = placementCounts(level?.places ?? Array(8).fill(0));
  const total = gameTotal(baseline);
  const rankTotal = placementTotal(baseline);
  const rows: HeroItemSample[] = [];
  for (const { itemName, places } of sample.items) {
    // MetaTFT reports each copy separately. The first copy counts each wearer once.
    const itemId = itemName.endsWith("-1") ? singleGameItems.get(itemName.slice(0, -2)) : undefined;
    if (!itemId) continue;
    const counts = placementCounts(places);
    const games = gameTotal(counts);
    if (games < minGames) continue;
    if (counts.some((count, index) => count > baseline[index])) throw new Error("MetaTFT item sample exceeds its cohort");
    const mean = placementTotal(counts) / games;
    const rate = games / total;
    const row: HeroItemSample = { itemId, games, mean, rate };
    if (total - games >= minGames) {
      // Match the MetaTFT hero page's standard-error adjustment and its cap
      // on the effective wearer count when a single item dominates the cohort.
      const capped = rate > .85;
      const effective = capped ? total * (.85 + .1 * rate / 3) : games;
      const referenceMean = (rankTotal - mean * effective) / (total - effective);
      const variance = counts.reduce((sum, count, index) => sum + count * (index + 1 - mean) ** 2, 0) / games;
      const adjustment = 1.282 * Math.sqrt(variance / games);
      row.placementDelta = mean + adjustment - referenceMean;
      row.comparison = { referenceMean, adjustment, capped };
    }
    rows.push(row);
  }
  return rows.sort((a, b) => b.games - a.games || a.itemId.localeCompare(b.itemId)).slice(0, 6);
}

export async function conditionalGearSingleItems(query: GearQuery) {
  const key = JSON.stringify([query.unitApi, query.stars, cohortFilters(query.cohort)]);
  const existing = singleCache.get(key);
  if (existing && existing.expires > Date.now()) return { rows: await existing.rows };
  singleCache.delete(key);
  if (singleCache.size >= cacheEntries) {
    const oldest = singleCache.keys().next().value;
    if (oldest !== undefined) singleCache.delete(oldest);
  }
  const entry = { expires: Date.now() + cacheMilliseconds, rows: loadSingleItems(query) };
  singleCache.set(key, entry);
  try {
    return { rows: await entry.rows };
  } catch (error) {
    if (singleCache.get(key) === entry) singleCache.delete(key);
    throw error;
  }
}
