import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guideSubstitutions, optionalGuideStage } from "../domain/guide-choices.ts";
import { registerHooks } from "node:module";
import { sectionTeams } from "../domain/document-flow.ts";
import { guideBody, guideMainTeam, guidePlaystyle, guideRoute, readingNotes } from "../domain/guide-reading.ts";
import { resolveGuideRequest } from "../domain/legacy-guide-redirects.ts";
import { guideFamilyRows } from "../domain/guide-family-stats.ts";
import { guideArchivePlacements, guideHeaderCoreSample, guidePromotionRows, guideSameLevelSwaps, guideSystemDisplayBoards,
  guideSystemDisplay, guideSystemPhases, guideSystemSample, guideSystems, rankGuideSystems, selectGuideSystem, systemMeanTone } from "../domain/guide-variant-strip.ts";
import { foldedGuideBoards, rerollHeadingTeam } from "../domain/reroll-stages.ts";
import { resolveBoardTeamId, resolveGuideSectionId } from "../domain/guide-slugs.ts";
import { GUIDE_SECTION_IDS, JAZZ_XAYAH_BOARD_IDS } from "../domain/guide-identities.ts";
import { usedPopulation } from "../domain/team.ts";
import { findPlacement } from "../domain/guide-placement.ts";

// Apply the same site-authored boards as the guide route, including those absent from the public snapshot.
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/data") return next(new URL("../data/index.ts", import.meta.url).href, context);
    const target = specifier.startsWith("@/") ? new URL("../" + specifier.slice(2), import.meta.url).href : specifier;
    try { return next(target, context); } catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !target.startsWith(".") && !target.startsWith("file:")) throw error;
      return next(target + ".ts", context);
    }
  },
  load(url, context, next) {
    return next(url, url.endsWith(".json") ? { ...context, importAttributes: { type: "json" } } : context);
  },
});
const { groupGuides } = await import("../domain/guide-families.ts");
const { matchHomeGuide } = await import("../domain/home-guide-search.ts");
const { pickBoards } = await import("../domain/gear-suggestions.ts");
const { includeRerollBoards } = await import("../server/reroll-guides.ts");
const { migrateS19GuideSnapshot } = await import("../server/s19-guide-cleanup.ts");
resolver.deregister();

const read = name => JSON.parse(readFileSync(new URL("../data/" + name + ".json", import.meta.url), "utf8"));
const season = read("season");
const publication = includeRerollBoards(migrateS19GuideSnapshot(read("public-preview")), season);
const id = suffix => "00000000-0000-4000-8000-00000000" + suffix;
const patch = { seasonId: "s19-pbe", label: "PBE 19.1c", build: "6037882", effectiveAt: "2026-11-26T03:29:46Z" };
const pbeEdition = patch.seasonId + "-19.1.0." + patch.build;
const placement = { minGames: 100, greenThrough: 3.4, redFrom: 4.25 };
const metatft = "https://www.metatft.com/explorer?tab=comps";

test("Karthus enters the four-chase stage of his only route and keeps the eight-level swap and nine-level upgrade", () => {
  const section = publication.sections.find(section => section.id === GUIDE_SECTION_IDS.juggernautKarthus);
  const teams = sectionTeams(section);
  const [entry, main, swap, upgrade] = ["lv6-ap-reroll", "lv8-ap-juggernaut", "lv8-zac-taric", "lv9-ap-mordekaiser"]
    .map(slug => resolveBoardTeamId(section.id, slug));
  assert.deepEqual(teams.map(team => team.id).sort(), [entry, main, swap, upgrade].sort());
  assert.equal(section.primaryTeamId, main);
  assert.equal(guideMainTeam(section, teams).id, entry);

  const batch = read("guide-family-stats");
  const systems = guideSystems(section, batch, season.id,
    { seasonId: season.id, label: batch.patch, build: batch.build }, placement.minGames);
  const selected = selectGuideSystem(systems, { sectionId: section.id, teamId: entry });
  assert.equal(selected.teamId, entry);
  assert.equal(selected.systems.length, 1);
  assert.deepEqual(selected.systems[0].boardIds.sort(), [entry, main, swap, upgrade].sort());
  assert.deepEqual(guideSameLevelSwaps(section, teams).map(({ board, parent }) => [board.id, parent.id]), [[swap, main]]);
});

test("a temporary Smeech unlock board stays selectable beside the level-nine finish without entering statistics", () => {
  const section = publication.sections.find(section => section.id === "true-damage-95");
  const teams = sectionTeams(section);
  const [finish, setup] = ["lv9", "lv9-unlock"].map(slug => teams.find(board => board.id === resolveBoardTeamId(section.id, slug)));
  assert.equal(guideMainTeam(section, teams).id, finish.id);
  assert.equal(section.webStageStats[setup.id], false);
  for (const current of [finish, setup]) {
    const phases = guideSystemPhases(teams, finish, current, [], section);
    assert.deepEqual(phases.map(step => step.team.id), [setup.id, finish.id]);
  }
  assert.deepEqual(guidePromotionRows(teams, () => undefined, placement, { section }), []);
  const spare = setup.pieces.find(piece => piece.unitId === "kayn");
  const upper = { ...finish, id: "level-10", name: "十级 · 补凯隐", pieces: [...finish.pieces, { ...spare, position: 0 }] };
  const rows = guidePromotionRows([...teams, upper], () => undefined, placement, { section });
  assert.deepEqual(rows.map(row => row.board.id), [upper.id, finish.id]);
});

test("the Ahri main board stays below its nine-level upgrade after a ten-unit override", () => {
  const section = publication.sections.find(section => section.id === "choreo-ahri-alune");
  const [main, upgrade] = sectionTeams(section);
  const overridden = { ...main, pieces: [...main.pieces, upgrade.pieces[1], upgrade.pieces[0]] };
  const rows = guidePromotionRows([overridden, upgrade], () => undefined, placement, { section });
  assert.deepEqual(rows.map(row => [row.board.id, row.label]), [[upgrade.id, "9级结算"], [main.id, "8级结算"]]);
});

const ahriSection = publication.sections.find(section => section.id === "choreo-ahri-alune");
const ahriBoards = sectionTeams(ahriSection);
const [ahriMain, , ahriLatest] = ahriBoards;
const archivePatch = { seasonId: season.id, label: "19.1b", build: "6072346", effectiveAt: "2026-12-03T03:54:11Z" };
const ahriStat = {
  sectionId: ahriSection.id, teamId: ahriMain.id, clusterId: "430001",
  name: "编舞师阿狸拉露恩", sourceName: "Choreographer Ahri", carryIds: ["ahri", "alune"], url: metatft,
  games: 888389, mean: 3.95, winRate: 0.169, topFourRate: 0.608,
};
const ahriFamily = {
  seasonId: archivePatch.seasonId, patch: archivePatch.label, build: archivePatch.build, queue: "RANKED",
  updatedAt: "2026-12-07T02:56:49Z", days: 3, rows: [ahriStat],
};
const archiveRatings = (family, cores = new Map(), rankable = true) =>
  guideArchivePlacements(ahriSection, ahriBoards, family, season.id, archivePatch, { rankable, cores });

test("archive cards show the current native family on the bound board and its authored upgrade", () => {
  const ratings = archiveRatings(ahriFamily);
  assert.deepEqual(ratings.get(ahriMain.id), { family: ahriStat });
  assert.deepEqual(ratings.get(ahriLatest.id), { family: ahriStat });
});

test("archive cards prefer an approved whole-population core and otherwise use the native family", () => {
  const core = { games: 3200, mean: 3.97 };
  const cores = new Map([[ahriLatest.id, core]]);
  assert.deepEqual(archiveRatings(ahriFamily, cores).get(ahriLatest.id), { family: ahriStat });
  assert.deepEqual(archiveRatings(ahriFamily, cores, false).get(ahriLatest.id), { core });
  const approvedCore = { ...core, systemSample: true, winRate: 0.19, topFourRate: 0.65,
    conditions: { kind: "core", teamId: ahriMain.id } };
  const approvedRatings = archiveRatings(ahriFamily, new Map([[ahriMain.id, approvedCore], [ahriLatest.id, approvedCore]]));
  assert.deepEqual(approvedRatings.get(ahriMain.id), { core: approvedCore });
  assert.deepEqual(approvedRatings.get(ahriLatest.id), { core: approvedCore });
});

