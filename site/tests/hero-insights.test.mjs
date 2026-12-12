import assert from "node:assert/strict";
import test from "node:test";
import { commonHeroItems, heroCostRankTone, rankHeroes, sortHeroItems } from "../domain/hero-insights.ts";
import { heroGearFilters } from "../domain/hero-library-url.ts";
import { validHeroReturn } from "../domain/library-navigation.ts";
import { isHeroGuideList } from "../domain/hero-guides.ts";

test("hero loadout links retain star, explicit locks and archive when returning from a guide", () => {
  const known = new Set(["blade", "bow", "vest"]);
  for (const ids of [[], ["blade"], ["bow", "vest"]]) {
    const gear = ids.join("%2C") || "none";
    const link = new URL(`https://local.test/heroes?unit=ashe&stars=3&gear=${gear}&gearSort=mean&stats=previous#hero-gear`);
    assert.equal(link.hash, "#hero-gear");
    assert.equal(link.searchParams.get("unit"), "ashe");
    assert.equal(link.searchParams.get("stats"), "previous");
    assert.deepEqual(heroGearFilters(link.searchParams, known, 2), { stars: 3, ids, sort: "mean" });
    const back = link.pathname + link.search + "&board=example";
    assert.equal(validHeroReturn(back), back);
    assert.equal(validHeroReturn(back + "&gear=vest"), undefined);
    assert.equal(validHeroReturn(back + "&unknown=1"), undefined);
  }
  assert.deepEqual(heroGearFilters(new URLSearchParams(), known, 2), { stars: 2, ids: undefined, sort: "games" });
  assert.deepEqual(heroGearFilters(new URLSearchParams("stars=5&gear=bad,bow,bow,blade,vest&gearSort=bad"), known, 2),
    { stars: 2, ids: ["bow", "blade"], sort: "games" });
});

test("single-item ranking puts missing metrics last and does not disturb the original lock order", () => {
  const rows = [
    { itemId: "vest", games: 500, mean: 4.8 },
    { itemId: "blade", games: 300, mean: 3.9, placementDelta: 0 },
    { itemId: "bow", games: 220, placementDelta: -0.5 },
  ];
  assert.deepEqual(sortHeroItems(rows, "placementDelta").map(row => row.itemId), ["bow", "blade", "vest"]);
  assert.deepEqual(sortHeroItems(rows, "mean").map(row => row.itemId), ["blade", "vest", "bow"]);
  assert.equal(rows[0].itemId, "vest");
});

test("related guide responses distinguish no matches from missing or unusable board data", () => {
  const guide = { id: "example", group: "主C、主坦", boardId: "main", board: "六级", title: "寒冰",
    example: { position: 21, stars: 3, items: ["bow"] } };
  assert.equal(isHeroGuideList([]), true);
  assert.equal(isHeroGuideList([guide]), true);
  for (const invalid of [undefined, {}, [null], [{ ...guide, example: null }], [{ ...guide, example: { ...guide.example, items: null } }]]) {
    assert.equal(isHeroGuideList(invalid), false);
  }
});

test("ranks forms independently within the same cost and excludes thin samples", () => {
  const result = (mean, games = 100) => ({ games, mean, top4Rate: 0.5, winRate: 0.1 });
  const ranks = rankHeroes([
    { id: "gnar", cost: 1 }, { id: "lillia", cost: 1 },
    { id: "akali-kda", cost: 5 }, { id: "akali-true-damage", cost: 5 },
    { id: "nidalee", cost: 5 }, { id: "other", cost: 5 },
  ], {
    gnar: result(4.7), lillia: result(4.1),
    "akali-kda": result(2.8), "akali-true-damage": result(4.1),
    nidalee: result(4.1), other: result(1.1, 99),
  }, 100);
  assert.deepEqual(ranks.get("lillia"), { place: 1, total: 2 });
  assert.deepEqual(ranks.get("akali-kda"), { place: 1, total: 3 });
  assert.deepEqual(ranks.get("akali-true-damage"), { place: 2, total: 3 });
  assert.deepEqual(ranks.get("nidalee"), { place: 2, total: 3 });
  assert.equal(ranks.has("other"), false);
});

test("keeps complete items with enough wearer samples, ranked separately per form", () => {
  const samples = {
    gloves: { rows: [{ unitId: "akali-kda", games: 200 }, { unitId: "akali-true-damage", games: 99 }] },
    edge: { rows: [{ unitId: "akali-kda", games: 100, mean: 4.06, rate: 0.28, placementDelta: -0.17 }, { unitId: "akali-true-damage", games: 120, mean: null, rate: null }] },
    sword: { rows: [{ unitId: "akali-kda", games: 500 }] },
  };
  const items = new Map([["gloves", { category: "completed" }], ["edge", { category: "completed" }], ["sword", { category: "component" }]]);
  assert.deepEqual(commonHeroItems(items, samples, 100), {
    "akali-kda": [{ itemId: "gloves", games: 200 }, { itemId: "edge", games: 100, mean: 4.06, rate: 0.28, placementDelta: -0.17 }],
    "akali-true-damage": [{ itemId: "edge", games: 120 }],
  });
});

test("heroCostRankTone highlights top/bottom third within same cost and leaves small pools neutral", () => {
  assert.equal(heroCostRankTone(undefined), undefined);
  assert.equal(heroCostRankTone({ place: 1, total: 2 }), undefined);
  assert.equal(heroCostRankTone({ place: 1, total: 3 }), "strong");
  assert.equal(heroCostRankTone({ place: 2, total: 3 }), undefined);
  assert.equal(heroCostRankTone({ place: 3, total: 3 }), "weak");
  assert.equal(heroCostRankTone({ place: 7, total: 22 }), "strong");
  assert.equal(heroCostRankTone({ place: 8, total: 22 }), undefined);
  assert.equal(heroCostRankTone({ place: 15, total: 22 }), undefined);
  assert.equal(heroCostRankTone({ place: 16, total: 22 }), "weak");
});
