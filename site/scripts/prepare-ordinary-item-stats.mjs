import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fetchItemCohort, itemPlacementDelta, placements, rounded } from "./special-item-cohort.mjs";
import { refreshCohort } from "./refresh-cohort.mjs";
import { rankedExplorer, usesRankedExplorer } from "./ranked-gear-explorer.mjs";

const dataUrl = name => new URL("../data/" + name + ".json", import.meta.url);
const { values: { evidence, out } } = parseArgs({ options: { evidence: { type: "string" }, out: { type: "string" } } });
if (evidence) await mkdir(evidence, { recursive: true });
const read = name => readFile(dataUrl(name), "utf8").then(JSON.parse);
const [previous, reference, source, current] = await Promise.all(
  ["item-wearers", "item-reference", "conditional-gear-unit-ids", "current-patch"].map(read),
);
const cohort = refreshCohort(current);
const days = cohort.windowDays;
if (cohort.patch !== source.patch) throw new Error("Verify the equipment source IDs against the active patch");
// The opening ranked snapshot starts empty. Spatula and Pan are covered by the emblem collector.
const ids = previous.sampleStatus === "pending"
  ? Object.keys(reference.items).filter(id => id !== "TFT_Item_Spatula" && id !== "TFT_Item_FryingPan")
  : Object.keys(previous.items);
const unitIds = new Map(Object.entries(source.units).map(([id, apiName]) => [apiName, id]));
const sourceIds = ids.map(id => reference.items[id]?.pbeId);
if (sourceIds.some(id => !id) || new Set(sourceIds).size !== ids.length) {
  throw new Error("Expected a unique source ID for every ordinary equipment row");
}

const minGames = previous.minGames;
const endpoint = "https://api-hc.metatft.com/tft-stat-api/item_detail";
const explorer = usesRankedExplorer(cohort) ? rankedExplorer(cohort, days) : undefined;
const explorerOverall = explorer && await explorer.units();

async function collect(id, itemName) {
  const query = new URLSearchParams({
    itemName, ...cohort.filters, days: String(days), permit_filter_adjustment: "false",
  });
  const url = endpoint + "?" + query;
  const { data: result, stats: { games: totalGames, mean, winRate } } = explorer
    ? await explorer.item(itemName)
    : await fetchItemCohort(url, itemName, cohort, days);
  const overall = explorerOverall ?? new Map(result.units_overall.map(row => [row.unit, row.places]));
  const rows = result.units.flatMap(row => {
    const stats = placements(row.places);
    const unitId = unitIds.get(row.unit);
    if (!unitId && stats.games >= minGames) throw new Error("Unmapped wearer " + row.unit + " · " + itemName);
    if (!unitId || !stats.games) return [];
    const baseline = overall.get(row.unit);
    const appearances = baseline && placements(baseline).games;
    const placementDelta = itemPlacementDelta(row.places, baseline, minGames);
    return [{
      unitId, ...stats,
      ...(appearances >= stats.games && { rate: rounded(stats.games / appearances) }),
      ...(placementDelta !== undefined && { placementDelta }),
    }];
  }).sort((a, b) => b.games - a.games || a.unitId.localeCompare(b.unitId));
  if (new Set(rows.map(row => row.unitId)).size !== rows.length) throw new Error("Duplicate wearer for " + itemName);
  if (evidence) await writeFile(join(evidence, `ordinary-${id}.json`), JSON.stringify(explorer ? { itemName, source: "MetaTFT Explorer", result } : { url, result }) + "\n", "utf8");
  const sourceUrl = new URL(previous.items[id]?.url ?? `https://www.metatft.com/items/${itemName}`);
  for (const [key, value] of Object.entries({ set: cohort.set, ...cohort.filters, days: String(days) })) {
    sourceUrl.searchParams.set(key, value);
  }
  if (!cohort.rank) sourceUrl.searchParams.delete("rank");
  return { id, updated: result.updated, data: { url: sourceUrl.href, totalGames, mean, winRate, rows } };
}

const collected = [];
for (let i = 0; i < ids.length; i += 4) {
  const batch = await Promise.allSettled(ids.slice(i, i + 4).map((id, j) => collect(id, sourceIds[i + j])));
  collected.push(...batch);
}
const failures = collected.filter(row => row.status === "rejected");
if (failures.length) throw new AggregateError(failures.map(row => row.reason), "Ordinary equipment refresh incomplete");
const rows = collected.map(row => row.value);
const updated = new Date(Math.min(...rows.map(row => row.updated)));
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(updated);
if (previous.updatedAt ? updated.toISOString() < previous.updatedAt : date < previous.date) throw new Error("Older ordinary equipment snapshot");
const snapshot = {
  source: "MetaTFT", version: `${cohort.season} ${cohort.label} ${cohort.version}`, window: `最近 ${days} 天`, date,
  ...(!cohort.pbe && { queue: cohort.queue, rankedScope: "international" }),
  updatedAt: updated.toISOString(), minGames, items: Object.fromEntries(rows.map(row => [row.id, row.data])),
};
await writeFile(out ?? dataUrl("item-wearers"), JSON.stringify(snapshot, null, 2) + "\n", "utf8");
console.log(snapshot.version, snapshot.updatedAt, rows.length, "items,", rows.filter(row => row.data.totalGames).length, "with samples");