test("a trend-only native binding preserves board membership and supplies no comparison stats", () => {
  const trendOnly = { ...ahriStat, trendOnly: true };
  const batch = { ...ahriFamily, rows: [trendOnly] };
  assert.deepEqual(guideFamilyRows(batch, season.id, ahriSection.id, ahriBoards), []);
  const [native] = guideFamilyRows(batch, season.id, ahriSection.id, ahriBoards, { includeTrendOnly: true });
  assert.equal(native.stat, trendOnly);
  const systems = guideSystems(ahriSection, batch, season.id, archivePatch, placement.minGames);
  const system = systems.find(row => row.boardIds.includes(ahriMain.id));
  assert.ok(system.boardIds.includes(ahriLatest.id));
  assert.equal(system.stat, undefined);
  assert.deepEqual([...archiveRatings(batch)], []);
});

test("a trend-only link to the last Jax upgrade keeps levels six to nine in one route", () => {
  const section = publication.sections.find(section => section.id === "bodyguard-jax-seraphine");
  const ids = ["lv6", "lv7", "lv8", "lv8-vi", "lv9"].map(slug => resolveBoardTeamId(section.id, slug));
  const trend = { ...ahriStat, sectionId: section.id, teamId: ids[4], name: section.title, carryIds: ["jax"], trendOnly: true };
  const systems = guideSystems(section, { ...ahriFamily, rows: [trend] }, season.id, archivePatch, placement.minGames);
  assert.equal(systems.length, 1);
  assert.equal(systems[0].stat, undefined);
  assert.deepEqual(systems[0].boardIds, ids);
});

test("archive cards omit isolated native families and never use a small sample's mean", () => {
  const isolated = [{ clusterId: ahriStat.clusterId }];
  const small = { ...ahriStat, games: 99 };
  const smallBatch = { ...ahriFamily, rows: [], smallSamples: [small] };
  assert.equal(archiveRatings({ ...ahriFamily, isolatedBindings: isolated }).has(ahriMain.id), false);
  assert.equal(archiveRatings({ ...smallBatch, isolatedBindings: isolated }).has(ahriMain.id), false);
  const ratings = archiveRatings(smallBatch);
  assert.deepEqual(ratings.get(ahriMain.id), { family: { ...small, mean: null } });
  assert.equal(ratings.has(ahriLatest.id), false);
});

test("the public nine-level rock Vayne board takes precedence over its old eight-level name", () => {
  const section = publication.sections.find(section => section.id === "sample-block-0338");
  const teams = sectionTeams(section);
  const upper = teams.find(team => team.id === section.primaryTeamId);
  const eight = teams.find(team => team.id === id("1283"));
  const rows = guidePromotionRows([upper, eight], () => undefined, placement, { section });
  assert.deepEqual(rows.map(row => [row.board.id, row.label]), [[upper.id, "9级结算"], [eight.id, "8级结算"]]);
});

const {
  oceanGraves, classicalJhin, jazzJinx, edmZeri, hyperpopSeraphine, pentakillKayle, showoffDraven, choreographerDravenViego,
} = GUIDE_SECTION_IDS;
const row = (sectionId, suffix, name, mean, overrides = {}) => ({
  sectionId, teamId: id(suffix), clusterId: suffix, name, mean, games: 500, topFourRate: 0.55,
  winRate: 0.12, sourceName: "MetaTFT", carryIds: [], url: metatft, ...overrides,
});
// Exercise the site's authored board IDs using a fixed matching PBE cohort.
const family = {
  seasonId: pbeEdition, queue: "PBE", patch: "19.1c", build: patch.build, days: 3,
  updatedAt: "2026-11-27T14:48:18Z",
  rows: [
    row(oceanGraves, "0076", "七海洋扎克男枪", 4.15, { landingTeamId: id("0075") }),
    row(GUIDE_SECTION_IDS.juggernautGraves, "1261", "四主宰 AD 男枪", 4.34),
    row(oceanGraves, "0102", "五海洋三离子男枪", 4.38),
    row(oceanGraves, "0093", "五非主流派克男枪", 4.42),
    row(classicalJhin, "0059", "四古典烬", 3.78, { sharedTeamIds: [id("0034")] }),
    row(jazzJinx, "1251", "爵士金克丝", 3.62, { landingTeamId: id("1252") }),
    row(showoffDraven, "0029", "四酷炫德莱文", 4.63),
    row(edmZeri, "0105", "双电子泽丽", 4.85),
    row(hyperpopSeraphine, "0089", "四主唱高能炸弹", 4.18),
    row("sample-block-0171", "0002", "救生员鳄鱼", 4.78, { clusterId: "430018", heroAugment: true, trendOnly: true }),
    row("sample-block-0171", "0011", "救生员鳄鱼 · 扎克三追", 4.24, {
      clusterId: "430003", teamId: "d78a44d5-edd8-4481-8efb-35333087cd33", heroAugment: true,
    }),
    row("sample-block-0064", "0012", "六护卫凯南", 4.38, { heroAugment: true }),
    row("sample-block-0064", "vi", "六护卫凯南芬妮", 4.44, {
      clusterId: "431003", heroAugment: true, teamId: resolveBoardTeamId("sample-block-0064", "lv8-vi"),
    }),
    row(pentakillKayle, "0019", "五杀天使", 4.42, { landingTeamId: id("0064") }),
  ],
};
const settlementMeans = {
  [id("1138")]: 2.93, [id("0034")]: 3.99, [id("0083")]: 3.99, [id("0059")]: 5.30,
  [resolveBoardTeamId(classicalJhin, "lv10-jazz-mf")]: 1.53,
  [id("1251")]: 4.04, [id("1253")]: 4.40, [id("1252")]: 5.54,
};
function rate(board) {
  const mean = settlementMeans[board.id];
  if (mean === undefined) return;
  return { population: usedPopulation(board.pieces), games: 500, mean, topFourRate: 0.6, url: metatft };
}

function guide(sectionId, batch = family, reviewedRollingPatch) {
  const section = publication.sections.find(section => section.id === sectionId);
  assert.ok(section);
  const teams = sectionTeams(section);
  const systems = guideSystems(section, batch, pbeEdition, patch, placement.minGames, reviewedRollingPatch);
  const boards = system => teams.filter(board => system.boardIds.includes(board.id));
  const comparison = (system, currentId = system.teamId) =>
    guidePromotionRows(guideSystemDisplayBoards(section, boards(system), teams.find(team => team.id === currentId)), rate, placement);
  return { section, systems, boards, comparison };
}

test("the separated Graves guide keeps Kayle independent and Twisted Fate with Vayne", () => {
  const ocean = guide(oceanGraves);
  assert.deepEqual(ocean.systems.map(system => system.teamId), ["0075", "0102", "0093", "0030"].map(id));
  assert.deepEqual(ocean.comparison(ocean.systems[0]).map(row => row.board.id), ["0076", "0075"].map(id));

  const { section, systems, boards, comparison } = guide(GUIDE_SECTION_IDS.juggernautGraves);
  const [vayne, kayle] = systems;
  assert.equal(systems.length, 2);
  assert.deepEqual(vayne.boardIds, ["1261", "1262"].map(id));
  assert.deepEqual(kayle.boardIds, [id("0119")]);
  assert.equal(kayle.title, "凯尔副C");
  assert.deepEqual(comparison(vayne).map(row => row.board.id), ["1262", "1261"].map(id));
  const ad = boards(vayne);
  assert.deepEqual(guideSameLevelSwaps(section, ad), []);
  const phases = guideSystemPhases(ad, ad.find(board => board.id === id("1261")), ad.find(board => board.id === id("1262")), []);
  assert.deepEqual(phases.map(step => step.team.id), ["1261", "1262"].map(id));
});

