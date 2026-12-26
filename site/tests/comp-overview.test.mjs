import test from "node:test";
import assert from "node:assert/strict";
import { buildCompOverview, groupOverviewPoints, overviewAppearanceAxis, overviewCostGroups, overviewGroups, overviewGuideHref, overviewMeanLabel, overviewMedian, overviewRepresentatives, placeOverviewLabels } from "../domain/comp-overview.ts";
import { guideFamilyRows } from "../domain/guide-family-stats.ts";
import { validHomeReturn } from "../lib/home-position.ts";
import { homeCohortLabel, rankedTiers } from "../domain/rank-scope.mjs";

const patch = { seasonId: "s19-live", build: "6072346", label: "19.1b", effectiveAt: "2026-12-03T00:00:00Z" };
test("the homepage cohort label is rank-only when filtered and window-only for all ranks", () => {
  assert.equal(homeCohortLabel({ tierFilter: rankedTiers.slice(4).reverse(), patchWindowDays: 30 }), "白金以上");
  assert.equal(homeCohortLabel({ tierFilter: rankedTiers.slice(5), patchWindowDays: 30 }), "翡翠以上");
  assert.equal(homeCohortLabel({ tierFilter: rankedTiers, patchWindowDays: 30 }), "当前补丁");
  assert.equal(homeCohortLabel({}), "近 3 天");
});
const units = [
  { id: "first", name: "主输出", cost: 4, image: "/assets/datatft/first-portrait.jpg" },
  { id: "second", name: "副输出", cost: 5, image: "/assets/datatft/second-portrait.jpg" },
];
const season = { id: "s19-live-19.1.0.6072346", units };
const team = { id: "main-board", name: "阵容", notes: "", pieces: [] };
const section = { id: "guide", title: "阵容", blocks: [], team, teams: [{ ...team, id: "landing" }] };
const row = {
  sectionId: section.id, teamId: team.id, landingTeamId: "landing",
  clusterId: "valid", name: "阵容", carryIds: ["first", "first", "second"], heroAugment: true,
  games: 200, mean: 3.95, winRate: 0.19, topFourRate: 0.52,
};
const batch = {
  seasonId: season.id, build: patch.build, queue: "RANKED", patch: "19.1b",
  days: 3, updatedAt: "2026-12-04T00:00:00Z", totalFinishes: 8000,
  rows: [row, { ...row, clusterId: "tiny", games: 99 }, { ...row, clusterId: "bad", winRate: 2 },
    { ...row, clusterId: "unpublished", sectionId: "draft" }, { ...row, clusterId: "missing", teamId: "deleted" }],
};
const build = (source = batch, guides = [section], cores) => buildCompOverview(source, patch, season, guides, {
  entries: [{ sectionId: section.id, teamId: "landing", tier: "A+" }],
}, path => path === "/assets/unit-first.jpg", cores);

function buildRanked(samples) {
  const guides = samples.map((_, i) => ({ id: `guide-${i}`, title: "阵容", blocks: [], team: { ...team, id: `board-${i}` } }));
  const rows = samples.map((sample, i) => ({ ...row, ...sample, heroAugment: sample.heroAugment ?? false,
    sectionId: guides[i].id, teamId: guides[i].team.id, clusterId: `family-${i}`, landingTeamId: undefined }));
  return build({ ...batch, rows }, guides);
}

test("tiers and mean labels use the same rounded thresholds", () => {
  const values = [
    [4.1007, 0.13, "4.10", "t0"],
    [4.10, 0.1299, "4.10", "t1"],
    [4.105, 0.2, "4.11", "t1"],
    [4.2849, 0.2, "4.28", "t1"],
    [4.285, 0.2, "4.29", "t2"],
    [4.5949, 0.2, "4.59", "t2"],
    [4.595, 0.2, "4.60", "trap"],
  ];
  const { comps, tierByBoard, tierLines } = buildRanked(values.map(([mean, winRate]) => ({ mean, winRate })));
  assert.deepEqual(tierLines, { t0: 4.10, t1: 4.28, trap: 4.60, winRate: 0.13, fallback: true });
  for (const [index, [, , label, tier]] of values.entries()) {
    const id = `board-${index}`;
    const comp = comps.find(comp => comp.teamId === id);
    assert.equal(overviewMeanLabel(comp), label);
    assert.equal(comp.tier, tier);
    assert.equal(tierByBoard[id], tier);
  }
});

