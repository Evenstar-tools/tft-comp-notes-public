import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildS19LaunchChanges, readOpeningRecommendations } from "../scripts/prepare-s19-live-launch.mjs";
import { hasHomeRecommendationSample, selectRecommendationRoutes } from "../domain/guide-family-stats.ts";
import { isLiveLaunchTransition } from "../domain/version-updates.ts";

const teamId = "00000000-0000-4000-8000-000000000001";
const sectionId = "jazz-jinx";
const board = { id: teamId, name: "爵士金克丝", pieces: [{ unitId: "jinx", items: ["guinsoo"] }] };
const sourceUrl = "https://www.metatft.com/explorer?tab=comps&set=TFTSet19&level=8&queue=PBE&patch=19.1&b_patch=c&days=3";
const previous = {
  patch: { seasonId: "s19-pbe", build: "6045507", effectiveAt: "2026-11-27T22:35:38Z" },
  publication: { season: { id: "s19-pbe-19.1.0.6045507" }, sections: [{
    id: sectionId, title: "爵士金克丝", teams: [board], blocks: [{ id: "intro", text: "弓开先做羊刀。" }], summaryBlockId: "intro",
  }] },
  recommendations: { entries: [{ teamId, note: "PBE 实测 200 场，均名 3.95。" }] },
  placement: {
    minGames: 100,
    records: [
      { sectionId, conditions: { teamId }, roster: ["jinx"], population: 8, games: 200, mean: 3.95, placementCounts: [1],
        sampleLabel: "同级对照", detailOnly: true, promotionCore: true, url: sourceUrl },
      { sectionId, conditions: { kind: "core", teamId, coreRoster: ["jinx"] }, roster: ["jinx"], population: 8,
        systemSample: true, games: 100, url: sourceUrl,
        queryParts: [{ url: sourceUrl, excludeUrl: sourceUrl + "&unit=DA_Viego19-1" }] },
      { conditions: { teamId }, sourcePeriod: { patch: "PBE 19.1b" }, games: 250, url: sourceUrl },
    ],
    renataNasusReference: { url: sourceUrl, placementCounts: [100] },
    boardComparisons: [{ sectionId, teamId, coreRoster: ["jinx"], samples: [
      { label: "戴装金克丝", scope: "三件", url: sourceUrl, observedOn: "2026-11-27", placementCounts: [100, 0, 0, 0, 0, 0, 0, 0] },
    ] }],
    formationComparisons: [{ patch: "PBE 19.1b", windowHours: 8 }],
  },
};
const inputs = {
  patch: { seasonId: "s19-live", build: "6049999", effectiveAt: "2026-11-28T12:00:00Z",
    metaTftPatch: { patch: "19.1", bPatch: "" }, updateId: "live-19-1",
    sourceUrl: "https://teamfighttactics.leagueoflegends.com/en-us/news/game-updates/" },
  season: { id: "s19-live-19.1.0.6049999", units: [{ id: "jinx" }], traits: [{ id: "jazz" }], items: [{ id: "guinsoo" }] },
  homeHtml: `<section class="home-patch-group" aria-labelledby="home-patch-fast8"><article id="guide-card-patch-${sectionId}-${teamId}" class="home-patch-card">`,
  itemIds: new Set(["guinsoo"]),
};

