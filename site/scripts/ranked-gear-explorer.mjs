import { setTimeout as delay } from "node:timers/promises";
import { placements } from "./special-item-cohort.mjs";

const root = "https://api-hc.metatft.com/tft-explorer-api/";

export function usesRankedExplorer(cohort) {
  return !cohort.pbe && cohort.set === "TFTSet19";
}

export function rankedExplorer(cohort, days, fetcher = fetch) {
  const updated = Date.now();
  const filters = { ...cohort.filters, days: String(days), permit_filter_adjustment: "false",
    formatnoarray: "true", compact: "true" };

  async function rows(group, itemId) {
    const route = itemId ? "item_units/" + encodeURIComponent(itemId) : group;
    const url = root + route + "?" + new URLSearchParams(filters);
    for (const backoff of [0, 800, 3_000]) {
      if (backoff) await delay(backoff);
      let response;
      try {
        response = await fetcher(url, { signal: AbortSignal.timeout(18000), cache: "no-store" });
      } catch (error) {
        if (backoff === 3_000) throw error;
        continue;
      }
      if (response.status === 429 || response.status >= 500) {
        if (backoff !== 3_000) continue;
      }
      if (!response.ok) throw new Error(`Explorer HTTP ${response.status} · ${group}`);
      const data = await response.json();
      if (data.filter_adjustment || !Array.isArray(data.data))
        throw new Error("Unexpected ranked Explorer cohort · " + group);
      return data.data.map(row => {
        const places = row.placement_count;
        return { value: row[group], places, games: placements(places).games };
      });
    }
  }

  async function byId(group) {
    const result = await rows(group);
    const mapped = new Map();
    for (const row of result) {
      if (typeof row.value !== "string") continue;
      if (mapped.has(row.value)) throw new Error("Duplicate ranked Explorer " + group + " · " + row.value);
      mapped.set(row.value, row.places);
    }
    if (!mapped.size) throw new Error("Missing ranked Explorer " + group);
    return mapped;
  }

  let itemTotals;
  async function item(id) {
    // item_units is restricted to the requested item at the source. The
    // generic grouped endpoint mixes other equipped items and caps results.
    itemTotals ??= byId("items");
    const [totals, groups] = await Promise.all([itemTotals, rows("unit_items", id)]);
    const itemTotal = placements(totals.get(id) ?? Array(8).fill(0));
    const wearers = new Map();
    const ending = "&" + id;
    for (const row of groups) {
      if (row.value === null) continue;
      if (typeof row.value !== "string" || !row.value.endsWith(ending))
        throw new Error("Unexpected ranked Explorer item · " + id);
      const unit = row.value.slice(0, -ending.length);
      if (wearers.has(unit)) throw new Error("Duplicate ranked Explorer wearer · " + unit);
      wearers.set(unit, row.places);
    }
    if (Boolean(itemTotal.games) !== Boolean(wearers.size))
      throw new Error("Ranked Explorer total and wearer coverage differ · " + id);
    return {
      stats: itemTotal,
      data: { units: [...wearers].map(([unit, places]) => ({ unit, places })), updated },
    };
  }

  return { updated, units: () => byId("units"), item };
}
