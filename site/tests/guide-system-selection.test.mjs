import test from "node:test";
import assert from "node:assert/strict";
import { approvedGuideSystemCore, guideSystemDisplay, guideSystems, selectGuideSystem } from "../domain/guide-variant-strip.ts";

const sectionId = "variant-selection";
const patch = { seasonId: "s19-pbe", label: "PBE 19.1c", build: "6045507", effectiveAt: "2026-11-27T22:35:38Z" };
const metaTft = "https://www.metatft.com/explorer?tab=units&set=TFTSet19&queue=PBE&patch=19.1&b_patch=c";

function route(teamId, props = {}) {
  return { sectionId, teamId, boardIds: [teamId], title: teamId, ...props };
}

function nativeStats(mean, winRate) {
  return {
    sectionId, teamId: "", clusterId: "native", name: "Native route",
    games: 500, mean, topFourRate: 0.55, winRate, sourceName: "MetaTFT", carryIds: [],
  };
}

function core(boardId, mean, units, days = 3) {
  const unitIds = units.map(unit => unit.toLowerCase());
  const query = new URL(metaTft);
  query.searchParams.set("days", String(days));
  units.forEach(unit => query.searchParams.append("unit", "DA_" + unit + "19-1"));
  return {
    population: 9, roster: unitIds, games: 1_000, mean, topFourRate: 0.6, winRate: 0.14, tone: "middle",
    build: patch.build, patch: patch.label, window: "近 " + days + " 天 · 19.1c 滚动",
    conditions: { kind: "core", teamId: boardId, coreRoster: unitIds },
    systemSample: true, url: query.toString(),
  };
}

function withQuery(sample, field, value) {
  const query = new URL(sample.url);
  query.searchParams.set(field, value);
  return { ...sample, url: query.toString() };
}

const authored = teamId => ({ sectionId, teamId });

test("the recommended default leads the list even when a secondary route has a lower mean", () => {
  const authoredRoute = route("author", { stat: nativeStats(4.55, 0.10) });
  const recommendedRoute = route("recommended", { stat: nativeStats(4.60, 0.16) });
  const ordinaryRoute = route("unknown");
  const result = selectGuideSystem([authoredRoute, recommendedRoute, ordinaryRoute], authored("author"));

  assert.equal(result.sectionId, sectionId);
  assert.equal(result.teamId, recommendedRoute.teamId);
  assert.deepEqual(result.systems.map(system => system.teamId), ["recommended", "author", "unknown"]);
});

test("without a winner the authored phase remains selected and its route leads", () => {
  const authorRoute = route("author-completion", { boardIds: ["author-opening", "author-completion"] });
  const secondaryRoute = route("secondary", { stat: nativeStats(4.55, 0.10) });
  const result = selectGuideSystem([secondaryRoute, authorRoute], authored("author-opening"));

  assert.equal(result.teamId, "author-opening");
  assert.equal(result.systems[0].teamId, authorRoute.teamId);
  assert.equal(result.systems[0].boardIds.includes(result.teamId), true);
});

test("an unqualified entry can use a sibling's strong route while a specific local entry keeps its guide", () => {
  const local = route("local", { stat: nativeStats(4.24, 0.12) });
  const sibling = route("sibling", { sectionId: "related-guide", stat: nativeStats(3.92, 0.19) });
  const candidates = [local, sibling];
  const open = selectGuideSystem(candidates, authored("local"));
  assert.equal(open.sectionId, sibling.sectionId);
  assert.equal(open.teamId, sibling.teamId);
  assert.equal(open.systems[0], sibling);
  const restricted = selectGuideSystem(candidates, authored("local"), false);
  assert.equal(restricted.sectionId, sectionId);
  assert.equal(restricted.teamId, local.teamId);
  assert.equal(restricted.systems[0], local);
});

test("approved full-population cores can choose a better route within one comparable cohort", () => {
  const authorCore = approvedGuideSystemCore(core("author", 4.10, ["Jinx", "Gwen"]), "author");
  const betterCore = approvedGuideSystemCore(core("better", 3.72, ["Braum", "Viego"]), "better");
  const nativeRoute = route("native", { stat: nativeStats(3.45, 0.20) });
  assert.ok(authorCore);
  assert.ok(betterCore);
  assert.equal(authorCore.cohort, betterCore.cohort);

  const result = selectGuideSystem([
    nativeRoute,
    route("author", { approvedCore: authorCore }),
    route("better", { approvedCore: betterCore }),
  ], authored("author"));

  assert.equal(result.teamId, "better");
  assert.equal(result.systems[0].teamId, "better");
});

test("the variant strip marks the default stage's route and keeps its evidence group first", () => {
  const native = route("native", { stat: nativeStats(3.45, 0.20) });
  const author = route("author", { approvedCore: approvedGuideSystemCore(core("author", 4.10, ["Jinx", "Gwen"]), "author") });
  const better = route("better-opening", {
    boardIds: ["better-opening", "better-completion"],
    approvedCore: approvedGuideSystemCore(core("better-completion", 3.72, ["Braum", "Viego"]), "better-completion"),
  });
  const selected = selectGuideSystem([native, author, better], authored("author"));
  assert.equal(selected.teamId, "better-opening");
  assert.deepEqual(selected.systems, [better, native, author]);

  const display = guideSystemDisplay(selected.systems, sectionId, selected.teamId);
  assert.equal(display.main, better);
  assert.deepEqual(display.ordered, [better, author, native]);
  assert.deepEqual(guideSystemDisplay(selected.systems, sectionId, native.teamId).ordered, [native, better, author]);
});

