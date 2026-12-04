import test from "node:test";
import assert from "node:assert/strict";
import { buildCompOverview, overviewAppearanceAxis, overviewGuideHref, overviewMedian, overviewTier, placeOverviewBubbles, placeOverviewLabels } from "../domain/comp-overview.ts";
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
const build = (source = batch, guides = [section]) => buildCompOverview(source, patch, season, guides, {
  entries: [{ sectionId: section.id, teamId: "landing", tier: "A+" }],
}, path => path === "/assets/unit-first.jpg");

test("tiers use the raw mean and apply the T0 win and trap boundaries", () => {
  assert.equal(overviewTier(4.10, 0.15), "t0");
  assert.equal(overviewTier(4.10, 0.1499), "t1");
  assert.equal(overviewTier(4.28, 0.2), "t1");
  assert.equal(overviewTier(4.2801, 0.2), "t2");
  assert.equal(overviewTier(4.5999, 0.2), "t2");
  assert.equal(overviewTier(4.60, 0.2), "trap");
});

test("uses comparable current samples, exact board links, and existing portrait paths", () => {
  const { comps, updatedAt } = build();
  assert.equal(updatedAt, batch.updatedAt);
  assert.equal(comps.length, 1);
  const [comp] = comps;
  assert.equal(comp.appearances, 0.2);
  assert.equal(comp.rating, "A+");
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
