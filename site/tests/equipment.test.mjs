import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { equipItem, indexRecipes, transferEquipment, wornCombinations } from "../domain/equipment.ts";
import { thirdItems } from "../domain/guide-equipment.ts";
import { makeItemSearchTerms } from "../domain/item-search.ts";
import { artifactFits, gearFilterView, gearSlots, matchLoadout, partPriorities, planFromSearch, unmetConditions } from "../domain/gear-planner.ts";
import { conditionalGearCohorts, conditionalGearRows } from "../domain/conditional-gear.ts";
import { gearBuildCohort, gearBuildUnit } from "../domain/gear-build-source.ts";
import { compareGearWearerSamples, gearSampleMinimum, gearWearerMatches, gearWearerStats, parseGearOrder, visibleGearSample } from "../domain/gear-wearer.ts";
import { statPeriodLabel } from "../domain/stat-periods.ts";
import { itemGuideOrigin, itemLink } from "../domain/links.ts";
import { completedGearIds, splitGearIndex } from "../scripts/prepare-gear-index.mjs";

const { items, units } = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const catalog = new Map(items.map(item => [item.id, item]));
const recipes = indexRecipes(items);
const sword = "TFT_Item_BFSword";
const bow = "TFT_Item_RecurveBow";
const spatula = "TFT_Item_Spatula";
const slayer = "TFT_Item_MadredsBloodrazor";
const blade = "TFT_Item_Deathblade";
const pick = (worn, id) => equipItem(worn, catalog.get(id), recipes);

test("装备选阵保留重复散件、同行棋子和佩戴条件，排除项不入袋", () => {
  const names = makeItemSearchTerms(items, item => [item.name]);
  const plan = q => planFromSearch(q, { units, items }, names);
  const expected = { gear: "GuinsoosRageblade.RecurveBow.RecurveBow", gearUnit: "" };
  assert.deepEqual(plan("羊刀 + 反曲弓 + 反曲弓"), expected);
  assert.deepEqual(plan("羊刀＋两弓"), expected);
  assert.deepEqual(plan("狐狸 + 青龙刀 + 排除羊刀"), { gear: "SpearOfShojin", gearUnit: "狐狸" });
  assert.deepEqual(plan("狐狸携带青龙刀"), { gear: "SpearOfShojin", gearUnit: "狐狸携带青龙刀" });
  assert.deepEqual(plan("排除狐狸 + 铲子"), { gear: "pick", gearUnit: "" });
  assert.equal(plan(Array(6).fill("两弓").join("+")).gear.split(".").length, 10);
});

test("装备筛选只回显原棋子昵称，旧链接仍区分佩戴条件与主C", () => {
  assert.equal(gearFilterView("狐狸").text, "狐狸");
  assert.equal(gearFilterView("狐狸").wearer, undefined);
  const selected = gearFilterView("狐狸携带青龙刀");
  assert.equal(selected.text, "狐狸");
  assert.deepEqual(selected.wearer, { unit: "狐狸", item: "青龙刀", carry: false });
  assert.equal(gearFilterView("阿狸主C佩戴朔极之矛").wearer.carry, true);
  const many = gearFilterView("狐狸携带青龙刀 + 梅尔");
  assert.equal(many.text, "狐狸 + 梅尔");
  assert.equal(many.wearers.length, 1);
  assert.equal(many.wearer, undefined);
});

test("散件按本盘角色排序，双腰带算两份，已合成的羊刀不能再消耗散件", () => {
  const belt = "TFT_Item_GiantsBelt", rage = "TFT_Item_GuinsoosRageblade";
  const slots = gearSlots([
    { unit: units[0], role: "主坦", piece: { items: ["TFT_Item_WarmogsArmor"] } },
    { unit: units[1], role: "主C", piece: { items: [rage, "TFT_Item_LastWhisper"] } },
  ], catalog);
  const needs = partPriorities(slots);
  assert.equal(needs[0].id, bow);
  assert.equal(needs.find(s => s.id === belt).count, 2);
  assert.equal(needs.find(s => s.id === belt).uses.length, 1);
  const kit = [rage, bow, bow, belt];
  const matched = matchLoadout(slots, kit);
  assert.equal(matched.ready.length, 1);
  assert.equal(matched.crafted.length, 0);
  assert.deepEqual(matched.partial.map(p => p.missing), ["TFT_Item_SparringGloves", belt]);
  assert.deepEqual(matched.unused, [bow]);
  assert.equal(kit.length, 4);
});