test("Jhin ranks three level-nine cards together and keeps Classical Jhin/Yuumi as a system without its own cluster", () => {
  const { systems, comparison } = guide(GUIDE_SECTION_IDS.classicalJhin);
  assert.deepEqual(systems.map(system => system.teamId), ["0059", "0006"].map(id));
  assert.deepEqual(guideSystemSample(systems[1].stat), { mean: "—", tone: "limited", sample: "暂无体系数据" });
  assert.equal(guideSystemSample(systems[0].stat).tone, "strong");
  assert.equal(guideSystemSample({ mean: 3.9, topFourRate: .625, games: 20837 }).sample, "前四 62.5% · 20.8K场");
  assert.deepEqual(comparison(systems[0]).map(({ board, label, stat }) => [board.id, label, stat.mean]), [
    [id("1138"), "9级结算", "2.93"], [id("0034"), "9级结算", "3.99"],
    [id("0083"), "9级结算", "3.99"], [id("0059"), "8级结算", "5.30"],
  ]);
  assert.equal(comparison(systems[0]).at(-1).stat.tone, "limited");
  const cap = resolveBoardTeamId(classicalJhin, "lv10-jazz-mf");
  for (const selected of [id("0083"), cap]) {
    const rows = comparison(systems[0], selected);
    assert.deepEqual(rows.filter(row => row.board.id === cap || row.board.id === id("0083"))
      .map(({ board, label, stat }) => [board.id, label, stat.mean]), [
      [cap, "10级结算", "1.53"], [id("0083"), "9级结算", "3.99"],
    ]);
  }
  assert(!comparison(systems[0], id("1138")).some(row => row.board.id === cap));
});

test("Jazz Jinx has one system and two level-nine additions with their own fixed settlement results", () => {
  const { systems, comparison } = guide(GUIDE_SECTION_IDS.jazzJinx);
  assert.equal(systems.length, 1);
  assert.equal(systems[0].teamId, id("1252"));
  assert.deepEqual(comparison(systems[0]).map(({ board, label, stat }) => [board.id, label, stat.mean]), [
    [id("1251"), "9级结算", "4.04"], [id("1253"), "9级结算", "4.40"], [id("1252"), "8级结算", "5.54"],
  ]);
});

test("Draven routes keep their boards and share a distinct all-level sample across their stages", () => {
  const { systems: original } = guide(showoffDraven);
  assert.deepEqual(original.map(system => system.teamId), [id("0013")]);
  assert(!original[0].boardIds.includes(id("1177")));

  const separate = guide(choreographerDravenViego);
  assert.equal(separate.section.primaryTeamId, id("1177"));
  assert.deepEqual(separate.systems.map(system => [system.teamId, system.stat]), [[id("1177"), undefined]]);
  const dravenBoards = separate.boards(separate.systems[0]);
  const [board] = dravenBoards;
  assert.equal(usedPopulation(board.pieces), 7);
  const firstEight = guideRoute(separate.section, dravenBoards, board).phases.find(phase => usedPopulation(phase.team.pieces) === 8);
  assert.equal(firstEight.team.id, resolveBoardTeamId(separate.section.id, "lv8-garen"));
  assert.deepEqual(readingNotes(separate.section, board, season).roles.filter(role => role.label === "主C").flatMap(role => role.units),
    ["draven", "viego"]);

  const batch = read("guide-placement");
  for (const sectionId of [choreographerDravenViego, "sample-block-1020"]) {
    const { section, systems, boards } = guide(sectionId);
    const mainRoute = systems.find(system => system.teamId === section.primaryTeamId);
    const original = sectionId === choreographerDravenViego ? section.primaryTeamId : resolveBoardTeamId(sectionId, "lv8-kaisa");
    const originalRoute = systems.find(system => system.teamId === original);
    const authoredBoards = boards(originalRoute);
    if (sectionId === choreographerDravenViego) {
      assert.equal(systems.length, 1);
      assert.deepEqual(new Set(mainRoute.boardIds), new Set([section.primaryTeamId, ...section.stageTeamIds]));
    } else {
      const juggernaut = resolveBoardTeamId(sectionId, "lv7-juggernaut");
      const juggernautVayne = resolveBoardTeamId(sectionId, "lv8-juggernaut-vayne");
      const amumuBoards = ["lv7-amumu", "lv8-amumu", "lv9-amumu"].map(slug => resolveBoardTeamId(sectionId, slug));
      assert.equal(guideMainTeam(section, sectionTeams(section)).id, juggernaut);
      assert.deepEqual(new Set(systems.map(system => system.teamId)), new Set([amumuBoards[0], original, juggernaut]));
      assert.deepEqual(new Set(systems.find(system => system.teamId === amumuBoards[0]).boardIds), new Set(amumuBoards));
      assert.deepEqual(new Set(originalRoute.boardIds), new Set([original, resolveBoardTeamId(sectionId, "lv8-vayne")]));
      assert.deepEqual(new Set(systems.find(system => system.teamId === juggernaut).boardIds), new Set([juggernaut, juggernautVayne]));
      const shared = ["braum", "draven", "gragas", "kai-sa"];
      for (const [anchor, additional] of [
        [amumuBoards[0], ["amumu"]], [juggernaut, ["olaf", "yorick"]], [original, ["leona", "lillia"]],
      ]) {
        const record = batch.records.find(row => row.sectionId === sectionId && row.conditions?.teamId === anchor &&
          row.conditions.kind === "core" && !row.sourcePeriod);
        assert.deepEqual(record.conditions.coreRoster, [...shared, ...additional].sort());
        assert.equal(record.conditions.population, undefined);
        assert.equal(record.conditions.units, undefined);
        assert(new URL(record.url).searchParams.getAll("unit").every(unit => /-1$/.test(unit)));
      }
    }
    const records = batch.records.filter(row => row.sectionId === sectionId && row.systemSample && !row.sourcePeriod);
    assert.equal(records.length, 1);
    // Test both sides of the display threshold independently of today's sample count.
    const rateCore = (board, games = batch.minGames) => findPlacement({
      ...batch, records: [{ ...records[0], games, mean: 4, winRate: 0, topFourRate: 1 }],
    }, board.pieces.map(piece => piece.unitId),
      usedPopulation(board.pieces), { edition: season.id, teamId: board.id, pieces: board.pieces });
    assert.equal(guideHeaderCoreSample(authoredBoards, board => rateCore(board, batch.minGames - 1), batch.minGames), undefined);
    const sample = guideHeaderCoreSample([...authoredBoards].reverse(), rateCore, batch.minGames);
    assert.equal(sample?.systemSample, true);
    assert.equal(sample?.conditions.teamId, original);
    assert.equal(sample?.conditions.population, undefined);
    assert(guidePromotionRows(authoredBoards, rateCore, placement).every(row => row.games === undefined));
  }
});

test("other authored branches retain independent cores and choose the best valid cluster as the default", () => {
  assert.deepEqual([3.99, 4.0, 4.34, 4.5, 4.51].map(systemMeanTone), ["strong", "middle", "middle", "middle", "weak"]);
  const { section: zeriSection, systems: zeri } = guide(GUIDE_SECTION_IDS.edmZeri);
  assert.deepEqual(zeri.map(system => system.teamId), ["0105", "0049", "1275"].map(id));
  assert(zeri.every(system => !system.boardIds.includes(id("0003"))));
  assert(sectionTeams(zeriSection).some(board => board.id === id("0003")));
  assert.match(zeri[1].title, /双电子.*女枪/);
  const { systems: kayle, comparison } = guide(GUIDE_SECTION_IDS.pentakillKayle);
  assert.deepEqual(kayle.map(system => system.teamId), [id("0064"), "19b143ef-e315-4b8e-8081-31e13a6ec3f0", id("0106")]);
  assert.deepEqual(comparison(kayle[0]).map(row => row.board.id), ["0019", "0064"].map(id));
  const sister = { ...zeri[0], sectionId: "cross-guide", stat: { ...zeri[0].stat, mean: 3.7 } };
  assert.equal(rankGuideSystems([...zeri, sister])[0], sister);
});

