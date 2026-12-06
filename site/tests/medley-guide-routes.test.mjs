import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { buildMedleyFits } from "../domain/medley-fit.ts";

// Give the existing guide-family imports the resolution Next provides.
const resolver = registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); } catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith("./")) throw error;
      return nextResolve(specifier + ".ts", context);
    }
  },
});
const { medleyCatalogVerification, medleyGuideRoutes } = await import("../domain/medley-guide-routes.ts");
const { currentWearerSnapshot } = await import("../domain/gear-wearer.ts");
resolver.deregister();

const season = { id: "s19-pbe", units: [], items: [], traits: [] };
const pieces = count => Array.from({ length: count }, (_, position) => ({ unitId: "unit-" + position, position, items: [] }));
const team = (id, count) => ({ id, name: id, pieces: pieces(count) });
const section = teams => ({ id: "guide", title: "实盘路线", category: "慢搜阵容", blocks: [], kind: "guide",
  primaryTeamId: teams[0].id, teams });

test("S19 ranked and PBE reuse the verified medley groups with edition-specific guides and gear evidence", () => {
  const readData = name => JSON.parse(readFileSync(new URL("../data/" + name, import.meta.url), "utf8"));
  const catalog = readData("medley-groups.json");
  const current = readData("season.json");
  const { sections, season: publicationSeason } = readData("public-preview.json");
  const patch = readData("current-patch.json");
  const gearEvidence = readData("medley-gear-evidence.json");
  assert.equal(catalog.groups.length, 40);
  assert.deepEqual(medleyCatalogVerification(catalog, "s19-live-19.1.0.6072346"), catalog.rankedVerification);
  assert.deepEqual(medleyCatalogVerification(catalog, "s19-live-19.2"), catalog.rankedVerification);
  assert.equal(medleyCatalogVerification(catalog, "s19-pbe-19.2").checkedOn, catalog.checkedOn);
  assert.equal(medleyCatalogVerification(catalog, "s20-live-20.1"), undefined);
  assert.equal(medleyCatalogVerification({ ...catalog, rankedVerification: undefined }, "s19-live"), undefined);

  if (patch.seasonId !== "s19-live") return;
  const pbeOnly = { ...section([team("archive-board", 8)]), id: "pbe-only", gameData: { ...current, id: "s19-pbe" } };
  const routes = medleyGuideRoutes([...sections, pbeOnly], publicationSeason, current);
  assert.ok(routes.every(route => route.sectionId !== "pbe-only"));
  const version = patch.metaTftPatch.patch + (patch.metaTftPatch.bPatch ?? "");
  assert.equal(currentWearerSnapshot({ version: `S19 PBE ${version}`, updatedAt: patch.effectiveAt }, patch), false);
  const evidence = currentWearerSnapshot(gearEvidence, patch) ? gearEvidence.rows : [];
  const fits = buildMedleyFits(catalog.groups, routes, current.units, current.items, catalog.fixedUnit, 5, evidence);
  assert.ok(fits[28].length > 0 && fits[28].length <= 5);
  if (!evidence.length) assert.ok(fits[28].every(fit => !fit.handoff?.evidence?.length));
});

test("medley only compares stages with their authored terminal board", () => {
  const main = team("main", 8), second = { ...team("parallel", 8), boardRole: "variant" };
  const early = team("main-stage", 6), side = team("parallel-stage", 5);
  const guide = { ...section([main, second, early, side]), stageTeamIds: [early.id, side.id], reroll: {
    added: [], corrected: [], advice: {}, stages: [
      { teamId: early.id, name: "6级追三", parentTeamId: main.id },
      { teamId: side.id, name: "5级追三", parentTeamId: second.id },
    ],
  } };
  const routes = medleyGuideRoutes([guide], season, season);
  assert.deepEqual(routes.filter(route => route.stageHref).map(route => [route.teamId, route.stageHref]), [
    ["main", "/guides/guide?team=main-stage"],
    ["parallel", "/guides/guide?team=parallel-stage"],
  ]);
});