test("launch keeps the published recommendations and boards while replacing the active PBE samples", () => {
  const changes = buildS19LaunchChanges(previous, inputs, Date.parse("2026-11-28T12:01:00Z"));
  assert.equal(isLiveLaunchTransition(changes["current-patch.json"]), true);
  assert.equal(isLiveLaunchTransition({ seasonId: "s19-pbe", launchTransition: true }), false);
  assert.deepEqual(changes["public-preview.json"].sections[0].teams, [board]);
  assert.deepEqual(changes["patch-recommendations.json"].entries, [
    { sectionId, teamId, group: "fast8", status: "recommended", override: "include", launchEntry: true, note: "弓开先做羊刀。" },
  ]);
  const placement = changes["guide-placement.json"];
  assert.equal(placement.records.length, 2);
  const [pending, system] = placement.records;
  assert.equal(pending.games, 0);
  assert.equal(pending.mean, undefined);
  assert.equal(pending.placementCounts, undefined);
  assert.equal(pending.sectionId, sectionId);
  assert.equal(pending.detailOnly, true);
  assert.equal(pending.promotionCore, true);
  assert.equal(pending.sampleLabel, "同级对照");
  assert.equal(new URL(pending.url).searchParams.get("queue"), "1100");
  assert.equal(new URL(pending.url).searchParams.get("b_patch"), "");
  assert.equal(system.systemSample, true);
  assert.equal(system.sectionId, sectionId);
  assert.equal(system.games, 0);
  for (const query of Object.values(system.queryParts[0])) {
    assert.equal(new URL(query).searchParams.get("queue"), "1100");
    assert.equal(new URL(query).searchParams.get("b_patch"), "");
  }
  assert.equal(new URL(system.queryParts[0].excludeUrl).searchParams.get("unit"), "DA_Viego19-1");
  const [comparison] = placement.boardComparisons;
  assert.equal(comparison.teamId, teamId);
  assert.deepEqual(comparison.samples, [{ label: "戴装金克丝", scope: "三件", placementCounts: Array(8).fill(0),
    url: sourceUrl.replace("queue=PBE", "queue=1100").replace("b_patch=c", "b_patch=") }]);
  assert.deepEqual(placement.formationComparisons, []);
  assert.deepEqual(changes["guide-family-stats.json"].rows, []);
  assert.throws(() => buildS19LaunchChanges(previous, inputs, Date.parse("2026-11-28T11:59:00Z")), /已经生效/);
});