test("装备选阵的手改开局跟随站主主盘，节奏跟随原盘，主动清空不回填", () => {
  const section = publication.sections.find(s => s.id === "sample-block-0854");
  const main = section.primaryTeamId;
  const swap = resolveBoardTeamId(section.id, "lv9-mundo");
  const teams = sectionTeams(section).map(team => ({ ...team,
    pilotApplied: { version: 1, opening: "旧开局", rhythm: "旧节奏" },
    ownerNotes: team.id === swap ? "" : "手改节奏",
  }));
  const pick = (overrides, rows = teams) => pickBoards([
    { section: { ...section, ...overrides }, teams: rows, data: season },
  ], season, patch.build);
  const byId = (rows, id) => rows.find(row => row.team.id === id);
  const chosen = pick({ ownerPrimaryTeamId: swap, ownerOpening: "手改开局" });
  assert.equal(byId(chosen, swap).kind, "主阵");
  assert.equal(byId(chosen, swap).opening, "手改开局");
  assert.equal(byId(chosen, swap).action, "");
  assert.equal(byId(chosen, main).opening, "旧开局");
  assert.equal(byId(chosen, main).action, "手改节奏");
  assert.equal(byId(pick({ ownerOpening: "" }), main).opening, "");
  // applyGuideEdits also mirrors the opening into the guide's summary paragraph.
  const summaryBlockId = `web-owner-opening-${section.id}`;
  const clean = pick({
    ownerPrimaryTeamId: swap, ownerOpening: "新主盘开局", summaryBlockId,
    blocks: [{ id: summaryBlockId, type: "text", text: "新主盘开局" }, ...section.blocks],
  }, sectionTeams(section).map(team => ({ ...team, pilotApplied: undefined })));
  assert.deepEqual(clean.filter(row => row.opening === "新主盘开局").map(row => row.team.id), [swap]);
  const noCopy = pick({ summaryBlockId: undefined }, teams.map(team =>
    ({ ...team, ownerNotes: "", pilotApplied: undefined, notes: "旧盘打法" })));
  assert.ok(!byId(noCopy, swap).opening);
  assert.equal(byId(noCopy, swap).action, "");
});

test("Jazz Ahri and Yuumi Ahri have separate entries, boards and all-level samples", () => {
  const sections = publication.sections.filter(section => ["sample-block-0854", "yuumi-ahri"].includes(section.id));
  assert.equal(groupGuides(sections, season, () => undefined).length, 2);
  const records = read("guide-placement").records;
  for (const [sectionId, title, slug, carry] of [
    ["sample-block-0854", "爵士狐狸", "lv8-flex", "mel"],
    ["yuumi-ahri", "猫咪狐狸", "lv8-yuumi", "yuumi"],
  ]) {
    const section = publication.sections.find(section => section.id === sectionId);
    const teams = sectionTeams(section);
    const id = resolveBoardTeamId(sectionId, slug);
    assert.equal(section.title, title);
    assert.equal(section.primaryTeamId, id);
    assert.deepEqual(guideSameLevelSwaps(section, teams), []);
    const core = records.filter(row => row.sectionId === sectionId && row.systemSample && !row.sourcePeriod);
    assert.equal(core.length, 1);
    const [sample] = core;
    assert.equal(sample.conditions.teamId, id);
    assert.deepEqual(sample.conditions.coreRoster, ["ahri", "garen", "leona", carry]);
    assert.deepEqual(sample.roster, teams.find(team => team.id === id).pieces.map(piece => piece.unitId).sort());
    if (carry === "yuumi") {
      const nine = resolveBoardTeamId(sectionId, "lv9-smeech");
      assert.deepEqual(teams.find(team => team.id === nine).pieces.map(piece => piece.unitId).sort(), [...sample.roster, "smeech"].sort());
      assert.ok(records.some(row => row.sectionId === sectionId && row.conditions.teamId === nine && row.conditions.kind === "full"));
      assert.ok(records.some(row => row.sectionId === sectionId && row.conditions.teamId === id && row.conditions.kind === "full"));
    }
    const filters = new URL(sample.url).searchParams;
    assert.equal(filters.get("tab"), "units");
    assert.equal(filters.has("level"), false);
    assert.deepEqual(filters.getAll("trait"), carry === "yuumi" ? [] : ["DA_Jazz19_1,DA_Jazz19_2,DA_Jazz19_3"]);
    assert.equal(filters.getAll("unit").at(-1), carry === "yuumi" ? "DA_Yuumi19-1" : "DA_Mel19-1");
  }
});

test("Ahri Alune owns its family sample and Nidalee is a same-level swap from Mundo", () => {
  const sectionId = "choreo-ahri-alune";
  const section = publication.sections.find(section => section.id === sectionId);
  const teams = sectionTeams(section);
  const [eight, mundo, nidalee, four] = ["lv8-alune", "lv9-alune", "lv9-nidalee", "lv9-four-choreo"].map(slug => resolveBoardTeamId(sectionId, slug));
  assert.equal(section.primaryTeamId, eight);
  assert.deepEqual(teams.map(team => team.id), [eight, mundo, nidalee, four]);
  for (const swap of teams.slice(2)) assert.equal(rerollHeadingTeam(section, swap).id, eight);
  assert.deepEqual(guideSameLevelSwaps(section, teams).map(({ board, parent }) => [board.id, parent.id]), [[nidalee, mundo], [four, mundo]]);

  const original = publication.sections.find(section => section.id === "sample-block-0854");
  assert.equal(original.primaryTeamId, resolveBoardTeamId(original.id, "lv8-flex"));
  assert.deepEqual(sectionTeams(original).map(team => team.id), [original.primaryTeamId, resolveBoardTeamId(original.id, "lv9-smeech"), resolveBoardTeamId(original.id, "lv9-mundo")]);
  const family = read("guide-family-stats");
  const row = [...family.rows, ...family.smallSamples].find(row => row.sectionId === sectionId && row.carryIds.includes("alune"));
  assert.deepEqual([row.sectionId, row.teamId, row.landingTeamId], [sectionId, eight, eight]);
  const fixed = read("guide-placement").records.filter(row => row.sectionId === sectionId && row.conditions?.kind === "full");
  assert.deepEqual(fixed.map(row => row.conditions.teamId), [eight, mundo, nidalee, four]);
});

test("Hyperpop keeps one streamlined three-stage route across levels six, eight and nine", () => {
  const { section, systems, boards } = guide(hyperpopSeraphine);
  const slugs = ["lv6", "lv8-garen", "lv9-choreo"];
  const ids = Object.fromEntries(slugs.map(slug => [slug, resolveBoardTeamId(section.id, slug)]));
  assert.equal(systems.length, 1);
  const [system] = systems;
  assert.equal(system.teamId, ids.lv6);
  assert.equal(system.title, "高能流行芬妮&炸弹");
  assert.equal(system.stat, undefined, "No stray variant cluster replaces the shared core sample");
  assert.equal(section.reroll.stages.find(stage => stage.teamId === ids["lv9-choreo"]).preferCoreComparison, true);
  assert.deepEqual(new Set(system.boardIds), new Set(Object.values(ids)));
  const branch = boards(system);
  const threeChoreo = branch.find(board => board.id === ids["lv9-choreo"]);
  assert.equal(usedPopulation(threeChoreo.pieces), 9);
  const batch = read("guide-placement");
  const records = batch.records.filter(row => row.sectionId === section.id && row.systemSample && !row.sourcePeriod);
  assert.equal(records.length, 1);
  const pieces = threeChoreo.pieces.map(piece => piece.unitId === "ziggs" ? { ...piece, items: [] } : piece);
  const source = { teamId: threeChoreo.id, edition: season.id, pieces };
  const roster = pieces.map(piece => piece.unitId);
  const current = findPlacement({ ...batch, records }, roster, 9, source);
  assert(current?.mean !== undefined);
  assert.deepEqual(new URL(current.url).searchParams.getAll("unit").sort(),
    ["DA_Kobuko19-1", "DA_Seraphine19_Indie-1", "DA_Ziggs19-1"]);
  const { hyperpopCore } = JSON.parse(readFileSync(new URL("./fixtures/core-binding-previous-samples.json", import.meta.url), "utf8"));
  const result = findPlacement({ ...batch, records: [hyperpopCore] }, roster, 9, source);
  assert(result?.mean !== undefined);
  assert.deepEqual(result.conditions.units, [{ unitId: "ziggs", stars: 3 }, { unitId: "kobuko", stars: 3 }]);
  const query = new URL(result.url).searchParams;
  assert.deepEqual(query.getAll("unit").sort(), ["DA_Kobuko19-1_3", "DA_Seraphine19_Indie-1", "DA_Ziggs19-1_3"]);
  assert.equal(query.has("trait"), false);
  assert.equal(query.has("level"), false);
  const { phases } = guideRoute(section, branch, threeChoreo);
  assert.equal(phases.some(phase => phase.team?.id === ids.lv6), true);
  assert.equal(phases.some(phase => phase.team?.id === ids["lv8-garen"]), true);
  assert.equal(guide(hyperpopSeraphine, { ...family, rows: [] }).systems.length, 1);
});