test("抢用散件时优先凑齐两件，同一把弓不能重复使用", () => {
  const slots = gearSlots([{ unit: units[0], role: "主C", piece: { items: [
    "TFT_Item_GuinsoosRageblade", "TFT_Item_LastWhisper", "TFT_Item_HextechGunblade",
  ] } }], catalog);
  const matched = matchLoadout(slots, [bow, sword, "TFT_Item_NeedlesslyLargeRod", "TFT_Item_SparringGloves"]);
  assert.equal(matched.crafted.length, 2);
  assert.equal(matched.covered, 4);
  assert.equal(matched.partial.length, 0);
});

test("神器优先攻略指定换装，统计候选保留实际用得上的装备", () => {
  const ez = { unit: { id: "ezreal" }, role: "主C", piece: { items: [blade, slayer, "TFT_Item_LastWhisper"] } };
  const slots = gearSlots([ez],catalog);
  const fits = (rules, stats) => artifactFits([ez], slots, "DA_Artifact_SilvermereDawn", rules, stats);
  assert.deepEqual(fits([], []), []);
  const [fit] = fits([{kind: "required", unitId: "ezreal", replaces: blade}], []);
  assert.equal(fit.source, "guide");
  const prescribed = matchLoadout(slots,ez.piece.items,fit);
  assert.deepEqual(prescribed.unused,[blade]);
  assert.equal(prescribed.swapped, fit.replaced);
  const [inferred] = fits([], [{unitId: "ezreal", games: 105, mean: 3.9}]);
  assert.equal(inferred.source, "sample");
  assert.equal(inferred.replaced, undefined);
  const all = matchLoadout(slots, ez.piece.items, inferred);
  assert.equal(all.covered, 2);
  assert.equal(all.swapped.item.id, ez.piece.items[2]);
  assert.deepEqual(all.unused, [all.swapped.item.id]);
  const mixed = matchLoadout(slots, [ez.piece.items[2], sword, bow], inferred);
  assert.equal(mixed.swapped.item.id, blade);
  assert.deepEqual(mixed.ready.map(s => s.item.id), [ez.piece.items[2]]);
  assert.deepEqual(mixed.crafted.map(s => s.item.id), [slayer]);
  assert.ok(!mixed.remaining.includes(mixed.swapped));
  assert.deepEqual(ez.piece.items, [blade, slayer, "TFT_Item_LastWhisper"]);
});

test("神器不占窃贼手套或特殊锁装，不猜失效的攻略替换，不给已有神器重复换装", () => {
  const id = "DA_Artifact_LichBane";
  const special = ["DA_ThiefsGlovesRadiant", "DA_BlueBuffRadiant", "emblem", "support", id];
  const index = new Map(catalog);
  for (const key of special) index.set(key, { id: key, category: key === id ? "artifact" : "radiant" });
  function resolve(items, rules = []) {
    const member = { unit: { id: "jax" }, role: "主C", piece: { items } };
    const slots = gearSlots([member], index);
    const [fit] = artifactFits([member], slots, id, rules, [{unitId: "jax", games: 999, mean: 4.1}]);
    return fit && { fit, use: matchLoadout(slots, [], fit) };
  }
  assert.equal(resolve(["TFT_Item_ThiefsGloves"]), undefined);
  assert.equal(resolve(["DA_ThiefsGlovesRadiant"], [{kind: "required", unitId: "jax"}]), undefined);
  assert.equal(resolve(["DA_BlueBuffRadiant", "emblem", "support"]), undefined);
  assert.equal(resolve([blade, "emblem", "support"]).use.swapped.item.id, blade);
  assert.equal(resolve([blade], [{kind: "upgrade", unitId: "jax", replaces: slayer}]), undefined);
  assert.equal(resolve([blade]).use.swapped, undefined);
  const worn = resolve([id, slayer, blade]);
  assert.equal(worn.fit.source, "worn");
  assert.equal(worn.use.swapped, undefined);
});

