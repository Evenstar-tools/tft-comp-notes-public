import { itemMap, season, unitMap } from "@/data";
import currentPatch from "@/data/current-patch.json";
import { specialItemWearers } from "@/data/special-item-wearers";
import { currentWearerSnapshot, gearSampleMinimum, visibleGearSample } from "@/domain/gear-wearer";
import { gearHref, itemName } from "@/domain/gear-library";
import { rankedWearers } from "@/domain/site-search";
import { isOfficialEdition, sameEdition } from "@/domain/version-updates";

const wins = { query: "", order: "wins", excluded: [], wearer: "" } as const;
const href = gearHref("special", wins);

export function currentArtifactRanking(edition: string) {
  const snapshot = specialItemWearers;
  if (!sameEdition(edition, season.id) || !sameEdition(edition, currentPatch.seasonId) ||
      !currentWearerSnapshot(snapshot, currentPatch) ||
      (isOfficialEdition(edition) && (snapshot.rankedScope !== "international" || !["RANKED", "RANKED_TFT", "1100"].includes(snapshot.queue?.toUpperCase() ?? "")))) return { href };

  const minGames = gearSampleMinimum("artifact", snapshot.minGames);
  const ranked = Object.entries(snapshot.items).flatMap(([id, sample]) => {
    const item = itemMap.get(id);
    const { totalGames, winRate } = sample;
    if (item?.category !== "artifact" || totalGames === undefined || !Number.isSafeInteger(totalGames) ||
        totalGames < minGames || winRate === undefined || !Number.isFinite(winRate) || winRate < 0 || winRate > 1) return [];
    return [{ item, games: totalGames, winRate, sample }];
  }).sort((a, b) => b.winRate - a.winRate || b.games - a.games || a.item.id.localeCompare(b.item.id));
  const rows = ranked.slice(0, 6).map(({ sample, ...entry }) => {
    const eligible = sample.rows.filter(row => unitMap.has(row.unitId) && visibleGearSample("artifact", row.games));
    const order = eligible.some(row => row.games >= minGames && typeof row.mean === "number") ? "mean" : "games";
    const holders = rankedWearers(eligible, minGames).slice(0, 2).flatMap(({ unitId, games, mean }) => {
      const unit = unitMap.get(unitId);
      if (!unit) return [];
      const { id, name, image } = unit;
      return [{ unit: { id, name, image }, games, mean, href: gearHref("special", wins, { item: entry.item.id, unit: id }) }];
    });
    return { ...entry, name: itemName(entry.item), href: gearHref("special", wins, { item: entry.item.id }), order, holders };
  });
  // The full list is only sent on the artifact tab. Never send the raw wearer snapshot.
  const comparison = ranked.map(({ item, sample, games, winRate }) => ({
    id: item.id, games, winRate,
    wearers: sample.rows.flatMap(row => {
      if (!unitMap.has(row.unitId) || !Number.isSafeInteger(row.games) || row.games < minGames) return [];
      const mean = row.mean !== undefined && row.mean >= 1 && row.mean <= 8 ? row.mean : null;
      const rate = row.winRate !== undefined && row.winRate >= 0 && row.winRate <= 1 ? row.winRate : null;
      return [[row.unitId, row.games, mean, rate] as const];
    }),
  }));
  return { href, data: { rows, comparison, minGames, source: [snapshot.source, snapshot.version].join(" · ") } };
}