test("the regular cohort sets unweighted quantiles from rounded means and the median win rate", () => {
  const samples = [4.254, 4.304, 4.374, 4.443, 4.504, 4.597, 4.699, 4.818, 4.934];
  const model = buildRanked([
    ...samples.map((mean, i) => ({ mean, games: i === 8 ? 7900 : 100, winRate: (i === 1 ? 20 : 10 + i) / 100 })),
    { mean: 2.23, winRate: 0.50, heroAugment: true }, { mean: 2.0, games: 99 },
  ]);
  assert.deepEqual(model.tierLines, { t0: 4.31, t1: 4.40, trap: 4.50, winRate: 0.15, fallback: false });
  assert.deepEqual(model.comps.filter(comp => comp.tier === "t0").map(comp => comp.teamId), ["board-1"]);
  assert.deepEqual(samples.map((_, i) => model.tierByBoard[`board-${i}`]),
    ["t1", "t0", "t1", "t2", "trap", "trap", "trap", "trap", "trap"]);
});

test("low appearances are excluded before ranking native, approved core and hero augment samples", () => {
  const totalFinishes = 800_000;
  const native = (id, games, mean, winRate, heroAugment = false) => ({
    ...row, sectionId: id, teamId: id, clusterId: id, landingTeamId: undefined, games, mean, winRate, heroAugment,
  });
  const regular = Array.from({ length: 7 }, (_, i) => native(`regular-${i}`, 1000 + i, 4.2 + i * 0.12, (10 + i) / 100));
  const core = (teamId, games, mean, totalFinishes) => ({
    systemSample: true, conditions: { kind: "core", teamId }, games, mean, totalFinishes, winRate: 0.20, topFourRate: 0.52,
  });
  const unknown = core("unknown-core", 1000, 4.10, undefined);
  const lowCore = core("low-core", 990, 3.20, totalFinishes);
  const feature = { name: "特色", mean: 3.1, games: 1000, winRate: 0.21 };
  const overview = (rows, cores) => {
    const coresByBoard = new Map(cores.map(sample => [sample.conditions.teamId, sample]));
    const guides = [...rows.map(sample => sample.teamId), ...coresByBoard.keys()]
      .map(id => ({ id, title: id, blocks: [], team: { ...team, id } }));
    return buildCompOverview({ ...batch, rows, totalFinishes }, patch, season, guides, undefined, () => false,
      () => coresByBoard, () => [feature]);
  };
  const baseline = overview(regular, [unknown]);
  const model = overview([...regular, native("low-native", 990, 3.0, 0.35), native("low-hero", 990, 2.9, 0.36, true)],
    [unknown, lowCore]);
  assert.equal(model.comps.find(comp => comp.id === "regular-0")?.appearances, 0.01);
  assert.equal(model.comps.find(comp => comp.id === "core:unknown-core")?.appearances, null);
  assert.equal(model.tierLines.fallback, false);
  // Low-appearance guides stay off the wall and wait in the owner's unranked column with their real sample.
  const { unranked, boardsById, ...ranked } = model;
  const { unranked: _unranked, boardsById: _boards, ...expected } = baseline;
  assert.deepEqual(ranked, expected);
  assert.deepEqual(unranked.map(comp => [comp.id, comp.tier, comp.mean]),
    [["low-hero", "unranked", 2.9], ["low-native", "unranked", 3.0], ["core:low-core", "unranked", 3.2]]);
  assert.deepEqual(boardsById["low-native"], ["low-native"]);

  const approved = overview(regular, [{ ...lowCore, allowLowAppearance: true }]);
  assert.equal(approved.comps.find(comp => comp.id === "core:low-core")?.appearances, 0.0099);
  assert.equal(approved.unranked.length, 0);
  const small = overview(regular, [{ ...lowCore, allowLowAppearance: true, games: 99 }]);
  assert.equal(small.comps.some(comp => comp.id === "core:low-core"), false);
});