test("密银黎明和光明蓝霸符可以二选一，独立海克斯要求仍生效", () => {
  const choices = ["DA_Artifact_SilvermereDawn", "DA_BlueBuffRadiant"].map(id => ({ id, kind:"required", anyOf:"encore-ezreal" }));
  const augment = { id: "hero", kind: "required" };
  const rows = [...choices, augment, {id:"bonus", kind:"upgrade"}];
  assert.deepEqual(unmetConditions(rows), [choices, [augment]]);
  assert.deepEqual(unmetConditions(rows, choices[0].id), [[augment]]);
});

test("装备首页只带默认装备，按需分组无遗漏且不改变英雄原始样本", () => {
  const load = name => JSON.parse(readFileSync(new URL("../data/" + name + ".json", import.meta.url), "utf8"));
  const items = load("season").items;
  const references = load("item-reference").items;
  const completed = completedGearIds(items, references);
  assert.deepEqual(completed, items.filter(item => item.category === "completed" && references[item.id]?.pbeId)
    .map(item => [references[item.id].pbeId, item.id]));
  assert.ok(completed.some(([, id]) => id === "TFT_Item_ThiefsGloves"));
  const standard = load("item-wearers");
  const special = load("special-item-wearers");
  const emblems = load("emblem-stats").emblems;
  const { index, chunks } = splitGearIndex(standard, special, load("special-equipment").items, emblems);
  assert.deepEqual(index.emblemIds, Object.keys(emblems));
  assert.deepEqual(Object.keys(index.standard.items), Object.hasOwn(standard.items, index.defaultItem) ? [index.defaultItem] : []);
  assert.deepEqual(index.special.items, {});
  for (const [kind, snapshot] of Object.entries({ standard, special })) {
    const restored = { ...index[kind].items };
    for (const [id, key] of Object.entries(index.parts)) {
      if (key.startsWith("standard-") === (kind === "standard")) restored[id] = chunks[key][id];
    }
    const expected = load(kind === "standard" ? "item-wearers" : "special-item-wearers");
    assert.deepEqual(snapshot, expected);
    for (const item of Object.values(expected.items)) for (const row of item.rows) delete row.placementDelta;
    assert.deepEqual({ ...index[kind], items: restored }, expected);
  }
});

test("同日同补丁切换段位时，英雄和装备的归档选项能区分两份快照", () => {
  const emerald = { id: "new", label: "正式服 19.1c · 12/13", channel: "ranked",
    rank: "CHALLENGER,DIAMOND,EMERALD,GRANDMASTER,MASTER" };
  const platinum = { ...emerald, id: "old", rank: emerald.rank + ",PLATINUM" };
  const archived = { ...platinum, id: "prior", label: "正式服 19.1b · 12/09" };
  const options = [emerald, platinum, archived];
  assert.deepEqual(options.map(entry => statPeriodLabel(entry, options)),
    ["19.1c · 12/13 · 翡翠+", "19.1c · 12/13 · 白金+", archived.label]);
  assert.equal(statPeriodLabel(emerald, [emerald]), emerald.label);
});

