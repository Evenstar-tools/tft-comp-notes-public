import test from "node:test";
import assert from "node:assert/strict";
import { buildCompOverview, overviewGroups } from "../domain/comp-overview.ts";
import { moveOverviewComp, overviewPlacement, placeOverviewComps, placedTierByBoard, resetOverviewPlacement,
  tierPlacementGroups, tierPlacementLabels, tierPlacementText,
  unrankedTierGroup } from "../domain/tier-placements.ts";

const comp = (id, tier, mean = 4, extra = {}) => ({
  id, teamId: "board-" + id, name: id, tier, guide: "/guides/" + id, playstyle: "84",
  mean, winRate: 0.1, topFourRate: 0.5, games: 100, appearances: 0.1, ...extra,
});
const ranked = [
  comp("a", "t0", 3.9), comp("b", "t0", 4.0), comp("c", "t1", 4.2), comp("d", "t1", 4.25), comp("e", "t2", 4.4),
  comp("f", "trap", 4.7), comp("h", "hero-augment", 4.1),
];
const unranked = [comp("u1", "unranked", 4.3), comp("u2", "unranked", 0, { noSample: true, games: 0 }),
  comp("u3", "unranked", 0, { noSample: true, games: 0 })];
const layout = ({ comps, unranked }) => Object.fromEntries(tierPlacementGroups.map(group =>
  [group, [...comps, ...unranked].filter(entry => entry.tier === group).map(entry => entry.id)]));

test("placement groups and labels follow the tier wall groups plus the owner's unranked column", () => {
  assert.deepEqual(tierPlacementGroups, [...overviewGroups.map(group => group.id), unrankedTierGroup.id]);
  for (const group of overviewGroups) assert.equal(tierPlacementLabels[group.id], group.label);
  assert.equal(tierPlacementText({ tier: "t1", position: 2 }), "T1 第 2 位");
  assert.equal(tierPlacementText({ tier: "unranked" }), "移出梯队");
  assert.equal(tierPlacementText(undefined), "恢复自动分档");
});

test("placements move only the comps the owner touched and ignore stale boards", () => {
  assert.deepEqual(layout(placeOverviewComps(ranked, unranked)), {
    t0: ["a", "b"], t1: ["c", "d"], t2: ["e"], trap: ["f"], "hero-augment": ["h"], unranked: ["u1", "u2", "u3"],
  });
  const placed = placeOverviewComps(ranked, unranked, {
    "board-u2": { tier: "t0", position: 1 }, "board-d": { tier: "unranked" }, "board-gone": { tier: "t0", position: 1 },
    "board-c": { tier: "t2", position: 9 },
  });
  assert.deepEqual(layout(placed), {
    t0: ["u2", "a", "b"], t1: [], t2: ["e", "c"], trap: ["f"], "hero-augment": ["h"], unranked: ["d", "u1", "u3"],
  });
  assert.equal(placed.comps[0].tier, "t0");
  assert.equal(ranked.find(entry => entry.id === "d").tier, "t1", "inputs stay unchanged");
});

test("the unranked column keeps a fixed order: sampled comps by mean, then comps without samples", () => {
  const placed = placeOverviewComps(ranked, unranked, { "board-a": { tier: "unranked" }, "board-f": { tier: "unranked" } });
  assert.deepEqual(placed.unranked.map(entry => entry.id), ["a", "u1", "f", "u2", "u3"]);
});