test("old Jazz Xayah links, board edits and searches retain the independent 8→9 route", () => {
  const preview = read("public-preview");
  const section = preview.sections.find(guide => guide.id === GUIDE_SECTION_IDS.guofengXayah);
  const [eight, nine] = JAZZ_XAYAH_BOARD_IDS;
  const moved = section.teams.filter(team => JAZZ_XAYAH_BOARD_IDS.includes(team.id));
  const original = { ...section, teams: section.teams.filter(team => !moved.includes(team)),
    stageTeamIds: section.stageTeamIds.filter(id => id !== nine),
    blocks: section.blocks.filter(block => !block.id.startsWith("jazz-xayah-")).map(({ boardIds, ...block }) => block) };
  const old = { id: "jazz-xayah", blocks: [], teams: moved.map(team => ({ ...team, sectionId: "jazz-xayah", notes: "站主手改" })) };
  const migrated = migrateS19GuideSnapshot({ ...preview, sections: [original, old],
    boardEdits: [{ sectionId: old.id, teamId: nine }] });
  assert.deepEqual(migrated.boardEdits, [{ sectionId: section.id, teamId: nine }]);
  assert.equal(migrated.sections[0].teams.find(team => team.id === eight).notes, "站主手改");
  for (const { sections } of [preview, migrated]) {
    assert.ok(!sections.some(guide => guide.id === old.id));
    const guide = sections.find(guide => guide.id === section.id);
    const teams = sectionTeams(guide);
    assert.equal(guideMainTeam(guide, teams).id, resolveBoardTeamId(guide.id, "lv9-miss-fortune"));
    for (const [name, id, slug, links] of [
      ["爵士国风霞", eight, "lv8-jazz", [undefined, "lv8", eight]],
      ["爵士霞", eight, "lv8-jazz", []],
      ["国风史密奇", nine, "lv9-jazz-smeech", ["lv9-smeech", nine]],
    ]) {
      const matches = matchHomeGuide(name, { section: guide, teams, data: season, catalog: season, isTransition: () => false });
      assert.deepEqual(matches.map(hit => hit.board.id), [id]);
      for (const link of links) assert.equal(resolveGuideRequest(old.id, link, sections)?.redirectTo, "/guides/guofeng-xayah?team=" + slug);
    }
    for (const team of teams) {
      const jazz = JAZZ_XAYAH_BOARD_IDS.includes(team.id);
      const body = guideBody(guide, team).current.map(block => block.id);
      assert.equal(guidePlaystyle(guide, team), jazz ? "84" : "95");
      assert.equal(body.includes("jazz-xayah-intro"), jazz);
      assert.equal(body.includes("guofeng-scroll"), !jazz);
      assert.equal(body.includes("jazz-xayah-swap"), team.id === nine);
    }
  }
});

test("archived links, folded alternatives and authored swaps retain their boards and route ownership", () => {
  const batch = read("guide-family-stats");
  const patch = read("current-patch");
  for (const [slug, child, parent, kind] of [
    ["jazz-jinx", "lv9-rell", "lv9-smeech", "stage"],
    ["guofeng-xayah", "95-lv9", "lv9-miss-fortune", "stage"],
    ["guofeng-xayah", "lv9-yuumi-rell", "lv8-yuumi", "stage"],
    ["guofeng-xayah", "lv9-jazz-smeech", "lv8-jazz", "stage"],
    ["guofeng-xayah", "lv8-jazz", "lv9-miss-fortune", "separate"],
    ["guofeng-xayah", "lv9-jazz-nunu", "lv9-miss-fortune", "backup"],
    ["prodigy-baron", "95-lv9", "lv7", "separate"],
    ["bodyguard-renata", "lv8-edm-jax", "lv8-6-bodyguard", "backup"],
    ["bodyguard-renata", "lv9-jugg-jax", "lv8-edm-jax", "backup"],
    ["edm-zeri", "lv9-miss-fortune", "95-lv9", "backup"],
    ["edm-zeri", "lv9-jazz", "95-lv9", "backup"],
    ["ocean-graves", "lv8-ashe", "lv9-taliyah", "stage"],
    ["ocean-graves", "lv9-ocean-pyke", "lv9-taliyah", "backup"],
    ["true-damage-senna", "lv7-jazz", "lv7", "backup"],
    ["true-damage-senna", "lv8-heartsteel", "lv7", "backup"],
    ["true-damage-senna", "lv9-heartsteel-bard", "lv8-heartsteel", "backup"],
    ["ocean-zoe", "lv8-6-spellweaver", "lv8", "backup"],
    ["ocean-zoe", "lv6-4-spellweaver", "lv8-6-spellweaver", "backup"],
    ["ionic-prodigy-lux", "lv8", "lv8-prodigy", "backup"],
    ["ionic-prodigy-lux", "lv6", "lv8", "backup"],
    ["lifeguard-renekton", "lv8", "lv8-ashe", "backup"],
    ["lifeguard-renekton", "lv8-seraphine", "lv8", "backup"],
    ["lifeguard-renekton", "lv6-seraphine", "lv8-seraphine", "backup"],
    ["pentakill-kayle", "lv9-pyke-zeri", "lv8", "backup"],
    ["pentakill-kayle", "lv8-jugg-zeri", "lv9-pyke-zeri", "backup"],
    ["tango-twisted-fate", "95-lv9", "lv9-smeech-vlad", "backup"],
    ["tango-twisted-fate", "95-lv8", "95-lv9", "backup"],
    ["rider-annie", "lv8", "lv8-seven-ionic", "stage"],
    ["rider-annie", "lv8-five-ionic-ksante", "lv8-seven-ionic", "separate"],
    ["haymaker-sett", "lv8", "lv8-seven-heartsteel", "stage"],
    ["pentakill-kayle", "lv9-locke", "lv8-locke", "stage"],
    ["classical-jhin", "lv8-6-classical", "lv8", "backup"],
    ["rock-vayne", "lv10-nunu", "lv9-pyke", "backup"],
    ["heartsteel-aphelios", "lv9-nunu", "lv9-ez-nunu", "separate"],
    ["mosher-yasuo-yone", "lv8-four", "lv8", "stage"],
    ["juggernaut-trickshot-vayne", "lv8-pyke", "lv8", "stage"],
  ]) {
    const section = publication.sections.find(entry => entry.id === resolveGuideSectionId(slug));
    const teams = sectionTeams(section);
    const id = resolveBoardTeamId(section.id, child);
    const target = resolveBoardTeamId(section.id, parent);
    const systems = guideSystems(section, batch, season.id, patch, placement.minGames);
    const route = systems.find(system => system.boardIds.includes(target));
    // A nested backup returns to another backup. Only the default route is pinned on entry.
    const visible = guideSystemDisplay(systems, section.id, route?.folded ? section.primaryTeamId : target).ordered;
    assert.ok(route && teams.some(team => team.id === id) && id !== target, slug);
    const backup = foldedGuideBoards(section, teams).find(option => option.board.id === id);
    if (kind === "backup") {
      assert.equal(backup?.parent.id, target, slug);
      assert.ok(!visible.some(system => system.boardIds.includes(id)), slug);
      if (slug === "true-damage-senna" && child === "lv8-heartsteel") {
        const editing = guideSystemDisplay(systems, section.id, section.primaryTeamId, true);
        assert.ok(editing.ordered.some(system => system.teamId === id));
      }
    } else {
      assert.equal(backup, undefined, slug);
      assert.equal(route.boardIds.includes(id), kind === "stage", slug);
      assert.ok(visible.some(system => system.boardIds.includes(id)), slug);
      if (kind === "stage") {
        const stage = section.reroll.stages.find(stage => stage.teamId === id);
        assert.equal(stage?.boardRole, "stage", slug);
        assert.equal(stage?.parentTeamId, target, slug);
      }
    }
  }
});

test("Ashe keeps the level-eight board in the same system but outside regular level choices", () => {
  const { section, systems, boards } = guide(GUIDE_SECTION_IDS.oceanAshe);
  const primary = resolveBoardTeamId(section.id, "lv6-jazz");
  const id = resolveBoardTeamId(section.id, "lv8-zac-vi");
  const group = boards(systems.find(system => system.boardIds.includes(primary)));
  const option = foldedGuideBoards(section, group).find(item => item.board.id === id);
  assert.equal(option?.parent.id, primary);
  assert.ok(!guideSystemDisplayBoards(section, group, option.parent).some(board => board.id === id));
  assert.ok(guideSystemDisplayBoards(section, group, option.board).includes(option.board));
});