test("three-item builds use the active queue and never substitute the current patch for an archive", () => {
  const current = JSON.parse(readFileSync(new URL("../data/current-patch.json", import.meta.url), "utf8"));
  const rank = current.tierFilter?.slice().sort().join(",");
  assert.deepEqual(gearBuildCohort(), {
    ...current.metaTftPatch, queue: current.seasonId.endsWith("-live") ? "1100" : "PBE", ...(rank && { rank }),
    windowDays: current.patchWindowDays ?? 3,
  });
  assert.deepEqual(gearBuildCohort("pbe-s19-2026-12-02-19.2"), { queue: "PBE", patch: "19.2", bPatch: "", windowDays: 3 });
  assert.equal(gearBuildCohort("ranked-s19-19.1"), undefined);
  assert.equal(gearBuildCohort(""), undefined);
  assert.equal(gearBuildUnit("katarina"), "DA_Katarina19");
  assert.equal(gearBuildUnit("constructor"), undefined);
});

test("equipment transfers between same-name pieces without losing the source on a failed drop", () => {
  const from = { instanceId: "first", unitId: "elise", position: 0, stars: 1, items: [sword, sword, blade] };
  const to = { instanceId: "second", unitId: "elise", position: 1, stars: 1, items: [bow, blade, slayer] };
  const board = [from, to];
  const transfer = (index, id, target) => transferEquipment(board, from.instanceId, index, catalog.get(id), target, recipes);
  assert.equal(transfer(2, blade, to.instanceId), board, "full target without a recipe");
  assert.equal(transfer(1, sword, from.instanceId), board, "same piece");
  assert.equal(transfer(2, sword, to.instanceId), board, "stale item slot");
  assert.equal(transfer(0, sword, "missing"), board, "empty or removed target");
  const crafted = transfer(1, sword, to.instanceId);
  assert.deepEqual(crafted.map(piece => piece.items), [[sword, blade], [slayer, blade, slayer]]);
  assert.deepEqual(board.map(piece => piece.items), [[sword, sword, blade], [bow, blade, slayer]]);
});

test("wearer search finds aliases and pinyin and preserves ambiguous champion forms", () => {
  const matches = query => gearWearerMatches(units, query).map(({ unit, rank }) => [unit.id, rank]);
  assert.deepEqual(matches("奥巴马"), [["lucian", 3]]);
  assert.deepEqual(matches("GLFS"), [["graves", 3]]);
  assert.deepEqual(matches("格雷"), [["graves", 2]]);
  assert.deepEqual(matches("阿卡丽"), [["akali-kda", 3], ["akali-true-damage", 3]]);
  assert.deepEqual(matches("K/DA阿卡丽"), [["akali-kda", 3]]);
  assert.deepEqual(matches("羊刀"), []);
});

test("wearer comparisons use the individual sample and hide both rates under 100 games", () => {
  const rare = { games: 99, mean: 1.7, winRate: 0.9 };
  const common = { games: 200, mean: 3.9, winRate: 0.17 };
  const strong = { games: 100, mean: 3.5, winRate: 0.21 };
  assert.deepEqual(gearWearerStats(rare, 100), { games: 99 });
  assert.deepEqual(gearWearerStats(strong, 100), strong);
  const order = key => [rare, common, strong].sort((a, b) => compareGearWearerSamples(a, b, key, 100));
  assert.deepEqual(order("mean"), [strong, common, rare]);
  assert.deepEqual(order("wins"), [strong, common, rare]);
  assert.deepEqual(order("games"), [common, strong, rare]);
  assert.deepEqual(order("mean-desc"), [common, strong, rare]);
  assert.deepEqual(order("wins-asc"), [common, strong, rare]);
  assert.deepEqual(order("games-asc"), [rare, strong, common]);
  assert.equal(parseGearOrder("winRate"), "wins");
  assert.equal(parseGearOrder("wins-asc"), "wins-asc");
});