test("opening card readback includes rated cards, featured groups and manual additions", () => {
  const card = (n, group) => ({ sectionId: "guide-" + n, teamId: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"), group });
  const featured = card(1, "featured");
  const fast8 = Array.from({ length: 13 }, (_, i) => card(i + 2, "fast8"));
  const htmlCard = ({ sectionId, teamId }, index) => {
    const id = `guide-card-patch-${sectionId}-${teamId}`;
    const copy = index ? `<p id="${id}-note">公开短评</p>` :
      `<dl id="${id}-note"><dt>时机</dt><dd>看到A&amp;B再进。</dd><dt>升等</dt><dd>8级找两星。</dd></dl>`;
    return `<article data-tier="S" class="home-patch-card" id="${id}"><span class="home-patch-mean">3.90</span>${copy}</article>`;
  };
  const group = (name, cards) => `<section aria-labelledby="home-patch-${name}" class="home-patch-group">${cards.map(htmlCard).join("")}</section>`;
  const html = group("featured", [featured]) + group("fast8", fast8);
  const detailed = (row, index) => ({ ...row, tier: "S", ...(index ? { note: "公开短评" } :
    { timing: "看到A&B再进。", upgrade: "8级找两星。" }) });
  assert.deepEqual(readOpeningRecommendations(html), [detailed(featured, 0), ...fast8.map(detailed)]);
  assert.throws(() => readOpeningRecommendations(html + group("fast8", [featured])), /完整/);
  assert.throws(() => readOpeningRecommendations(html.replace(`guide-card-patch-${featured.sectionId}-${featured.teamId}`, "missing")), /棋盘标识/);
});

test("the same build can enter ranked and retain a published supplemental recommendation", () => {
  const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
  const snapshot = read("public-preview");
  const guide = snapshot.sections.find(section => section.id === "sample-block-0229");
  const supplemental = "0dd45d5d-496c-459b-9db2-8e05355bd6c2";
  assert.ok(!guide.teams.some(team => team.id === supplemental));
  const build = previous.patch.build;
  const patch = { ...inputs.patch, build };
  const season = { ...read("season"), id: `s19-live-19.1.0.${build}` };
  const itemIds = new Set([...season.items, ...read("special-equipment").items].map(item => item.id));
  for (const [id, trait] of Object.entries(read("trait-reference"))) if (trait.emblem) itemIds.add("emblem-" + id);
  const homeHtml = `<section class="home-patch-group" aria-labelledby="home-patch-fast9"><article id="guide-card-patch-${guide.id}-${supplemental}" class="home-patch-card" data-tier="S"></article></section>`;
  const changes = buildS19LaunchChanges({ ...previous, publication: { ...snapshot, sections: [guide] } },
    { patch, season, itemIds, homeHtml }, Date.parse("2026-11-28T12:01:00Z"));
  assert.equal(changes["current-patch.json"].build, build);
  assert.equal(changes["current-patch.json"].seasonId, "s19-live");
  assert.deepEqual(changes["public-preview.json"].sections[0].teams, guide.teams);
  assert.equal(changes["patch-recommendations.json"].entries[0].teamId, supplemental);
});

test("signed placement templates follow the confirmed public roster, with a fresh query for a queued replacement", () => {
  const original = JSON.stringify([1, ["jinx"]]);
  const replacement = JSON.stringify([2, ["jinx", "leona"]]);
  const edition = previous.publication.season.id;
  const { seasonId, build } = previous.patch;
  const liveAt = Date.parse("2026-11-28T12:01:00Z");
  const stored = { ...previous, placement: { ...previous.placement, records: [{
    sectionId, roster: ["jinx"], population: 1, url: sourceUrl,
    conditions: { kind: "full", teamId, population: 1 }, querySignature: original, build,
    games: 100, mean: 3.9, placementCounts: [100], observedOn: "2026-11-27",
  }] } };
  const queued = { sectionId, teamId, population: 2, roster: ["jinx", "leona"],
    units: ["DA_Jinx19-1", "DA_Leona19-1"], signature: replacement };
  const candidate = (querySignature, boards = []) => ({ ...inputs,
    catalog: { seasonId: edition, build, boards: [{ sectionId, teamId, edition, querySignature }] },
    boardQuery: { seasonId, edition, build, boards },
  });
  const template = fixture => buildS19LaunchChanges(stored, fixture, liveAt)["guide-placement.json"].records[0];
  const kept = template(candidate(original));
  assert.equal(kept.querySignature, original);
  assert.equal(kept.build, inputs.patch.build);
  assert.equal(kept.games, 0);
  for (const key of ["mean", "placementCounts", "observedOn"]) assert.equal(kept[key], undefined);
  assert.throws(() => template(candidate(replacement)), /缺少已核对的新查询/);
  assert.throws(() => template(candidate(replacement, [{ ...queued, signature: original }])), /缺少已核对的新查询/);
  const stale = candidate(replacement, [queued]);
  assert.throws(() => template({ ...stale, catalog: { ...stale.catalog, build: "999" } }), /赛季或构建不符/);
  const switched = template(candidate(replacement, [queued]));
  assert.deepEqual(switched.conditions, { kind: "full", teamId, population: 2 });
  assert.deepEqual(switched.roster, queued.roster);
  assert.equal(switched.querySignature, replacement);
  assert.equal(switched.games, 0);
  const query = new URL(switched.url).searchParams;
  assert.deepEqual(query.getAll("unit"), queued.units);
  assert.equal(query.get("level"), "2");
  assert.equal(query.get("queue"), "1100");
});

test("an opening board stays on the homepage and a qualified board gets its own rating", () => {
  const retained = { group: "fast8", familyId: "seed", override: "include", launchOrder: 0,
    rating: { sectionId, teamId, name: "爵士金克丝" } };
  const sampled = { group: "fast8", familyId: "other", override: "include", launchOrder: 1,
    rating: { sectionId: "classical-jhin", teamId: "2", name: "四古典烬", mean: 4.3, games: 100 } };
  const otherVariation = { group: "fast8", familyId: "new", rating: {
    sectionId, teamId: "3", name: "另一套金克丝", mean: 3.8, games: 120,
  } };
  assert.equal(hasHomeRecommendationSample({ games: 99, mean: 4.0 }), false);
  assert.deepEqual(selectRecommendationRoutes([otherVariation, retained, sampled]).map(route => [
    route.rating.teamId, hasHomeRecommendationSample(route.rating),
  ]), [["2", true], [teamId, false]]);
});
