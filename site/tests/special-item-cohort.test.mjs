import test from "node:test";
import assert from "node:assert/strict";
import { fetchItemCohort, itemCohort, itemPlacementDelta } from "../scripts/special-item-cohort.mjs";
import { rankedExplorer } from "../scripts/ranked-gear-explorer.mjs";
import { refreshCohort } from "../scripts/refresh-cohort.mjs";

const pbeCohort = refreshCohort({ seasonId: "s19-pbe", metaTftPatch: { patch: "19.1", bPatch: "a" } });

test("item placement delta compares against the same hero without the item", () => {
  const overall = [100, 0, 100, 0, 0, 0, 0, 0];
  const worn = [100, 0, 0, 0, 0, 0, 0, 0];
  assert.equal(itemPlacementDelta(worn, overall, 100), -2);
  assert.equal(itemPlacementDelta([0, 0, 100, 0, 0, 0, 0, 0], overall, 100), 2);
  assert.equal(itemPlacementDelta(worn, overall, 101), undefined);
  assert.equal(itemPlacementDelta(worn, [100, 0, 99, 0, 0, 0, 0, 0], 100), undefined);
  assert.equal(itemPlacementDelta(worn, [99, 0, 101, 0, 0, 0, 0, 0], 100), undefined);
  assert.equal(itemPlacementDelta(worn, undefined, 100), undefined);
});

test("item scores match the wearers' exact hotfix and day window", () => {
  const hotfix = ["19.1", "a"];
  const first = [2, 0, 0, 0, 0, 0, 0, 1];
  const second = [0, 1, 0, 0, 0, 0, 0, 0];
  const outside = Array(8).fill(100);
  const result = {
    updated: 1, queue_id: "pbe", tft_set: "TFTSet19", unit_games: [{ patch: hotfix }],
    dates: [
      { itemName: "chalice", patch: hotfix, day: 1, places: first },
      { itemName: "chalice", patch: hotfix, day: 2, places: second },
      { itemName: "chalice", patch: ["19.1", ""], day: 1, places: outside },
      { itemName: "chalice", patch: hotfix, day: 4, places: outside },
      { itemName: "another-item", patch: hotfix, day: 1, places: outside },
    ],
    units: [{ places: first }, { places: second }],
  };
  assert.deepEqual(itemCohort(result, "chalice", pbeCohort, 3), {
    version: "19.1a", stats: { games: 4, mean: 3, winRate: 0.5 },
  });
  // The independent daily rollup can lag behind the ranked wearers by a game.
  const newerWearers = [{ places: first }, { places: [0, 2, 0, 0, 0, 0, 0, 0] }];
  assert.equal(itemCohort({ ...result, units: newerWearers }, "chalice", pbeCohort, 3).stats.games, 5);
  assert.throws(() => itemCohort({ ...result, units: [{ places: outside }] }, "chalice", pbeCohort, 3), /disagree/);
});

test("a rolling wearer cohort may span one extra day bucket from the same hotfix", () => {
  const patch = ["19.1", "a"];
  const early = [156, 73, 63, 47, 44, 30, 16, 26];
  const boundary = [4, 8, 3, 5, 3, 3, 2, 2];
  const full = early.map((count, i) => count + boundary[i]);
  const result = {
    updated: 1, queue_id: "pbe", tft_set: "TFTSet19", unit_games: [{ patch }],
    dates: [
      { itemName: "emblem", patch, day: 3, places: early },
      { itemName: "emblem", patch, day: 4, places: boundary },
      { itemName: "emblem", patch: ["19.1", ""], day: 4, places: Array(8).fill(100) },
    ],
    units: [{ places: full }],
  };
  assert.equal(itemCohort(result, "emblem", pbeCohort, 3).stats.games, 485);
  assert.throws(() => itemCohort({ ...result, dates: result.dates.filter(row => row.day !== 4) }, "emblem", pbeCohort, 3), /disagree/);
});

test("transient item rollup mismatch is retried without accepting the inconsistent counts", async () => {
  const patch = ["19.1", "c"];
  const places = [20, 15, 15, 15, 10, 10, 10, 5];
  const aligned = {
    updated: 1, queue_id: "pbe", tft_set: "TFTSet19", unit_games: [{ patch }],
    dates: [{ itemName: "fishbones", patch, day: 1, places }], units: [{ places }],
  };
  const inconsistent = { ...aligned, units: [{ places: [100, 0, 0, 0, 0, 0, 0, 0] }] };
  const requests = [];
  const url = "https://example.test/items?itemName=fishbones&days=3";
  const pbe191c = refreshCohort({ seasonId: "s19-pbe", metaTftPatch: { patch: "19.1", bPatch: "c" } });
  const result = await fetchItemCohort(url, "fishbones", pbe191c, 3, async request => {
    requests.push(request);
    return Response.json(requests.length === 1 ? inconsistent : aligned);
  });
  assert.deepEqual(requests, [url, "https://example.test/items?days=3&itemName=fishbones"]);
  assert.equal(result.stats.winRate, 0.2);
  assert.deepEqual(result.data, aligned);
});

test("ranked item collection reads the dedicated wearer rows and counts each finish once", async () => {
  const cohort = refreshCohort({ seasonId: "s19-live", metaTftPatch: { patch: "19.1" } });
  const requests = [];
  const counts = games => [games, 0, 0, 0, 0, 0, 0, 0];
  const explorer = rankedExplorer(cohort, 3, async request => {
    const url = new URL(request);
    requests.push(url);
    const data = url.pathname.endsWith("/items")
      ? [{ items: "DA_InfinityEdge", placement_count: counts(150) }]
      : [{ unit_items: null, placement_count: counts(400) },
        { unit_items: "DA_Aphelios19&DA_InfinityEdge", placement_count: counts(119) },
        { unit_items: "DA_Jinx19&DA_InfinityEdge", placement_count: counts(94) }];
    return Response.json({ data });
  });
  const { stats, data } = await explorer.item("DA_InfinityEdge");
  assert.equal(stats.games, 150);
  assert.deepEqual(data.units.map(row => [row.unit, row.places[0]]), [["DA_Aphelios19", 119], ["DA_Jinx19", 94]]);
  assert.ok(requests.some(url => url.pathname.endsWith("/item_units/DA_InfinityEdge")));
  assert.ok(requests.some(url => url.pathname.endsWith("/items")));
  for (const url of requests) {
    assert.equal(url.searchParams.get("queue"), "1100");
    assert.equal(url.searchParams.get("patch"), "19.1");
    assert.equal(url.searchParams.get("permit_filter_adjustment"), "false");
  }
});