test("artifact, radiant and emblem equipment and wearer rows have inclusive display thresholds", () => {
  for (const [category, minimum] of [["radiant", 100], ["artifact", 100], ["emblem", 50]]) {
    assert.equal(gearSampleMinimum(category, 100), minimum);
    assert.equal(visibleGearSample(category), false);
    assert.equal(visibleGearSample(category, minimum - 1), false);
    assert.equal(visibleGearSample(category, minimum), true);
    const atMinimum = { games: minimum, mean: 3.44, winRate: 0.11 };
    assert.deepEqual(gearWearerStats(atMinimum, minimum), atMinimum);
  }
  assert.equal(gearSampleMinimum("completed", 100), 100);
  assert.equal(gearSampleMinimum("support", 100), 100);
  assert.equal(visibleGearSample("completed", 1), true);
  assert.equal(visibleGearSample("support", 1), true);
});

test("third item matches both locked copies in any order within the selected sample", () => {
  const rows = [{ items: ["a", "b", "a"], games: 113, mean: 4.39 }, { items: ["b", "a", "c"], games: 320, mean: 4.16 }];
  assert.deepEqual(thirdItems(rows, "a", "a"), [{ id: "b", games: 113, mean: 4.39 }]);
  assert.deepEqual(thirdItems(rows, "b", "a").map(row => row.id), ["c", "a"]);
  assert.deepEqual(thirdItems(rows, "c", "c"), []);
});

test("holding an item keeps conditional builds in their real hero, star and trait cohorts", () => {
  const rageblade = "TFT_Item_GuinsoosRageblade";
  const cohorts = conditionalGearCohorts("s19-pbe-19.1.0.5973071", [rageblade]);
  const kayle = cohorts.find(cohort => cohort.unitId === "kayle");
  assert.ok(kayle);
  assert.deepEqual([kayle.stars, kayle.level, kayle.traitId, kayle.tier], [2, 8, "pentakill", 7]);
  const mostUsed = kayle.builds.filter(build => build.items.includes(rageblade))
    .sort((a, b) => b.games - a.games)[0];
  const remaining = [...mostUsed.items];
  remaining.splice(remaining.indexOf(rageblade), 1);
  assert.deepEqual(conditionalGearRows(kayle, [rageblade])[0], {
    items: remaining, games: mostUsed.games, mean: mostUsed.mean,
  });
  assert.deepEqual(cohorts.filter(cohort => cohort.unitId === "jinx").map(cohort => cohort.level), [8, 9]);
  assert.deepEqual(conditionalGearCohorts("s19-live-19.1.0.5973071", [rageblade]), []);
  assert.deepEqual(conditionalGearCohorts("s19-pbe-19.10.0.5973071", [rageblade]), []);
  assert.deepEqual(conditionalGearCohorts("s19-pbe-19.1.0.5973071", [rageblade, "unknown"]), []);
});

test("conditional builds consume one held copy, retain small-sample means, and skip other builds", () => {
  const cohort = { builds: [
    { items: ["a", "b", "a"], games: 99, mean: 4.39 },
    { items: ["b", "a", "c"], games: 320, mean: 4.16 },
    { items: ["c", "b", "c"], games: 900, mean: 4.17 },
    { items: ["a", "b"], games: 1000, mean: 4.18 },
  ] };
  assert.deepEqual(conditionalGearRows(cohort, ["a"]), [
    { items: ["b", "c"], games: 320, mean: 4.16 },
    { items: ["b", "a"], games: 99, mean: 4.39 },
  ]);
  const thirdPieces = [
    { items: ["c"], games: 320, mean: 4.16 },
    { items: ["a"], games: 99, mean: 4.39 },
  ];
  assert.deepEqual(conditionalGearRows(cohort, ["a", "b"]), thirdPieces);
  assert.deepEqual(conditionalGearRows(cohort, ["b", "a"]), thirdPieces);
});

test("each listed recipe combines in one slot in either order, including two identical components", () => {
  assert.deepEqual(pick([], sword), { items: [sword] });
  assert.deepEqual(pick([sword], bow).items, [slayer]);
  for (const item of items.filter(item => item.components?.length === 2)) {
    const [a, b] = item.components;
    assert.deepEqual(pick([a], b), { items: [item.id], result: item }, item.name);
    assert.deepEqual(pick([b], a).items, [item.id], item.name);
  }
});