test("moving replays exactly, renumbers touched tiers and drops overrides that match the automatic slot", () => {
  let placements = {};
  const move = (id, group, index) => { placements = moveOverviewComp(ranked, unranked, placements, "board-" + id, group, index); };
  move("u2", "t1", 1);
  assert.deepEqual(layout(placeOverviewComps(ranked, unranked, placements)).t1, ["c", "u2", "d"]);
  assert.deepEqual(placements, { "board-u2": { tier: "t1", position: 2 } });
  move("e", "t1", 0);
  assert.deepEqual(layout(placeOverviewComps(ranked, unranked, placements)).t1, ["e", "c", "u2", "d"]);
  assert.deepEqual(placements, { "board-u2": { tier: "t1", position: 3 }, "board-e": { tier: "t1", position: 1 } });
  move("d", "t0", 99);
  assert.deepEqual(layout(placeOverviewComps(ranked, unranked, placements)).t0, ["a", "b", "d"]);
  move("d", "t1", 3);
  assert.deepEqual(placements, { "board-u2": { tier: "t1", position: 3 }, "board-e": { tier: "t1", position: 1 } },
    "dropping a comp back into its automatic slot removes its override");
  move("u2", "unranked", 0);
  assert.deepEqual(placements, { "board-e": { tier: "t1", position: 1 } });
  move("c", "unranked", 0);
  assert.deepEqual(placements["board-c"], { tier: "unranked" });
  assert.deepEqual(layout(placeOverviewComps(ranked, unranked, placements)), {
    t0: ["a", "b"], t1: ["e", "d"], t2: [], trap: ["f"], "hero-augment": ["h"], unranked: ["c", "u1", "u2", "u3"],
  });
  assert.deepEqual(moveOverviewComp(ranked, unranked, placements, "board-missing", "t0", 0), placements);
});

test("random drags always land exactly where they were dropped", () => {
  let seed = 7;
  const random = limit => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % limit; };
  let placements = {};
  for (let step = 0; step < 300; step++) {
    const before = placeOverviewComps(ranked, unranked, placements);
    const shown = [...before.comps, ...before.unranked];
    const moving = shown[random(shown.length)];
    const group = tierPlacementGroups[random(tierPlacementGroups.length)];
    const others = shown.filter(entry => entry.tier === group && entry.id !== moving.id).map(entry => entry.id);
    const index = random(others.length + 2);
    placements = moveOverviewComp(ranked, unranked, placements, moving.teamId, group, index);
    const after = layout(placeOverviewComps(ranked, unranked, placements));
    if (group === "unranked") assert.ok(after.unranked.includes(moving.id));
    else {
      others.splice(Math.min(index, others.length), 0, moving.id);
      assert.deepEqual(after[group], others, "step " + step);
    }
    for (const id of tierPlacementGroups) if (id !== group && id !== moving.tier && id !== "unranked")
      assert.deepEqual(after[id], layout(before)[id], "untouched tier " + id + " at step " + step);
  }
});

test("published placements retag every board of a moved comp and untag comps taken off the wall", () => {
  const placements = { "board-u1": { tier: "t1", position: 1 }, "board-a": { tier: "unranked" } };
  const placed = placeOverviewComps(ranked, unranked, placements);
  const tiers = placedTierByBoard({ "board-a": "t0", "board-a2": "t0", "board-c": "t1" }, placed,
    { a: ["board-a", "board-a2"], u1: ["board-u1", "board-u1b"] }, placements);
  assert.deepEqual(tiers, { "board-c": "t1", "board-u1": "t1", "board-u1b": "t1" });
  const untouched = { "board-a": "t0" };
  assert.equal(placedTierByBoard(untouched, placeOverviewComps(ranked, unranked), {}, {}), untouched);
});