test("T0 takes 15 percent of regular comps, rounded and limited to three through six slots", () => {
  for (const [regular, heroes, expected] of [[4, 0, 3], [33, 0, 5], [33, 26, 5], [50, 0, 6]]) {
    const { comps } = buildRanked(Array.from({ length: regular + heroes }, (_, i) => ({ heroAugment: i >= regular,
      mean: i >= regular ? 3.7 : 4.05 })));
    assert.equal(comps.filter(comp => comp.tier === "t0").length, expected);
    assert.equal(comps.filter(comp => comp.tier === "t1").length, regular - expected);
    assert.equal(comps.filter(comp => comp.tier === "hero-augment").length, heroes);
  }
});

test("T0 favors better rounded mean, then win rate and games across rounded ties", () => {
  const { comps } = buildRanked([
    { mean: 4.096, winRate: 0.18, games: 1000 },
    { mean: 4.101, winRate: 0.20, games: 100 },
    { mean: 4.104, winRate: 0.20, games: 300 },
    { mean: 4.09, winRate: 0.13, games: 100 },
    { mean: 3.90, winRate: 0.12, games: 100 },
  ]);
  assert.deepEqual(comps.filter(comp => comp.tier === "t0").map(comp => comp.teamId), ["board-3", "board-2", "board-1"]);
  assert.deepEqual(comps.filter(comp => comp.tier === "t1").map(comp => comp.teamId), ["board-4", "board-0"]);
});

test("hero augmentation is a separate group after the four tiers, including specially marked boards", () => {
  const regular = { ...row, heroAugment: false };
  const specialBoard = { ...section, teams: [{ ...section.teams[0], special: "英雄强化" }] };
  const heroGuide = { ...section, category: "英雄强化阵容" };
  const source = { ...batch, rows: [regular] };
  assert.deepEqual(overviewGroups.map(group => group.id), ["t0", "t1", "t2", "trap", "hero-augment"]);
  assert.equal(build().comps[0].tier, "hero-augment");
  assert.equal(build(source, [specialBoard]).comps[0].tier, "hero-augment");
  assert.equal(build(source, [heroGuide]).comps[0].tier, "hero-augment");
  assert.deepEqual(build(source).tierByBoard, { landing: "t0", "main-board": "t0" });
});

test("uses comparable current samples, exact board links, and existing portrait paths", () => {
  const { comps, updatedAt } = build();
  assert.equal(updatedAt, batch.updatedAt);
  assert.equal(comps.length, 1);
  const [comp] = comps;
  assert.equal(comp.appearances, 0.2);
  assert.equal(comp.rating, "A+");
  assert.equal(comp.teamId, "landing");
  assert.equal(comp.style, "英雄强化");
  assert.deepEqual(comp.primary, { name: units[0].name, src: "/assets/unit-first.jpg", cost: 4, fallback: units[0].image });
  assert.equal(comp.secondary.src, units[1].image);
  const from = "/?view=tier-wall&fromItem=%2Fitems";
  const url = new URL(overviewGuideHref(comp.guide, from), "https://tft.local");
  assert.equal(url.pathname, "/guides/guide");
  assert.equal(url.searchParams.get("team"), "landing");
  assert.equal(validHomeReturn(url.searchParams.get("from")), from);
  assert.equal(build({ ...batch, build: "old" }).comps.length, 0);
  assert.equal(build({ ...batch, totalFinishes: undefined }).comps.length, 0);
  assert.equal(build(batch, [{ ...section, team: { ...team, publishedRosterNeedsReview: true } }]).comps.length, 0);
});

test("cost groups prefer an authored main carry, with the sampled main carry breaking ties", () => {
  const landing = { ...section.teams[0], pieces: units.map(unit => ({ unitId: unit.id, items: [] })) };
  const compWithRoles = ids => build(batch, [{
    ...section, teams: [landing], reroll: { stages: [{
      teamId: landing.id, roles: [{ label: "主C", units: ids }],
    }], advice: {} },
  }]).comps[0];
  const onlySecond = compWithRoles(["second"]);
  const both = compWithRoles(["second", "first"]);
  assert.equal(onlySecond.primary.cost, 4);
  assert.equal(onlySecond.authoredCarry.cost, 5);
  assert.deepEqual(overviewCostGroups([both, onlySecond]).map(({ cost, comps }) =>
    [cost, (comps[0].authoredCarry ?? comps[0].primary).name]), [[5, "副输出"], [4, "主输出"]]);
});

