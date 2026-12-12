import { mkdir, readFile, writeFile } from "node:fs/promises";

// The item library doesn't display placement deltas. Keep the original
// snapshot intact for the hero page and other consumers.
export async function prepareGearIndex() {
  const snapshot = JSON.parse(await readFile("data/item-wearers.json", "utf8"));
  for (const sample of Object.values(snapshot.items)) {
    for (const row of sample.rows) delete row.placementDelta;
  }
  const output = ".gear-index/item-wearers.json";
  const json = JSON.stringify(snapshot);
  if (json !== await readFile(output, "utf8").catch(() => undefined)) {
    await mkdir(".gear-index", { recursive: true });
    await writeFile(output, json, "utf8");
  }
}