test("authored upgrades and swaps remain accessible within their route", () => {
  const briar = "3356f4a8-25be-44b1-a0bf-702e866cfa63";
  const baron9 = "0dd45d5d-496c-459b-9db2-8e05355bd6c2";
  const baron8 = "a56a62e0-a4de-4986-9917-7acfaab6c105";
  const baron10 = "cae04fb7-8a61-4ef2-8e86-b716e0b2fd13";
  const ashe = row("sample-block-0327", "0122", "海之歌艾希", 4.45);
  const batch = { ...family, rows: [...family.rows, ashe] };
  const cases = [
    ["0254", 1, id("0052"), [id("0050"), id("1109")], [[id("1109"), id("0050")]]],
    ["0243", 1, id("0074"), [briar, id("0087")], [[id("0087"), briar]]],
    ["0464", 1, id("0053"), [id("0039"), id("0114")], [[id("0114"), id("0039")]]],
    ["0327", 1, id("0054"), [id("0020"), id("0122")], [[id("0020"), id("0054")]]],
    ["0229", 2, baron9, [baron8, baron10], []],
    ["1004", 2, id("1122"), [id("1085")], []],
  ];
  for (const [suffix, count, entry, linked, swaps] of cases) {
    const { section, systems, boards } = guide("sample-block-" + suffix, batch);
    assert.equal(systems.length, count, section.title);
    const system = systems.find(system => system.teamId === entry);
    assert.ok(system, section.title);
    assert(linked.every(id => system.boardIds.includes(id)), section.title);
    assert.deepEqual(guideSameLevelSwaps(section, boards(system)).map(({ board, parent }) =>
      [board.id, parent.id]).sort(), swaps, section.title);
  }
  const lifeguard = guide("sample-block-0171", batch);
  const [main, fiveOcean] = lifeguard.systems;
  const zac = "d78a44d5-edd8-4481-8efb-35333087cd33";
  const zeri = "6e00b313-8db2-492c-b7da-b97f0f6dad44";
  assert.equal(lifeguard.systems.length, 2);
  assert.equal(main.teamId, zac);
  assert.equal(String(main.stat?.clusterId), "430003");
  assert.deepEqual([...main.boardIds].sort(), [id("0079"), zeri, zac]);
  assert.deepEqual([...fiveOcean.boardIds].sort(), [id("0002"), id("0032"), id("0100")]);
  assert.match(fiveOcean.title, /五海/);
  assert.equal(fiveOcean.stat, undefined);
  assert.deepEqual(guideSameLevelSwaps(lifeguard.section, lifeguard.boards(fiveOcean))
    .map(({ board, parent }) => [board.id, parent.id]), [[id("0100"), id("0002")]]);

  const asheSystems = guide(ashe.sectionId, batch).systems;
  assert.equal(asheSystems[0].stat, ashe);
  const zoeSystems = guide("sample-block-1004", batch).systems;
  assert(zoeSystems.find(system => system.teamId === id("1126"))?.boardIds.includes(id("1094")));

  const baron = guide("sample-block-0229", batch);
  const baronRoute = baron.boards(baron.systems.find(system => system.teamId === baron9));
  for (const current of baronRoute) {
    const displayed = guideSystemDisplayBoards(baron.section, baronRoute, current);
    assert.deepEqual(displayed.map(board => board.id).sort(), [baron8, baron9, baron10].sort());
  }
});

test("Viego keeps the six-Slayer board at level seven when moving to and from the Garen upgrade", () => {
  const { section, systems, boards } = guide("sample-block-0243");
  const system = systems.find(entry => entry.teamId === id("0074"));
  assert.ok(system);
  const routeBoards = boards(system);
  const seven = routeBoards.find(board => board.id === id("0074"));
  const eight = routeBoards.find(board => board.id === section.primaryTeamId);
  const legacySeven = routeBoards.find(board => board.id === id("0041"));
  assert.ok(seven && eight && legacySeven);

  const roster = board => board.pieces.map(piece => piece.unitId).sort();
  assert.deepEqual(roster(seven), ["amumu", "briar", "camille", "kayn", "viego", "yasuo", "yone"]);
  assert.deepEqual(roster(eight), [...roster(seven), "garen"].sort());

  for (const selected of [seven, eight]) {
    const displayed = guideSystemDisplayBoards(section, routeBoards, selected);
    const authored = guideRoute(section, sectionTeams(section), selected);
    const phases = guideSystemPhases(displayed, seven, selected, authored.phases);
    assert.deepEqual(phases.map(step => [step.label, step.team.id]), [
      ["7级六舞者", seven.id],
      ["8级补盖伦", eight.id],
    ]);
  }

  const oldLink = guideSystemDisplayBoards(section, routeBoards, legacySeven);
  assert(oldLink.includes(legacySeven));
  assert(!oldLink.includes(seven));
});

test("Kennen keeps Seraphine and Vi as the main route and never borrows Bodyguard stats for True Damage", () => {
  const { section, systems } = guide("sample-block-0064");
  const board = slug => resolveBoardTeamId(section.id, slug);
  const main = systems.find(system => system.boardIds.includes(board("lv8-vi")));
  assert.equal(section.primaryTeamId, board("lv8-vi"));
  assert.equal(main.teamId, section.primaryTeamId);
  assert.deepEqual([...main.boardIds].sort(), ["lv7-seraphine", "lv8-vi", "lv9-zeri"].map(board).sort());
  assert.equal(main.stat.clusterId, "431003");
  assert.equal(main.stat.heroAugment, true);
  const trueDamage = systems.find(system => system.boardIds.includes(board("lv8")));
  assert.equal(trueDamage.teamId, board("lv5"));
  assert.equal(trueDamage.stat, undefined);
  assert.ok(systems.some(system => system.boardIds.includes(board("lv8-6-bodyguard")) && system.stat));
  for (const file of ["guide-family-map", "guide-family-stats"]) {
    for (const row of read(file).rows.filter(row => row.sectionId === section.id)) {
      if (row.teamId !== board("lv8-6-bodyguard")) continue;
      assert.ok(!row.sharedTeamIds?.includes(board("lv8")));
    }
  }
});

test("K/DA Seraphine shows each stage once while an existing legacy link still selects its board", () => {
  const section = publication.sections.find(entry => entry.id === "sample-block-0367");
  assert.ok(section);
  const { systems, boards } = guide(section.id);
  const system = systems.find(entry => entry.boardIds.includes(id("0033")));
  assert.ok(system);
  const allBoards = boards(system);
  const current = allBoards.find(board => board.id === id("0086"));
  const early = allBoards.find(board => board.id === id("0033"));
  assert.ok(current && early);
  const displayed = guideSystemDisplayBoards(section, allBoards, current);
  assert(!displayed.some(board => [id("0033"), id("0115")].includes(board.id)));
  assert(displayed.some(board => board.id === id("0055")));
  const phases = guideSystemPhases(displayed, current, current, []);
  assert.equal(phases.filter(({ team }) => usedPopulation(team.pieces) === 5).length, 1);

  const viewedByLegacyLink = guideSystemDisplayBoards(section, allBoards, early);
  assert(viewedByLegacyLink.includes(early));
  assert(!viewedByLegacyLink.includes(current));
  assert.equal(guideSystemPhases(viewedByLegacyLink, current, early, [])[0].team.id, early.id);
});

test("only current reviewed stats with proper percentages can rank a system", () => {
  const { systems: stale } = guide(oceanGraves, { ...family, build: "stale" });
  assert(stale.every(system => !system.stat));
  const { systems: juggernaut } = guide(GUIDE_SECTION_IDS.juggernautGraves, { ...family, build: "stale" });
  assert(juggernaut.find(system => system.teamId === id("1261")).boardIds.includes(id("1262")));

  const rolling = { ...family, spansBuilds: true };
  assert(guide(oceanGraves, rolling).systems.every(system => !system.stat));
  assert.equal(guide(oceanGraves, rolling, "19.1c").systems[0].stat.name, "七海洋扎克男枪");

  for (const rate of [NaN, -0.2, 1.01, 0.7]) {
    const malformed = { ...family, rows: [{ ...family.rows[0], winRate: rate }, ...family.rows.slice(1)] };
    assert.equal(guide(oceanGraves, malformed).systems[0].stat.name, "五海洋三离子男枪");
  }
});