test("a guide-only variant keeps its family sample in the guide and leaves public rankings", () => {
  const variant = { ...team, id: "variant", boardRole: "variant", guideOnly: true };
  const variantStat = { ...row, clusterId: "variant-family", teamId: variant.id, landingTeamId: undefined, mean: 4.54 };
  const source = { ...batch, rows: [row, variantStat] };
  const guide = { ...section, teams: [...section.teams, variant] };
  const teams = [team, ...guide.teams];

  assert.deepEqual(build(source, [guide]).comps.map(comp => comp.id), [row.clusterId]);
  assert.deepEqual(guideFamilyRows(source, season.id, guide.id, teams, { includeGuideOnly: false })
    .map(({ stat }) => stat.clusterId), [row.clusterId]);
  assert.equal(guideFamilyRows(source, season.id, guide.id, teams)
    .find(({ team }) => team.id === variant.id)?.stat, variantStat);
});

test("native condition samples use their source cluster and do not change the overview mean", () => {
  const item = { id: "artifact", name: "装备", image: "/assets/items/artifact.webp", description: "" };
  const fullSeason = { ...season, items: [item] };
  const sample = {
    sectionId: section.id, teamId: team.id, clusterId: row.clusterId,
    observedAt: batch.updatedAt, sourceUrl: "https://www.metatft.com/comps",
    baseline: { games: 190, mean: 3.9 },
    items: [{ unitId: units[0].id, itemId: item.id, games: 125, mean: 3.68 }],
  };
  const compFor = conditionStats => buildCompOverview({ ...batch, conditionStats }, patch, fullSeason,
    [{ ...section, gameData: { ...season, items: [] } }], undefined, () => false).comps[0];
  const comp = compFor([sample]);
  assert.deepEqual(comp.itemConditions, [{ item, unitName: units[0].name, games: 125, mean: 3.68 }]);
  assert.equal(comp.teamId, "landing");
  assert.equal(comp.mean, row.mean);
  assert.equal(comp.games, row.games);
  assert.equal(compFor([{ ...sample, clusterId: "tiny" }]).itemConditions, undefined);
  assert.equal(compFor([{ ...sample, observedAt: "2026-12-02T00:00:00Z" }]).itemConditions, undefined);
});

test("tier cards retain the route playstyle at its higher-level landing board", () => {
  const guide = { ...section, teams: [{ ...section.teams[0], name: "九级上限" }] };
  const playstyle = style => build(batch, [{ ...guide, blocks: [{ id: "style", type: "text", text: "打法：" + style }] }]).comps[0].playstyle;
  assert.equal(playstyle("84"), "84");
  assert.equal(playstyle("95"), "95");
  assert.equal(playstyle("2费慢搜"), "低费慢搜");
});