test("the overview lists guides that reached no tier, without samples last", () => {
  const season = { id: "s19-live-19.1.0.6072346", units: [{ id: "first", name: "主输出", image: "/first.jpg" }] };
  const patch = { seasonId: "s19-live", build: "6072346", label: "19.1b", effectiveAt: "2026-12-03T00:00:00Z" };
  const board = id => ({ id, name: id, notes: "", pieces: [{ unitId: "first", x: 0, y: 0 }] });
  const guides = ["ranked", "silent"].map(id => ({ id, title: id === "silent" ? "无样本阵容" : "上榜阵容", blocks: [],
    team: board("board-" + id), teams: [board("board-" + id), board("variant-" + id)] }));
  const row = { sectionId: "ranked", teamId: "board-ranked", clusterId: "family", name: "上榜阵容", carryIds: ["first"],
    heroAugment: false, games: 5000, mean: 4.1, winRate: 0.15, topFourRate: 0.55 };
  const build = rows => buildCompOverview({ seasonId: season.id, build: patch.build, queue: "RANKED", patch: "19.1b", days: 3,
    updatedAt: "2026-12-04T00:00:00Z", totalFinishes: 800_000, rows: [row, ...rows] }, patch, season, guides, undefined, () => false);
  const model = build([]);
  assert.deepEqual(model.comps.map(entry => entry.teamId), ["board-ranked"]);
  assert.deepEqual(model.unranked.map(({ id, teamId, name, tier, noSample, games }) => ({ id, teamId, name, tier, noSample, games })),
    [{ id: "guide:silent", teamId: "board-silent", name: "无样本阵容", tier: "unranked", noSample: true, games: 0 }]);
  assert.deepEqual(model.boardsById["guide:silent"], ["board-silent", "variant-silent"]);
  assert.match(model.unranked[0].guide, /^\/guides\/silent\b/);
  // A low-appearance sample from either board keeps the card's condition editor on the guide's primary board.
  const low = teamId => ({ ...row, sectionId: "silent", teamId, clusterId: "low-" + teamId, games: 200, mean: 4.3 });
  for (const sampled of [build([low("variant-silent")]), build([low("board-silent"), low("variant-silent")])]) {
    assert.deepEqual(sampled.unranked.map(({ teamId, noSample, mean }) => ({ teamId, noSample, mean })),
      [{ teamId: "board-silent", noSample: undefined, mean: 4.3 }]);
    assert.deepEqual(new Set(sampled.boardsById[sampled.unranked[0].id]), new Set(["board-silent", "variant-silent"]));
  }

  guides[1].teams.push(board("landing-silent"), board("second-silent"));
  const sameFamily = { ...low("variant-silent"), landingTeamId: "landing-silent" };
  const below = build([sameFamily]);
  const above = build([{ ...sameFamily, games: 2_000 }]);
  const promoted = above.comps.find(comp => comp.id === sameFamily.clusterId);
  assert.equal(promoted.teamId, "landing-silent");
  assert.match(promoted.guide, /team=landing-silent/);
  const pin = { tier: "t0", position: 1 };
  const placed = moveOverviewComp(below.comps, below.unranked, undefined, "board-silent", "t0", 0);
  assert.deepEqual(placed, { "variant-silent": pin }, "new moves save the binding, not the current card board");
  const fromNoSample = moveOverviewComp(model.comps, model.unranked, undefined, "board-silent", "t0", 0);
  assert.deepEqual(fromNoSample, { "board-silent": pin });
  for (const saved of [placed, fromNoSample, { "landing-silent": pin }]) {
    for (const snapshot of [above, below]) {
      const replayed = placeOverviewComps(snapshot.comps, snapshot.unranked, saved);
      assert.equal(replayed.comps[0].id, sameFamily.clusterId, "same system keeps its manual rank on both sides of the threshold");
      assert.equal(replayed.comps[0].tier, "t0");
      assert.equal(placedTierByBoard(snapshot.tierByBoard, replayed, snapshot.boardsById, saved)["landing-silent"], "t0");
    }
  }
  assert.deepEqual(resetOverviewPlacement(promoted, { ...fromNoSample, ...placed, "landing-silent": pin, unrelated: pin }),
    { unrelated: pin }, "reset removes all placement keys uniquely associated with this card");

  const both = build([{ ...sameFamily, games: 2_000 }, { ...low("second-silent"), games: 2_200 }]);
  const first = both.comps.find(comp => comp.id === sameFamily.clusterId);
  const second = both.comps.find(comp => comp.teamId === "second-silent");
  const secondPin = { tier: "t1", position: 1 };
  const shared = { "board-silent": pin, "landing-silent": pin, "second-silent": secondPin };
  assert.equal(overviewPlacement(first, fromNoSample), undefined, "an ambiguous primary key does not transfer to the first system");
  assert.equal(overviewPlacement(second, fromNoSample), undefined, "or to the second system");
  const independent = placeOverviewComps(both.comps, both.unranked, shared).comps;
  assert.equal(independent.find(comp => comp.id === first.id).tier, "t0");
  assert.equal(independent.find(comp => comp.id === second.id).tier, "t1");
  assert.deepEqual(resetOverviewPlacement(first, shared), { "board-silent": pin, "second-silent": secondPin });
});