test("an embedded midgame board links to its exact stage and conditional or out-of-season guides are omitted", () => {
  const final = { ...team("final", 8), stages: { mid: { pieces: pieces(6) } } };
  const regular = section([final]);
  const gated = { ...section([{ ...final, conditions: [{ kind: "required", augmentId: "special" }] }]), id: "gated" };
  const old = { ...regular, id: "old", gameData: { ...season, id: "s18-live" } };
  const routes = medleyGuideRoutes([regular, gated, old], season, season);
  assert.equal(routes.length, 2);
  assert.equal(routes[0].stageHref, "/guides/guide?team=final&stage=mid");
  assert.equal(routes[0].opening.length, 6);
  assert.equal(routes[0].final.length, 8);
  assert.equal(routes[1].stageHref, undefined);
  assert.deepEqual(routes[1].opening, []);
});

test("current-build gear evidence checks Gnar to Kai’Sa, Shojin Zoe and ninth-level Vi", () => {
  const readData = name => JSON.parse(readFileSync(new URL("../data/" + name, import.meta.url), "utf8"));
  const { sections, season: publicationSeason } = readData("public-preview.json");
  const current = readData("season.json");
  const { groups } = readData("medley-groups.json");
  const gearEvidence = readData("medley-gear-evidence.json");
  const archivedPbePatch = {
    seasonId: "s19-pbe", metaTftPatch: { patch: "19.2", bPatch: "" }, effectiveAt: "2026-12-01T19:46:31Z",
  };
  const patch = gearEvidence.version === "S19 PBE 19.2" ? archivedPbePatch : readData("current-patch.json");
  assert.ok(currentWearerSnapshot(gearEvidence, patch));
  const otherQueue = patch.seasonId === "s19-pbe" ? "s19-live" : "s19-pbe";
  assert.equal(currentWearerSnapshot(gearEvidence, { ...patch, seasonId: otherQueue }), false);
  const afterSample = new Date(Date.parse(gearEvidence.updatedAt) + 1).toISOString();
  assert.equal(currentWearerSnapshot(gearEvidence, { ...patch, effectiveAt: afterSample }), false);
  const routes = medleyGuideRoutes(sections, publicationSeason, current);
  const fits = buildMedleyFits(groups, routes, current.units, current.items, "sona", 5, gearEvidence.rows);
  const renata = fits[18].find(fit => fit.finalHref === "/guides/bodyguard-renata?team=lv9-6-bodyguard");
  assert.equal(renata.score, 3);
  assert.deepEqual(renata.finalIds, ["lillia", "renata-glasc", "vi"]);
  assert.deepEqual(renata.lateIds, ["vi"]);
  assert.equal(renata.stageHref, "/guides/bodyguard-renata?team=lv8-6-bodyguard");
  const gnar = fits[28].find(fit => fit.handoff?.fromId === "gnar");
  assert.equal(gnar.handoff.toId, "kai-sa");
  assert.equal(gnar.handoff.source, "guide");
  const sampleSupports = (unitId, stars, itemId) => {
    const sample = gearEvidence.rows.find(row => row.unitId === unitId && row.stars === stars && row.itemId === itemId);
    assert.ok(sample, `Missing current-build equipment query for ${unitId} ${itemId}`);
    return sample.equipped.games >= 100 && sample.alternatives.games >= 100 &&
      Number((sample.equipped.mean - sample.alternatives.mean).toFixed(6)) < 0.1;
  };
  assert.equal(gnar.handoff.itemIds.includes("TFT_Item_RunaansHurricane"),
    sampleSupports("kai-sa", 3, "TFT_Item_RunaansHurricane"));
  const opening = routes.find(route => route.guideOpening && route.stageHref === gnar.stageHref && route.finalHref === gnar.finalHref);
  assert.ok(!opening.opening.find(piece => piece.unitId === "kai-sa").items.includes("TFT_Item_GuinsoosRageblade"));
  const zoeRoute = routes.find(route => route.finalHref === "/guides/ocean-zoe?team=lv9" &&
    route.stageHref === "/guides/ocean-zoe?team=lv6-4-spellweaver");
  assert.ok(zoeRoute);
  const [zoe] = buildMedleyFits(groups, [zoeRoute], current.units, current.items, "sona", 5, gearEvidence.rows)[13];
  assert.equal(Boolean(zoe?.handoff?.itemIds.includes("TFT_Item_SpearOfShojin")),
    sampleSupports("zoe", 3, "TFT_Item_SpearOfShojin"));
  assert.equal(renata.finalBoard.length, 9);
  assert.ok(fits[23].length <= 5 && fits[23].length >= 3);
});