test("approved cores can reach T2 or trap and leave the hero augment group intact", () => {
  const core = (teamId, extra = {}) => ({
    systemSample: true, conditions: { kind: "core", teamId }, games: 100,
    mean: 4.4, winRate: 0.16, topFourRate: 0.6, window: "近三天", ...extra,
  });
  const coreGuide = { ...section, id: "core-guide", team: { ...team, id: "core-board" },
    teams: ["stage", "t2-core", "trap-core", "invalid-mean", "too-small", "ordinary", "history", "fixed", "level-query"].map(id => ({ ...team, id })) };
  const cores = guide => guide === section ? new Map([["landing", core("landing", { totalFinishes: 4000 })]]) : new Map([
    ["core-board", core("core-board")], ["stage", core("core-board")],
    ["t2-core", core("t2-core", { mean: 4.5949, totalFinishes: 2000 })],
    ["trap-core", core("trap-core", { mean: 4.60, totalFinishes: 99 })],
    ["invalid-mean", core("invalid-mean", { mean: 9 })],
    ["too-small", core("too-small", { games: 99 })],
    ["ordinary", core("ordinary", { systemSample: undefined })],
    ["history", core("history", { sourcePeriod: { patch: "old" } })],
    ["fixed", core("fixed", { conditions: { kind: "core", teamId: "fixed", population: 8 } })],
    ["level-query", core("level-query", { url: "https://www.metatft.com/explorer?tab=units&level=8" })],
  ]);
  const { comps } = build(batch, [section, coreGuide], cores);
  const coreIds = ["core:core-board", "core:t2-core", "core:trap-core"];
  assert.deepEqual(comps.map(comp => comp.id), [...coreIds, "valid"]);
  assert.deepEqual(comps.map(comp => comp.tier), ["t2", "t2", "trap", "hero-augment"]);
  assert.equal(comps[0].guide, "/guides/core-guide?team=core-board");
  assert.equal(comps[0].teamId, "core-board");
  assert.equal(comps[0].coreWindow, "近三天");
  assert.deepEqual(comps.map(comp => comp.appearances), [null, 0.4, null, 0.2]);
  const withoutNative = build({ ...batch, build: "old", totalFinishes: undefined }, [coreGuide], cores).comps;
  assert.deepEqual(withoutNative.map(comp => comp.id), coreIds);
  assert.deepEqual(withoutNative.map(comp => comp.appearances), [null, 0.4, null]);
  assert.deepEqual(build({ ...batch, isolatedBindings: [{ clusterId: row.clusterId }] }).comps, []);
});

test("an approved core replaces its native family once whether or not it specifies stars", () => {
  const native = { ...row, heroAugment: false };
  const source = { ...batch, rows: [native] };
  const conditions = { kind: "core", teamId: "landing" };
  const core = { systemSample: true, conditions, games: 51000, mean: 3.25, winRate: 0.20, topFourRate: 0.75, totalFinishes: 3000000 };
  const overview = (sample) => build(source, [section], () => new Map([[team.id, sample], ["landing", sample]]));
  for (const units of [undefined, [{ unitId: "first", stars: 3 }], [{ unitId: "first", stars: [2, 3] }]]) {
    const { comps, tierByBoard } = overview({ ...core, conditions: { ...conditions, units } });
    assert.deepEqual(comps.map(({ id, mean, games }) => ({ id, mean, games })),
      [{ id: native.clusterId, mean: 3.25, games: 51000 }]);
    assert.deepEqual(tierByBoard, { [team.id]: "t0", landing: "t0" });
  }
  for (const alternative of [
    { systemSample: undefined }, { detailOnly: true }, { windowHours: 2 }, { games: 99 },
  ]) {
    assert.deepEqual(overview({ ...core, ...alternative }).comps.map(({ id, mean, games }) => ({ id, mean, games })),
      [{ id: native.clusterId, mean: native.mean, games: native.games }]);
  }
});

test("an approved hero core replaces its native rating and stays in the hero group", () => {
  const core = {
    systemSample: true, conditions: { kind: "core", teamId: team.id },
    games: 7000, mean: 4.42, winRate: 0.05, topFourRate: 0.52,
  };
  const { comps } = build({ ...batch, rows: [row] }, [section], () => new Map([[team.id, core]]));
  assert.deepEqual(comps.map(({ id, tier, mean, games }) => ({ id, tier, mean, games })),
    [{ id: row.clusterId, tier: "hero-augment", mean: core.mean, games: core.games }]);
});

test("median is independent of input order", () => {
  const values = [0.4, 0.1, 0.7, 0.2];
  assert.equal(overviewMedian(values).toFixed(2), "0.30");
  assert.deepEqual(values, [0.4, 0.1, 0.7, 0.2]);
});

test("groups overlapping square marks around actual metric anchors", () => {
  const anchor = Object.freeze({ id: "anchor", x: 50, y: 40, radius: 10 });
  const same = Object.freeze({ ...anchor, id: "same" });
  const corner = Object.freeze({ id: "corner", x: 71, y: 61, radius: 8 });
  const second = Object.freeze({ id: "second", x: 90, y: 61, radius: 10 });
  const both = Object.freeze({ id: "both", x: 73, y: 41, radius: 10 });
  const separate = Object.freeze({ id: "separate", x: 50, y: 64, radius: 10 });

  const groups = groupOverviewPoints(Object.freeze([anchor, same, corner, second, both, separate]));

  assert.deepEqual(groups, [
    { anchor, members: [same, corner, both] },
    { anchor: second, members: [] },
    { anchor: separate, members: [] },
  ]);
  assert.equal(groups[0].anchor, anchor);
  assert.equal(groups[1].anchor, second);
  assert.equal(groups[0].members[1], corner);
});