test("an authored route with native evidence compares native routes even when approved core looks stronger", () => {
  const strongerCore = approvedGuideSystemCore(core("core-only", 3.11, ["Jinx", "Gwen"]), "core-only");
  assert.ok(strongerCore);
  const result = selectGuideSystem([
    route("author", { stat: nativeStats(4.21, 0.12) }),
    route("core-only", { approvedCore: strongerCore }),
    route("native", { stat: nativeStats(3.95, 0.13) }),
  ], authored("author"));

  assert.equal(result.teamId, "native");
  assert.equal(result.systems[0].teamId, "native");
});

test("one approved core or a stronger sample from a different cohort preserves the authored route", () => {
  const authorCore = approvedGuideSystemCore(core("author", 4.10, ["Jinx", "Gwen"]), "author");
  const otherWindow = approvedGuideSystemCore(core("other-window", 3.12, ["Braum", "Viego"], 2), "other-window");
  const unapproved = approvedGuideSystemCore({ ...core("ordinary", 3.10, ["Lucian", "Shyvana"]), systemSample: undefined }, "ordinary");
  assert.ok(authorCore);
  assert.ok(otherWindow);
  assert.notEqual(authorCore.cohort, otherWindow.cohort);
  assert.equal(unapproved, undefined);

  const authorRoute = route("author", { approvedCore: authorCore });
  const ordinaryRoute = route("ordinary", { approvedCore: unapproved });
  const alternateRoute = route("other-window", { approvedCore: otherWindow });
  const nativeRoute = route("native", { stat: nativeStats(3.00, 0.21) });

  for (const alternatives of [[ordinaryRoute], [ordinaryRoute, alternateRoute], [alternateRoute, nativeRoute]]) {
    const result = selectGuideSystem([...alternatives, authorRoute], authored("author"));
    assert.equal(result.teamId, "author");
    assert.equal(result.systems[0].teamId, "author");
  }
});

test("approval excludes mismatched, historical, narrow or ambiguous core queries", () => {
  const baseline = core("author", 3.45, ["Jinx", "Gwen"]);
  assert.ok(approvedGuideSystemCore(baseline, "author"));
  assert.equal(approvedGuideSystemCore(baseline, "another-board"), undefined);
  assert.equal(approvedGuideSystemCore({ ...baseline, build: "6035832" }, "author", patch.build), undefined);
  const filtered = new URL(baseline.url);
  filtered.searchParams.delete("unit");
  filtered.searchParams.append("unit", "DA_Jinx19-1_3_3");
  filtered.searchParams.append("unit", "DA_Gwen19-1");
  const cases = [
    ["ordinary", { ...baseline, systemSample: undefined }],
    ["historical", { ...baseline, sourcePeriod: { patch: "19.1b", window: "历史" } }],
    ["population in conditions", { ...baseline, conditions: { ...baseline.conditions, population: 9 } }],
    ["population in URL", withQuery(baseline, "level", "9")],
    ["non-explorer source", { ...baseline, url: baseline.url.replace("/explorer?", "/custom-report?") }],
    ["duplicate queue", { ...baseline, url: baseline.url + "&queue=1100" }],
    ["unreviewed filter", withQuery(baseline, "onlyWins", "1")],
    ["star and gear filter in URL", { ...baseline, url: filtered.toString() }],
    ["star filter in conditions", { ...baseline, conditions: { ...baseline.conditions, units: [{ unitId: "jinx", stars: 3 }] } }],
    ["composite numerator and exclusions", { ...baseline, queryParts: [{ url: baseline.url, excludeUrl: filtered.toString() }] }],
  ];
  for (const [label, sample] of cases) assert.equal(approvedGuideSystemCore(sample, "author"), undefined, label);
});

test("stale cluster rows cannot rename, land or join authored routes", () => {
  const section = {
    id: sectionId, title: "Authored guide", category: "常规",
    primaryTeamId: "author", blocks: [],
    teams: [
      { id: "author", name: "Authored main", pieces: [{ unitId: "jinx" }] },
      { id: "variant", name: "Authored variant", pieces: [{ unitId: "gwen" }] },
    ],
  };
  const batch = {
    seasonId: patch.seasonId, queue: "PBE", patch: patch.label, days: 3,
    updatedAt: "2026-11-30T09:41:00Z", build: patch.build,
    rows: [{
      ...nativeStats(3.75, 0.18), teamId: "variant", name: "Retired sample title", landingTeamId: "author",
    }],
  };
  const current = guideSystems(section, batch, patch.seasonId, patch, 100);
  assert.equal(current.length, 1, "the fixture's active row claims its landing board");
  assert.equal(current[0].title, "Retired sample title");

  const stale = { ...batch, build: "6035832" };
  const fallback = guideSystems(section, { ...stale, rows: [] }, patch.seasonId, patch, 100);
  assert.deepEqual(fallback.map(system => system.teamId), ["author", "variant"]);
  assert.deepEqual(guideSystems(section, stale, patch.seasonId, patch, 100), fallback);
});
