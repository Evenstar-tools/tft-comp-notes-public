import conditionalUnits from "../data/conditional-gear-unit-ids.json" with { type: "json" };
import type { PlacementRecord } from "./guide-placement";

const unitIds = new Map(Object.entries(conditionalUnits.units).map(([id, sourceId]) => [sourceId, id]));
const unitSelectors = new Set(["unit", "unit_unique", "unit_tier_unique", "unit_tier_numitems_unique", "item_holder_unit", "unit_item_unique"]);

function requiredUnits(url: string): Set<string> {
  const units = new Set<string>();
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return units;
  }

  for (const [key, value] of params) {
    const selector = key.match(/^sf\[\d+\]\[and\]\[\d+\]\[(\w+)\]$/)?.[1] ?? key;
    if (!unitSelectors.has(selector)) continue;
    // Comma-separated alternatives identify a required unit only when every
    // alternative is for the same unit, such as its two-star and three-star forms.
    const alternatives = value.split(",").map(token => unitIds.get(token.split(/[-&]/, 1)[0].trim()));
    const first = alternatives[0];
    if (first && alternatives.every(id => id === first)) units.add(first);
  }
  return units;
}

export function guideStatsPortraitIds(sample: Pick<PlacementRecord, "url" | "queryParts" | "conditions">): string[] {
  const queries = sample.queryParts?.length ? sample.queryParts.map(part => part.url) : [sample.url];
  const [first, ...rest] = queries.map(requiredUnits);
  const shared = [...first].filter(id => rest.every(units => units.has(id)));
  return shared.length ? shared : sample.conditions?.coreRoster ?? [];
}