test("live launch displays qualified ranked evidence as it arrives and preserves authored boards", () => {
  const section = publication.sections.find(entry => entry.id === oceanGraves);
  const edition = "s19-live-19.1.1.7100001";
  const live = { seasonId: "s19-live", label: "19.1", build: "7100001",
    effectiveAt: "2026-12-02T15:00:00Z", launchTransition: true };
  const current = {
    ...family, seasonId: edition, queue: "1100", patch: "19.1", build: live.build,
    updatedAt: "2026-12-02T17:00:00Z", rows: [family.rows[0], { ...family.rows[1], games: 99 }],
  };
  const readSystems = batch => guideSystems(section, batch, edition, live, placement.minGames);
  const empty = readSystems({ ...current, rows: [] });
  const ready = readSystems(current);
  assert.equal(ready.find(system => system.teamId === id("0075"))?.stat?.mean, 4.15);
  assert.equal(ready.find(system => system.teamId === id("1261"))?.stat, undefined);
  for (const batch of [
    { ...current, queue: "PBE" },
    { ...current, build: "7100000" },
    { ...current, updatedAt: "2026-12-02T14:59:00Z" },
    { ...current, spansBuilds: true },
  ]) assert.deepEqual(readSystems(batch), empty);
  assert.deepEqual(new Set(empty.flatMap(system => system.boardIds)), new Set(sectionTeams(section).map(team => team.id)));
});

test("a count-only cluster cannot claim another board or supply its preferred landing", () => {
  const small = row(oceanGraves, "0030", "小样本", 1.5, {
    games: 12, landingTeamId: id("0075"), sharedTeamIds: [id("0075"), id("0119")],
  });
  const swapSample = row(oceanGraves, "0119", "八级换卡", 1.5, { games: 8 });
  const { systems } = guide(oceanGraves, { ...family, smallSamples: [small, swapSample] });
  const cluster = systems.find(system => system.teamId === id("0030"));
  assert.deepEqual(cluster.boardIds, [id("0030")]);
  assert.equal(cluster.stat, undefined);
  assert(!systems.some(system => system.teamId === id("0119")));
  assert(!systems.some(system => system.teamId === id("1261")));
  assert.equal(systems[0].teamId, id("0075"));
});

test("the seven-level Senna swap keeps both small samples alongside the eight- and nine-level rows", () => {
  const { section, systems, boards } = guide("true-damage-senna");
  const lv7 = resolveBoardTeamId(section.id, "lv7");
  const lv7Leona = resolveBoardTeamId(section.id, "lv7-leona");
  const system = systems.find(system => system.boardIds.includes(lv7));
  const branch = boards(system);
  const current = branch.find(board => board.id === lv7);
  const displayed = guideSystemDisplayBoards(section, branch, current);
  const [swap] = guideSameLevelSwaps(section, displayed);
  assert.deepEqual([swap.parent.id, swap.board.id], [lv7, lv7Leona]);
  const sizes = new Map([[lv7, 10], [lv7Leona, 14]]);
  const rows = guidePromotionRows(displayed, board => {
    const games = sizes.get(board.id);
    return games && { population: 7, games, mean: 4, topFourRate: 1, url: metatft };
  }, placement, { sameLevelBoardIds: new Set(sizes.keys()) });
  assert.deepEqual(rows.map(row => row.level), [9, 8, 7, 7]);
  assert.deepEqual(rows.filter(row => row.level === 7).map(row => [row.board.id, row.mean, row.stat.sample]),
    [[lv7, undefined, "10场 · 少量样本"], [lv7Leona, undefined, "14场 · 少量样本"]]);
});

test("fixed-board comparisons show rates from 50 games without promoting small samples", () => {
  const { systems, boards } = guide(GUIDE_SECTION_IDS.jazzJinx);
  const three = boards(systems[0]);
  const fixedSample = { population: 9, roster: ["zeri"], url: "https://www.metatft.com/explorer?tab=comps", games: 10,
    placementCounts: [0, 0, 0, 2, 0, 4, 2, 2], date: "2026-11-27", patch: "19.1c", window: "3天" };
  const summarize = sample => guidePromotionRows(three, board => board.id === id("1251") ? sample : undefined, placement)
    .find(row => row.board.id === id("1251"))?.stat;
  assert.deepEqual(summarize(fixedSample), { mean: "—", tone: "limited", sample: "10场 · 少量样本" });
  const at = games => ({ ...fixedSample, games, placementCounts: [0, 0, 0, games, 0, 0, 0, 0] });
  assert.deepEqual(summarize(at(49)), { mean: "—", tone: "limited", sample: "49场 · 少量样本" });
  for (const n of [50, 99]) {
    assert.deepEqual(summarize(at(n)), { mean: "4.00", tone: "limited", sample: `前四 100% · ${n}场 · 少量样本` });
  }
  assert.deepEqual(summarize(at(100)), { mean: "4.00", tone: "middle", sample: "前四 100% · 100场" });
  const large = { ...fixedSample, games: 3483, placementCounts: [0, 0, 0, 3483, 0, 0, 0, 0] };
  assert.deepEqual(summarize(large), { mean: "4.00", tone: "middle", sample: "前四 100% · 3.5K场" });
  assert.equal(guidePromotionRows(three, () => at(50), placement).every(row => row.games === 50 && row.mean === 4), true);
  // Core/lineup records are rejected from fixed promotion rows
  assert.deepEqual(summarize({ ...fixedSample, url: "https://www.metatft.com/explorer?tab=units", conditions: { kind: "core" } }),
    { mean: "—", tone: "limited", sample: "暂无数据" });
  assert.equal(guidePromotionRows(three, () => undefined, placement).some(row => row.mean !== undefined), false);
  const tiny = { ...fixedSample, games: 2, placementCounts: [1, 0, 0, 0, 0, 0, 0, 1] };
  assert.deepEqual(summarize(tiny), { mean: "—", tone: "limited", sample: "2场 · 少量样本" });
  const verifiedEmpty = { ...fixedSample, games: 0, placementCounts: Array(8).fill(0) };
  assert.deepEqual(summarize(verifiedEmpty), { mean: "—", tone: "limited", sample: "0场" });
  const rows = sample => guidePromotionRows(three, () => sample, placement);
  assert.equal(rows(fixedSample)[0].scope, undefined);
  assert.equal(rows(fixedSample)[0].basis, "固定结算");
  assert.equal(rows({ ...fixedSample, conditions: { kind: "full", augmentId: "Lifeguard on Duty" } })[0].scope, "实选强化");
  const augment = { ...at(51), mean: 7.2, topFourRate: 0.1, referencesAugment: "He's Electric" };
  assert.equal(summarize({ ...augment, games: 50 }).mean, "—");
  assert.deepEqual(summarize(augment), { mean: "7.20", tone: "limited", sample: "51场 · 少量样本" });
  const noted = { ...fixedSample, sampleNote: "已排除 3★ 救生员鳄鱼赌狗（仅计 2★ 鳄鱼 + 2★ 男枪）" };
  assert.equal(guidePromotionRows(three, board => board.id === id("1251") ? noted : undefined, placement)
    .find(row => row.board.id === id("1251"))?.note, noted.sampleNote);
  const promoCore = {
    ...fixedSample, url: "https://www.metatft.com/explorer?tab=units&level=9", games: 3500, mean: 3.44, topFourRate: 0.729,
    promotionCore: true, detailOnly: true, sampleScope: "9级核心分层",
    conditions: { kind: "core", teamId: id("1251"), population: 9, coreRoster: ["jinx"] },
  };
  const promoRow = guidePromotionRows(three, board => board.id === id("1251") ? promoCore : undefined, placement)
    .find(row => row.board.id === id("1251"));
  assert.deepEqual(promoRow?.stat, { mean: "3.44", tone: "strong", sample: "前四 72.9% · 3.5K场" });
  assert.equal(promoRow?.games, 3500);
  assert.equal(promoRow?.sampleUrl, promoCore.url);
  assert.deepEqual(summarize({ ...promoCore, detailOnly: false }), { mean: "—", tone: "limited", sample: "暂无数据" });
  assert.match(promoRow?.source ?? "", /^核心分层 · /);
  assert.equal(promoRow?.basis, "核心分层");
});