test("a full loadout accepts a matching component in place and preserves the other slots", () => {
  const worn = [slayer, sword, blade];
  assert.deepEqual(pick(worn, bow).items, [slayer, slayer, blade]);
  assert.deepEqual(worn, [slayer, sword, blade]);
  assert.equal(pick(worn, spatula), null);
  assert.equal(pick(worn, slayer), null);
  assert.equal(pick([slayer, slayer, blade], bow), null);
  assert.deepEqual(pick([sword], spatula).items, [sword, spatula]);
  assert.deepEqual(pick([sword], slayer).items, [sword, slayer]);
});

test("an existing draft offers distinct recipes without consuming items until one is chosen", () => {
  const worn = [sword, slayer, bow];
  assert.deepEqual(wornCombinations(worn, recipes).map(option => option.items), [[slayer, slayer]]);
  assert.deepEqual(worn, [sword, slayer, bow]);
  assert.deepEqual(wornCombinations([bow, sword, sword], recipes).map(option => option.items), [
    [slayer, sword], [bow, blade],
  ]);
  assert.deepEqual(wornCombinations([slayer, sword, spatula], recipes), []);
});

test("an ambiguous pair never consumes a component or fills a fourth slot", () => {
  const alternate = { ...catalog.get(slayer), id: "season-special" };
  const ambiguous = indexRecipes([...items, alternate]);
  assert.deepEqual(equipItem([sword], catalog.get(bow), ambiguous), { items: [sword, bow] });
  assert.equal(equipItem([sword, blade, blade], catalog.get(bow), ambiguous), null);
  assert.deepEqual(wornCombinations([sword, bow], ambiguous), []);
});

test("S19 Red Buff and Sunfire use different source records and preserve the saved recipe identities", () => {
  const { items: reference } = JSON.parse(readFileSync(new URL("../data/item-reference.json", import.meta.url), "utf8"));
  const { items: wearers } = JSON.parse(readFileSync(new URL("../data/item-wearers.json", import.meta.url), "utf8"));
  const red = "TFT_Item_RapidFireCannon", sunfire = "TFT_Item_RedBuff";
  assert.deepEqual(pick([bow], bow).items, [red]);
  assert.deepEqual(pick(["TFT_Item_ChainVest"], "TFT_Item_GiantsBelt").items, [sunfire]);
  assert.equal(reference[red].name, "红霸符");
  assert.equal(reference[sunfire].name, "日炎斗篷");
  assert.ok(wearers[red].url.includes("/DA_RedBuff?"));
  assert.ok(wearers[sunfire].url.includes("/DA_SunfireCape?"));
});

test("links from equipment return to the originating board and preserve its search context", () => {
  const sectionId = "doxcnGuide-1";
  const teamId = "00000000-0000-4000-8000-000000000068";
  const from = "/guides/" + sectionId + "?" + new URLSearchParams({ team: teamId, from: "/?q=七摇滚#guide-card-doxcnGuide-1" });
  const link = new URL(itemLink("TFT_Item_GuinsoosRageblade", "vayne", from), "https://tft.local");
  assert.deepEqual(itemGuideOrigin(link.searchParams.get("from")), { sectionId, teamId, href: from });
  assert.equal(itemGuideOrigin("//another.example/guides/guide?team=x"), undefined);
  assert.equal(itemGuideOrigin("/guides/guide?team=../x"), undefined);
  assert.equal(itemGuideOrigin("/guides/guide"), undefined);
  const emblem = new URL(itemLink("emblem-rock", "vayne", from + "&stage=lv6"), "https://tft.local");
  assert.equal(emblem.pathname, "/emblems");
  assert.deepEqual(Object.fromEntries(emblem.searchParams), { trait: "rock", unit: "vayne", from: from + "&stage=lv6" });
  assert.equal(itemGuideOrigin(emblem.searchParams.get("from")).href, from + "&stage=lv6");
  assert.equal(itemLink("emblem-rock", "vayne"), "/emblems?trait=rock&unit=vayne");
});
