import { mkdir, readFile, writeFile } from "node:fs/promises";

// Prerender just the default selection. A detail link needs one small group,
// while a reverse search can fetch the groups for its category in parallel.
export function splitGearIndex(standard, special, specialItems, emblems) {
  const defaultItem = "TFT_Item_RapidFireCannon";
  const radiant = new Set(specialItems.filter(item => item.category === "radiant").map(item => item.id));
  const index = {
    defaultItem, standard: { ...standard, items: {} }, special: { ...special, items: {} },
    parts: {}, emblemIds: Object.keys(emblems),
  };
  const chunks = {};
  let position = 0;
  for (const snapshot of [standard, special]) {
    for (const [id, sample] of Object.entries(snapshot.items)) {
      // Placement deltas belong to the hero page. Never mutate its input.
      const rows = sample.rows.map(({ placementDelta, ...row }) => row);
      if (id === defaultItem && snapshot === standard) {
        index.standard.items[id] = { ...sample, rows };
        continue;
      }
      const key = snapshot === standard ? "standard-" + Math.floor(position++ / 8)
        : radiant.has(id) ? "radiant" : "special";
      index.parts[id] = key;
      (chunks[key] ??= {})[id] = { ...sample, rows };
    }
  }
  return { index, chunks };
}

// The live unit endpoint only needs completed item IDs, never the season or item descriptions.
export function completedGearIds(items, references) {
  return items.flatMap(({ category, id }) => {
    const source = references[id]?.pbeId;
    return category === "completed" && source ? [[source, id]] : [];
  });
}

export async function prepareGearIndex() {
  const read = async name => JSON.parse(await readFile("data/" + name + ".json", "utf8"));
  const [standard, special, equipment, emblemStats, season, references] = await Promise.all([
    read("item-wearers"), read("special-item-wearers"), read("special-equipment"), read("emblem-stats"),
    read("season"), read("item-reference"),
  ]);
  const { index, chunks } = splitGearIndex(standard, special, equipment.items, emblemStats.emblems);
  await mkdir(".gear-index/chunks", { recursive: true });
  async function emit(name, value) {
    const path = ".gear-index/" + name + ".json";
    const json = JSON.stringify(value);
    if (json !== await readFile(path, "utf8").catch(() => undefined)) await writeFile(path, json, "utf8");
  }
  await Promise.all(Object.entries(chunks).map(([key, data]) => emit("chunks/" + key, data)));
  await emit("completed", completedGearIds(season.items, references.items));
  await emit("index", index);
}
