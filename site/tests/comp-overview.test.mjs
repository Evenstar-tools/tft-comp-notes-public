import test from "node:test";
import assert from "node:assert/strict";
import { buildCompOverview, overviewAppearanceAxis, overviewGroups, overviewGuideHref, overviewMeanLabel, overviewMedian, overviewTier, placeOverviewBubbles, placeOverviewLabels } from "../domain/comp-overview.ts";
import { validHomeReturn } from "../lib/home-position.ts";

const patch = { seasonId: "s19-live", build: "6072346", label: "19.1b", effectiveAt: "2026-12-03T00:00:00Z" };
const units = [
  { id: "first", name: "主输出", image: "/assets/datatft/first-portrait.jpg" },
  { id: "second", name: "副输出", image: "/assets/datatft/second-portrait.jpg" },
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

test("tiers use the raw mean and apply the T0 win and trap boundaries", () => {
  assert.equal(overviewTier(4.10, 0.13), "t0");
  assert.equal(overviewTier(4.10, 0.1299), "t1");
  assert.equal(overviewTier(4.1001, 0.13), "t1");
  assert.equal(overviewTier(4.28, 0.2), "t1");
  assert.equal(overviewTier(4.2801, 0.2), "t2");
  assert.equal(overviewTier(4.5999, 0.2), "t2");
  assert.equal(overviewTier(4.60, 0.2), "trap");
  assert.equal(overviewMeanLabel({ mean: 4.1001, tier: "t1" }), "4.1001");
  assert.equal(overviewMeanLabel({ mean: 4.2801, tier: "t2" }), "4.2801");
  assert.equal(overviewMeanLabel({ mean: 4.5999, tier: "t2" }), "4.5999");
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
  assert.equal(build(source).comps[0].tier, "t0");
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
  assert.deepEqual(comp.primary, { name: units[0].name, src: "/assets/unit-first.jpg", fallback: units[0].image });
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

test("tier cards retain the route playstyle at its higher-level landing board", () => {
  const guide = { ...section, teams: [{ ...section.teams[0], name: "九级上限" }] };
  const playstyle = style => build(batch, [{ ...guide, blocks: [{ id: "style", type: "text", text: "打法：" + style }] }]).comps[0].playstyle;
  assert.equal(playstyle("84"), "84");
  assert.equal(playstyle("95"), "95");
  assert.equal(playstyle("2费慢搜"), "低费慢搜");
});

test("approved current cores can reach T2 or trap, and fill only routes without a native row", () => {
  const core = (teamId, extra = {}) => ({
    systemSample: true, conditions: { kind: "core", teamId }, games: 100,
    mean: 4.4, winRate: 0.16, topFourRate: 0.6, window: "近三天", ...extra,
  });
  const coreGuide = { ...section, id: "core-guide", team: { ...team, id: "core-board" },
    teams: ["stage", "t2-core", "trap-core", "invalid-mean", "too-small", "ordinary", "history", "fixed"].map(id => ({ ...team, id })) };
  const cores = guide => guide === section ? new Map([["landing", core("landing")]]) : new Map([
    ["core-board", core("core-board")], ["stage", core("core-board")],
    ["t2-core", core("t2-core", { mean: 4.5999 })],
    ["trap-core", core("trap-core", { mean: 4.60 })],
    ["invalid-mean", core("invalid-mean", { mean: 9 })],
    ["too-small", core("too-small", { games: 99 })],
    ["ordinary", core("ordinary", { systemSample: undefined })],
    ["history", core("history", { sourcePeriod: { patch: "old" } })],
    ["fixed", core("fixed", { conditions: { kind: "core", teamId: "fixed", population: 8 } })],
  ]);
  const { comps } = build(batch, [section, coreGuide], cores);
  const coreIds = ["core:core-board", "core:t2-core", "core:trap-core"];
  assert.deepEqual(comps.map(comp => comp.id), ["valid", ...coreIds]);
  assert.deepEqual(comps.map(comp => comp.tier), ["hero-augment", "t2", "t2", "trap"]);
  assert.equal(comps[1].guide, "/guides/core-guide?team=core-board");
  assert.equal(comps[1].teamId, "core-board");
  assert.equal(comps[1].coreWindow, "近三天");
  assert.equal(comps[1].appearances, null);
  assert.equal(comps[1].tier, "t2");
  assert.deepEqual(build({ ...batch, build: "old" }, [coreGuide], cores).comps.map(comp => comp.id), coreIds);
  assert.deepEqual(build({ ...batch, isolatedBindings: [{ clusterId: row.clusterId }] }).comps, []);
});

test("median is independent of input order and bubble displacement keeps metric anchors", () => {
  const values = [0.4, 0.1, 0.7, 0.2];
  assert.equal(overviewMedian(values).toFixed(2), "0.30");
  assert.deepEqual(values, [0.4, 0.1, 0.7, 0.2]);
  const bubbles = ["a", "b", "c"].map(id => ({ id, x: 70, y: 50, radius: 15 }));
  const placed = placeOverviewBubbles(bubbles, 142, 122, 52);
  for (const [index, point] of placed.entries()) {
    assert.equal(point.anchorX, 70);
    assert.equal(point.anchorY, 50);
    assert.ok(Math.hypot(point.x - 70, point.y - 50) <= 52.01);
    for (const prior of placed.slice(0, index)) assert.ok(Math.hypot(point.x - prior.x, point.y - prior.y) >= 33);
  }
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