test("selects up to three representative comps in each quadrant in sample order", () => {
  const row = (id, appearances, winRate, games) => ({ id, appearances, winRate, games });
  const comps = [
    row("right-high-z", 0.3, 0.19, 400),
    row("cold-low", 0.08, 0.09, 200),
    row("right-high-a", 0.4, 0.16, 400),
    row("low-pick-b", 0.09, 0.16, 400),
    row("at-medians", 0.2, 0.15, 450),
    row("popular-low", 0.3, 0.09, 380),
    row("low-pick-a", 0.05, 0.18, 470),
    row("popular-high", 0.6, 0.2, 550),
  ];
  const expected = ["popular-high", "low-pick-a", "at-medians", "low-pick-b", "right-high-a", "popular-low", "cold-low"];

  assert.deepEqual(overviewRepresentatives(Object.freeze(comps), 0.2, 0.15).map(comp => comp.id), expected);
  assert.deepEqual(overviewRepresentatives([...comps].reverse(), 0.2, 0.15).map(comp => comp.id), expected);
});

test("appearance ticks use round steps and cover all data, including exact multiples", () => {
  const axis = overviewAppearanceAxis(0.605);
  assert.equal(axis.max, 0.8);
  assert.deepEqual(axis.ticks.map(tick => tick.label), ["0.00", "0.20", "0.40", "0.60", "0.80"]);
  assert.equal(overviewAppearanceAxis(0.8).max, 0.8);
  assert.equal(overviewAppearanceAxis(0).max, 0.1);
});

test("chart labels prioritize T0 and stay inside the plot near edges", () => {
  const jhin = { id: "jhin", name: "四古典烬", tier: "t0", appearances: 0.61, x: 770, y: 24, radius: 20 };
  const ahri = { id: "ahri", name: "编舞师阿狸", tier: "t0", appearances: 0.10, x: 400, y: 26, radius: 20 };
  const popular = { id: "popular", name: "爵士金克丝", tier: "t1", appearances: 0.55, x: 630, y: 150, radius: 20 };
  const lessPopular = { ...popular, id: "other", appearances: 0.32, x: 100, y: 150 };
  const labels = placeOverviewLabels([lessPopular, popular, ahri, jhin], 800, 220);
  assert.deepEqual(labels.map(label => label.id), ["jhin", "ahri", "popular", "other"]);
  assert.ok(labels[0].left + labels[0].width < jhin.x - jhin.radius);
  assert.ok(labels.every(label => label.left >= 4 && label.left + label.width <= 796 &&
    label.top >= 4 && label.top + label.height <= 216));
});

test("an unranked guide without a tier sample shows its guide page's unapproved core before reading as empty", () => {
  const guides = ["fallback-core", "fallback-none"].map(id => ({ id, title: "阵容", blocks: [], team: { ...team, id: id + "-board" } }));
  const fallback = { games: 2716, mean: 4.48, winRate: 0.1, topFourRate: 0.5, scope: "全人口 · 5五杀" };
  const model = buildCompOverview({ ...batch, rows: [] }, patch, season, guides, undefined, () => false, undefined, undefined,
    section => section.id === "fallback-core" ? fallback : undefined);
  assert.deepEqual(model.unranked.map(comp => [comp.id, comp.mean, comp.games, comp.unapprovedCore, comp.noSample]), [
    ["guide:fallback-core", 4.48, 2716, "全人口 · 5五杀", undefined],
    ["guide:fallback-none", 0, 0, undefined, true],
  ]);
});

test("pick rate labels convert lobby appearances to the share of all finishes", async () => {
  const { overviewPickRateLabel } = await import("../domain/comp-overview.ts");
  assert.equal(overviewPickRateLabel(0.36), "4.5%");
  assert.equal(overviewPickRateLabel(0.364), "4.6%");
  assert.equal(overviewPickRateLabel(0.4), "5%");
});