test("newly added, edited, or removed S19 guides automatically recompute medley fits without manual mapping", () => {
  const readData = name => JSON.parse(readFileSync(new URL("../data/" + name, import.meta.url), "utf8"));
  const current = readData("season.json");
  const { groups } = readData("medley-groups.json");
  const evidence = [{
    unitId: "renata-glasc",
    stars: 3,
    itemId: "TFT_Item_SpearOfShojin",
    equipped: { games: 200, mean: 3.5 },
    alternatives: { games: 200, mean: 3.6 },
  }];

  const newGuide = {
    id: "new-s19-guide",
    title: "新上架测试阵容",
    category: "84运营",
    kind: "guide",
    blocks: [],
    primaryTeamId: "new-final",
    teams: [{
      id: "new-final",
      name: "新上架测试阵容",
      pieces: [
        { unitId: "lillia", position: 0, items: [] },
        { unitId: "renata-glasc", position: 1, stars: 3, items: ["TFT_Item_SpearOfShojin"] },
        { unitId: "vi", position: 2, items: [] },
        { unitId: "leona", position: 3, items: [] },
        { unitId: "k-sante", position: 4, items: [] },
        { unitId: "viego", position: 5, items: [] },
        { unitId: "nasus", position: 6, items: [] },
        { unitId: "jax", position: 7, items: [] },
      ],
      stages: {
        mid: {
          pieces: [
            { unitId: "lillia", position: 0, items: [] },
            { unitId: "renata-glasc", position: 1, stars: 3, items: ["TFT_Item_SpearOfShojin"] },
            { unitId: "sett", position: 2, items: [] },
            { unitId: "nasus", position: 3, items: [] },
            { unitId: "jax", position: 4, items: [] },
          ],
        },
      },
    }],
  };

  // The new guide picks up Renata item evidence without a route override.
  const recalculate = (sections, samples = evidence) =>
    buildMedleyFits(groups, medleyGuideRoutes(sections, current, current), current.units, current.items, "sona", 5, samples);
  const addedFits = recalculate([newGuide]);
  const added = addedFits[18].find(fit => fit.sectionId === "new-s19-guide");
  assert.ok(added);
  assert.equal(added.score, 3);
  assert.equal(added.handoff?.fromId, "renata-glasc");
  assert.equal(added.finalBoard.length, 8);
  assert.equal(recalculate([newGuide], [])[18].find(fit => fit.sectionId === "new-s19-guide").score, 2);

  // 2. Edited guide (removed Vi from final) -> recomputed score drops and Vi disappears from finalBoard
  const editedGuide = structuredClone(newGuide);
  editedGuide.teams[0].pieces = editedGuide.teams[0].pieces.filter(p => p.unitId !== "vi");
  const editedFits = recalculate([editedGuide]);
  const edited = editedFits[18].find(fit => fit.sectionId === "new-s19-guide");
  assert.equal(edited.score, 1);
  assert.ok(!edited.finalBoard.some(p => p.unitId === "vi"));

  // 3. Removed guide -> disappears cleanly
  const removedFits = recalculate([]);
  assert.deepEqual(removedFits[18], []);
});