test("same-level Kai comparisons select a shared fixed roster cohort over mixed fixed and core results", () => {
  const { section } = guide("sample-block-0275");
  const originalId = resolveBoardTeamId(section.id, "lv9");
  const lockeId = resolveBoardTeamId(section.id, "lv9-kayle-locke");
  const teams = sectionTeams(section);
  const original = teams.find(team => team.id === originalId);
  const locke = teams.find(team => team.id === lockeId);
  assert(original && locke);
  const batch = read("guide-placement");
  const sample = (teamId, promotionCore, games, mean) => ({
    ...batch.records.find(record => record.conditions?.teamId === teamId && !record.sourcePeriod &&
      (promotionCore ? record.promotionCore : record.conditions.kind === "full")),
    games, mean, patch: batch.patch, window: batch.window,
  });
  const fixedOriginal = sample(originalId, false, 2833, 3.51);
  const fixedLocke = sample(lockeId, false, 412, 3.15);
  const coreOriginal = sample(originalId, true, 3500, 3.44);
  const rows = guidePromotionRows([original, locke], team => team === original
    ? [coreOriginal, fixedOriginal] : [fixedLocke], placement);
  assert.deepEqual(rows.map(row => [row.board.id, row.games, row.mean, row.sampleUrl]), [
    [locke.id, 412, 3.15, fixedLocke.url],
    [original.id, 2833, 3.51, fixedOriginal.url],
  ]);
});

test("same-level comparisons retain editorial order for mismatched filters, windows, history and small samples", () => {
  const { systems, boards } = guide(jazzJinx);
  const atNine = boards(systems[0]).filter(board => usedPopulation(board.pieces) === 9);
  assert.equal(atNine.length, 2);
  const [first, second] = atNine;
  const fixed = { population: 9, games: 350, mean: 4.6, patch: "PBE 19.1c", window: "最近三天",
    url: "https://www.metatft.com/explorer?tab=comps&level=9&unit=DA_Jinx19-1&days=3&queue=PBE" };
  const better = { ...fixed, mean: 2.5,
    url: "https://www.metatft.com/explorer?queue=PBE&unit=DA_Smeech19-1&level=9&days=3&tab=comps" };
  const compare = sample => guidePromotionRows([first, second], board => board === first ? fixed : sample, placement);
  assert.deepEqual(compare(better).map(row => row.board.id), [second.id, first.id]);
  for (const sample of [
    { ...better, url: better.url.replace("DA_Smeech19-1", "DA_Smeech19-1_2") },
    { ...better, url: better.url + "&unit=%21DA_Draven19-1" },
    { ...better, url: better.url + "&trait=DA_Jazz19_2" },
    { ...better, url: better.url.replace("queue=PBE", "queue=1100") },
    { ...better, url: better.url.replace("days=3", "days=2") },
    { ...better, build: "different", windowHours: 6 },
    { ...better, conditions: { kind: "full", units: [{ unitId: "smeech", stars: 2 }] } },
    { ...better, queryParts: [{ url: better.url, excludeUrl: fixed.url }] },
    { ...better, sourcePeriod: { patch: "PBE 19.1b", window: "历史" } },
    { ...better, games: 51 },
    { ...better, url: better.url.replace("tab=comps", "tab=units"), promotionCore: true, detailOnly: true,
      conditions: { kind: "core", population: 9, coreRoster: ["smeech"] } },
  ]) {
    assert.deepEqual(compare(sample).map(row => row.board.id), [first.id, second.id]);
    assert.equal(compare(sample)[1].mean, 2.5);
  }
});

test("header core fallback stays on >=100-game full-population core samples and rejects fixed single-level or stale records", () => {
  const { systems, boards } = guide(GUIDE_SECTION_IDS.jazzJinx);
  const [lv8, lv9] = boards(systems[0]);
  const coreSample = { population: 8, roster: ["jinx"], url: "https://www.metatft.com/explorer?tab=units", games: 630,
    mean: 4.15, topFourRate: 0.567, winRate: 0.14, placementCounts: [88, 90, 90, 89, 80, 70, 63, 60], date: "2026-11-28",
    patch: "19.1c", window: "近 3 天", conditions: { kind: "core", teamId: lv8.id, coreRoster: ["jinx"] } };
  const fixedLv9 = { ...coreSample, population: 9, games: 167, mean: 2.88, url: "https://www.metatft.com/explorer?tab=comps&level=9",
    conditions: { kind: "fixed", teamId: lv9.id, population: 9 } };
  // Viewing lv9 shares the system's lv8 core sample and never leaks fixed lv9 mean (2.88) to the header
  assert.equal(guideHeaderCoreSample([lv9, lv8], board => board.id === lv9.id ? fixedLv9 : coreSample, 100)?.mean, 4.15);
  // Legacy units queries can limit the finishing level without being labelled as promotion samples.
  const levelQuery = coreSample.url + "&level=8";
  for (const scoped of [
    { ...coreSample, conditions: { ...coreSample.conditions, population: 8 } },
    { ...coreSample, url: levelQuery, conditions: undefined },
    { ...coreSample, queryParts: [{ url: levelQuery }] },
  ]) {
    assert.equal(guideHeaderCoreSample([lv8], () => scoped, 100), undefined);
    assert.equal(guideHeaderCoreSample([lv8, lv9], board => board === lv8 ? scoped : coreSample, 100), coreSample);
  }
  const lineup = { ...coreSample, conditions: undefined };
  assert.equal(guideHeaderCoreSample([lv8], () => lineup, 100), lineup);
  // Small (<100), promotionCore single-level, or historical sourcePeriod records never leak into the header
  assert.equal(guideHeaderCoreSample([lv8], () => ({ ...coreSample, games: 32 }), 100), undefined);
  assert.equal(guideHeaderCoreSample([lv8], () => ({ ...coreSample, promotionCore: true }), 100), undefined);
  assert.equal(guideHeaderCoreSample([lv8], () => ({ ...coreSample, sourcePeriod: { patch: "19.1b", window: "历史" } }), 100), undefined);
});

test("史特多保留同级解锁盘入口，结算只对照九级成型与十级泽丽", () => {
  const section = publication.sections.find(section => section.id === "smeech-tf-mundo");
  const teams = sectionTeams(section);
  const [setup, main, upper] = ["lv9-unlock", "lv9", "lv10-zeri"].map(slug => resolveBoardTeamId(section.id, slug));
  const entry = guideMainTeam(section, teams);
  assert.equal(entry.id, main);
  for (const selected of teams) {
    const steps = guideSystemPhases(teams, entry, selected, [], section);
    assert.deepEqual(steps.map(step => step.team.id), [setup, main, upper]);
  }
  assert.deepEqual(guidePromotionRows(teams, () => undefined, placement, { section }).map(row => row.board.id), [upper, main]);
});

test("only reviewed substitutes with their original primary and both choices fold", () => {
  const section = publication.sections.find(s => s.id === choreographerDravenViego);
  const boards = sectionTeams(section);
  const { parent, alternatives } = guideSubstitutions(section, boards);
  assert.equal(parent.id, resolveBoardTeamId(section.id, "lv8-twisted-fate"));
  assert.deepEqual(alternatives.map(board => board.id).sort(),
    ["lv8-kaisa", "lv8-garen"].map(slug => resolveBoardTeamId(section.id, slug)).sort());
  assert.equal(guideSubstitutions(section, alternatives), undefined);
  assert.equal(guideSubstitutions(section, [parent, alternatives[0]]), undefined);
  assert.equal(guideSubstitutions({ ...section, ownerPrimaryTeamId: alternatives[1].id }, boards), undefined);
  assert.equal(guideSubstitutions(section, boards.map(board =>
    board === alternatives[0] ? { ...board, ownerNotes: "站主选择" } : board)), undefined);
  const jhin = publication.sections.find(s => s.id === classicalJhin);
  const extra = sectionTeams(jhin).filter(board => optionalGuideStage(jhin, board));
  assert.deepEqual(extra.map(board => board.id), [resolveBoardTeamId(jhin.id, "lv10-jazz-mf")]);
  assert.ok(!optionalGuideStage(jhin, { ...extra[0], pilotApplied: { version: 1 } }));
});
