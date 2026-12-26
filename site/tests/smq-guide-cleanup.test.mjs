import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { sectionTeams } from "../domain/document-flow.ts";
import { guidePlaystyle, guideRollLevel, guideSectionWithCurrentNames, readingNotes } from "../domain/guide-reading.ts";
import { resolveBoardTeamId } from "../domain/guide-slugs.ts";
import { legacyGuideDestination } from "../domain/legacy-guide-redirects.ts";
import { rerollEntryTeamId } from "../domain/reroll-stages.ts";
import { switchAlternate, traitCounts, traitGroup, usedPopulation } from "../domain/team.ts";
import { findPlacement } from "../domain/guide-placement.ts";
import { guideFamilyBoardIds, guideFamilyRows, homeRecommendationEligible } from "../domain/guide-family-stats.ts";
import { refreshWebDetails } from "../server/guide-details.ts";
import { migrateS19GuideSnapshot } from "../server/s19-guide-cleanup.ts";

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const preview = json("../data/public-preview.json");
const guide = suffix => preview.sections.find(s => s.id === "sample-block-" + suffix);
const board = (s, suffix) => sectionTeams(s).find(t => t.id.endsWith(suffix));
const active = pieces => traitCounts(pieces, preview.season.units, preview.season.traits, preview.season.items)
  .filter(trait => traitGroup(trait) === "已开常规");
const add = (team, unitId) => [...team.pieces, { unitId, stars: 1, items: [] }];

test("the published Smeech routes reach nine non-unique traits with the original carries and tanks", () => {
  const jhin = guide("0051"), five = guide("0275"), jinx = guide("1110");
  assert.equal(jhin.primaryTeamId, board(jhin, "0059").id);
  const locke = board(five, resolveBoardTeamId(five.id, "lv9-kayle-locke"));
  const camille = board(five, "0082");
  assert.equal(five.primaryTeamId, locke.id);
  assert.equal(five.team.id, locke.id);
  assert.equal(resolveBoardTeamId(five.id, "lv9"), camille.id);
  assert.ok(locke.pieces.some(piece => piece.unitId === "locke"));
  assert.ok(camille.pieces.some(piece => piece.unitId === "camille"));
  assert.deepEqual([...five.unlockExample.lineups[0].unitIds].sort(), camille.pieces.map(piece => piece.unitId).sort());
  assert.equal(five.category, "高费阵容");
  assert.equal(guideSectionWithCurrentNames(five).title, "爵士乐天使史密奇");
  assert.equal(jhin.teams.length, 7);
  assert.equal(five.teams.length, 3);
  assert.equal(active(board(jhin, "0059").pieces).length, 8);
  assert.equal(active(add(board(jhin, "0059"), "senna")).length, 9);
  for (const id of ["0034", "0083"]) {
    const unlock = board(jhin, id);
    assert.equal(active(unlock.pieces).length, 9);
    assert.deepEqual(unlock.pieces.map(p => p.unitId).sort(), add(board(jhin, "0059"), "miss-fortune").map(p => p.unitId).sort());
  }
  assert.equal(active(board(jhin, "1138").pieces).find(t => t.id === "jazz").level, 3);
  assert.equal(active(board(five, "0014").pieces).length, 8);
  for (const unit of ["kayn", "sett", "k-sante"]) assert.equal(active(add(board(five, "0014"), unit)).length, 9);
  assert.equal(active(camille.pieces).length, 9);
  assert.equal(active(locke.pieces).find(trait => trait.id === "swiftstriker").level, 3);
  const notes = readingNotes(guideSectionWithCurrentNames(five), five.team, preview.season);
  assert.deepEqual(notes.roles.find(role => role.label === "主C").units, ["kayle"]);
  const swapNotes = readingNotes(guideSectionWithCurrentNames(five), camille, preview.season);
  assert.deepEqual(swapNotes.roles.find(role => role.label === "主C").units, ["smeech"]);
  assert.equal(active(board(jinx, "1252").pieces).length, 9);
});

test("Jazz Zeri unlocks Smeech with both stacked substitutes and retains the original main board", () => {
  const section = guide("0235");
  const final = board(section, "1275");
  const smeech = final.pieces.find(piece => piece.unitId === "smeech");
  const nunu = final.pieces.find(piece => piece.unitId === "nunu-willump");
  assert.equal(smeech.alternate.unitId, "mel");
  assert.equal(nunu.alternate.unitId, "swain");
  const from = switchAlternate(switchAlternate(final.pieces, smeech.instanceId), nunu.instanceId);
  assert.equal(usedPopulation(from), 9);
  assert.ok(from.every(piece => piece.unitId !== "smeech"));
  assert.deepEqual(active(from).map(trait => trait.id).sort(), [
    "arcanist", "bodyguard", "frontman", "heartsteel", "jazz", "k-da", "manager", "r-b", "swiftstriker",
  ]);
  assert.equal(active(from.map(piece => ["lillia", "leona"].includes(piece.unitId)
    ? { ...piece, stars: 1 } : piece)).length, 8);
  assert.equal(active(final.pieces).length, 8);
  assert.equal(active(final.pieces).find(trait => trait.id === "jazz").level, 3);
  assert.equal(final.pieces.find(piece => piece.unitId === "zeri").position, 27);
  assert.equal(final.pieces.find(piece => piece.unitId === "zeri").items.length, 3);
  assert.equal(final.pieces.find(piece => piece.unitId === "dr-mundo").items.length, 3);
  assert.equal(section.primaryTeamId, board(section, "0105").id);
  assert.deepEqual(readingNotes(section, final, preview.season).roles.find(role => role.label === "主C").units, ["zeri"]);

  const prior = {
    ...section,
    teams: section.teams.filter(team => team !== final),
    blocks: section.blocks.filter(block => !/^sample-block-129[0-3]$/.test(block.id)),
  };
  const [migrated] = migrateS19GuideSnapshot({ ...preview, sections: [prior] }).sections;
  assert.equal(migrated.primaryTeamId, prior.primaryTeamId);
  assert.deepEqual(migrated.teams, section.teams);
  assert.ok(migrated.blocks.some(block => block.text?.includes("凑齐九个非唯一羁绊")));
});

test("guide entry boards follow the playable level and retain the family results on their original boards", () => {
  const entries = json("../data/s19-reroll-boards.json");
  const map = json("../data/guide-family-map.json");
  const entry = section => entries.find(row => row.sectionId === section.id);

  const smeech = guide("0275");
  assert.equal(entry(smeech).entryTeamId, board(smeech, "0014").id);
  for (const id of ["0014", "0082"]) {
    const stage = entry(smeech).stages.find(row => row.teamId === board(smeech, id).id);
    assert.equal(stage.parentTeamId, smeech.primaryTeamId);
  }
  assert.equal(usedPopulation(board(smeech, "0014").pieces), 8);
  assert.equal(guidePlaystyle(smeech, board(smeech, "0014")), "84");
  assert.equal(guidePlaystyle(smeech, board(smeech, "0082")), "84");

  const jinx = guide("1110");
  assert.equal(entry(jinx).entryTeamId, board(jinx, "1252").id);
  assert.equal(usedPopulation(board(jinx, "1252").pieces), 8);
  assert.equal(jinx.primaryTeamId, board(jinx, "1251").id);
  assert.equal(map.rows.find(row => row.sectionId === jinx.id).teamId, jinx.primaryTeamId);

  const viego = guide("0243");
  const vr = entry(viego);
  assert.ok(vr.entryTeamId.endsWith("0074"));
  const seven = vr.stages.find(stage => stage.teamId === vr.entryTeamId);
  assert.equal(usedPopulation(seven.pieces), 7);
  assert.ok(seven.pieces.some(piece => piece.unitId === "amumu"));
  assert.equal(map.rows.find(row => row.sectionId === viego.id && row.carryIds.includes("viego"))?.teamId, viego.primaryTeamId);

  const renata = guide("0122");
  const sixGuards = board(renata, "0044");
  const routeStage = entry(renata).stages.find(stage => stage.parentTeamId === sixGuards.id && stage.entry);
  const readSection = { ...renata, reroll: entry(renata) };
  assert.ok(routeStage.teamId.endsWith("0048"));
  assert.equal(usedPopulation(routeStage.pieces), 6);
  assert.equal(renata.primaryTeamId, sixGuards.id);
  assert.equal(rerollEntryTeamId(readSection, renata.primaryTeamId), routeStage.teamId);
  assert.equal(rerollEntryTeamId(readSection, board(renata, "0046").id), undefined);

  const vayne = guide("0338");
  const rock = entry(vayne);
  const steady = rock.stages.find(stage => stage.teamId === rock.entryTeamId);
  const anchor = board(vayne, "0078");
  assert.equal(steady.parentTeamId, anchor.id);
  assert.equal(usedPopulation(steady.pieces), 8);
  assert.equal(active(steady.pieces).find(trait => trait.id === "rock").level, 5);
  assert.deepEqual(steady.pieces.map(piece => piece.unitId).sort(),
    ["gnar", "locke", "olaf", "pyke", "shyvana", "swain", "vayne", "yorick"]);
  assert.equal(active(steady.pieces).find(trait => trait.id === "frontman").level, 2);
  const variant = sectionTeams(vayne).find(team => team.pieces.some(piece => piece.unitId === "samira") &&
    team.pieces.some(piece => piece.unitId === "shyvana"));
  // The 19.2 Rock cluster represents the Yorick line. Never reuse it for this variant.
  assert.ok(!map.rows.some(row => row.teamId === anchor.id && row.sharedTeamIds?.includes(variant.id)));
  assert.equal(variant.boardRole, "variant");
  assert.equal(active(variant.pieces).find(trait => trait.id === "rock").level, 7);
  assert.deepEqual(variant.pieces.map(piece => piece.unitId).sort(),
    ["camille", "locke", "olaf", "pyke", "samira", "shyvana", "swain", "varus", "vayne"]);
  const published = preview.boardEdits.find(edit => edit.teamId === anchor.id);
  assert.equal(usedPopulation(published.content.pieces), 9);
  assert.ok(published.content.pieces.some(piece => piece.unitId === "pyke"));
  assert.equal(map.rows.find(row => row.sectionId === vayne.id).teamId, anchor.id);
});

test("Alune and Yuumi roll on eight with a nine-population cap board", () => {
  const alune = guide("0870");
  const cap = board(alune, "1167");
  assert.equal(usedPopulation(cap.pieces), 9);
  assert.equal(guidePlaystyle(alune, cap), "84");
  assert.equal(guideRollLevel(alune, cap), 8);
});

test("merged links select their retained boards and retired guides are omitted from older public reads", () => {
  const anchor = guide("0051"), graves = guide("0251"), five = guide("0275"), kayle = guide("0219");
  const juggernautGraves = preview.sections.find(section => section.id === "juggernaut-graves");
  const dest = (id, sourceBoard) => legacyGuideDestination("sample-block-" + id, sourceBoard, preview.sections);
  assert.deepEqual(dest("1055"), { sectionId: anchor.id, teamId: board(anchor, "1138").id });
  assert.deepEqual(dest("0394"), { sectionId: anchor.id, teamId: board(anchor, "0083").id });
  for (const [old, section, suffix, name, carry] of [
    ["0173", anchor, "0006", "八级 · 六古典烬猫", "yuumi"],
    ["0468", kayle, "0106", "九级 · 四主宰派克泽丽", "zeri"],
  ]) {
    const variant = board(section, suffix);
    assert.equal(guide(old), undefined);
    assert.deepEqual(dest(old), { sectionId: section.id, teamId: variant.id });
    assert.equal(variant.name, name);
    assert.equal(board(guideSectionWithCurrentNames(section), suffix).name, name);
    assert.equal(variant.boardRole, "variant");
    assert.deepEqual(readingNotes(section, variant, preview.season).roles.find(role => role.label === "副C").units, [carry]);
  }
  assert.equal(guide("0452"), undefined);
  assert.deepEqual(dest("0452"), { sectionId: juggernautGraves.id, teamId: board(juggernautGraves, "1261").id });
  assert.deepEqual(dest("1120"), { sectionId: juggernautGraves.id, teamId: board(juggernautGraves, "1261").id });
  assert.equal(dest("1120", board(juggernautGraves, "1262").id).teamId, board(juggernautGraves, "1262").id);
  assert.equal(dest("0154"), undefined);
  assert.deepEqual(legacyGuideDestination("swiftstriker-locke", undefined, preview.sections),
    { sectionId: kayle.id, teamId: "19b143ef-e315-4b8e-8081-31e13a6ec3f0" });
  assert.deepEqual(legacyGuideDestination("swiftstriker-locke", "lv9", preview.sections),
    { sectionId: kayle.id, teamId: "7f18bb65-1662-403f-b1e2-fff9634c755f" });
  assert.equal(graves.primaryTeamId, board(graves, "0076").id);
  const variants = [board(juggernautGraves, "1261"), board(juggernautGraves, "1262"), board(graves, "0093")];
  for (const [index, variant] of variants.entries()) {
    const section = index === 2 ? graves : juggernautGraves;
    assert.deepEqual(dest("0452", variant.id), { sectionId: section.id, teamId: variant.id });
    assert.equal(variant.sectionId, section.id);
    assert.equal(guidePlaystyle(section, variant), "84");
    const roles = readingNotes(guideSectionWithCurrentNames(section), variant, preview.season).roles;
    assert.deepEqual(roles.find(role => role.label === "主C")?.units, [index === 2 ? "pyke" : "graves"]);
    assert.deepEqual(roles.find(role => role.label === "主坦")?.units, ["zac"]);
    assert.ok(roles.some(role => role.label === "副C"));
  }

  const legacy = { ...preview, sections: [
    { ...five, title: "旧攻略", teams: [five.team] },
    { ...five, id: "sample-block-0154" },
    { ...anchor, teams: anchor.teams.slice(0, 3) },
    { ...anchor, id: "sample-block-1055" },
    { ...kayle, teams: kayle.teams.filter(team => team.id !== board(kayle, "0106").id) },
    { ...kayle, id: "sample-block-" + "0468" },
    { ...graves, teams: graves.teams.filter(team => !variants.includes(team)),
      blocks: graves.blocks.filter(block => block.id === "sample-block-0574") },
    { ...graves, id: "sample-block-0452", teams: variants },
  ] };
  const updated = migrateS19GuideSnapshot(legacy);
  const recovered = new Map(updated.sections.map(section => [section.id, section]));
  for (const [id, count] of [[five.id, 3], [anchor.id, 7], [kayle.id, 5], [graves.id, 6]]) {
    assert.equal(recovered.get(id).teams.length, count);
  }
  assert.equal(recovered.get(kayle.id).team, kayle.team);
  assert.equal(recovered.get(graves.id).team, graves.team);
  assert.equal(recovered.get(graves.id).blocks[0].id, "sample-block-0574");
  assert.equal(board(recovered.get(graves.id), "0093").id, variants[2].id);
  for (const variant of variants.slice(0, 2)) {
    const moved = recovered.get(juggernautGraves.id).teams.find(team => team.id === variant.id);
    assert.equal(moved.sectionId, juggernautGraves.id);
    assert.deepEqual(moved.pieces, variant.pieces);
  }
  assert.deepEqual(migrateS19GuideSnapshot(preview), preview);
});

test("Jazz Pyke keeps Rell and only retires the old Smeech board, preserving the new unlock and edits", () => {
  const pyke = guide("1090");
  const rell = board(pyke, resolveBoardTeamId(pyke.id, "lv9-rell"));
  const final = board(pyke, resolveBoardTeamId(pyke.id, "lv9-smeech"));
  assert.equal(pyke.primaryTeamId, resolveBoardTeamId(pyke.id, "lv8"));
  assert.deepEqual(final.pieces.map(p => p.unitId).sort(),
    rell.pieces.map(p => p.unitId === "rell" ? "smeech" : p.unitId).sort());
  assert.equal(active(final.pieces).find(trait => trait.id === "jazz").level, 3);
  const unlock = final.pieces.map(piece => piece.alternate ?? piece);
  assert.deepEqual(unlock.map(p => p.unitId).sort(), [...pyke.unlockExample.lineups[0].unitIds].sort());
  assert.equal(active(unlock).length, 9);

  const edited = { ...pyke, title: "站主改过的兔牛" };
  const retired = { ...final, id: "00000000-0000-4000-8000-000000001243" };
  const migrate = section => migrateS19GuideSnapshot({ ...preview, sections: [section] }).sections[0];
  assert.equal(migrate(edited).title, edited.title);
  assert.deepEqual(migrate({ ...pyke, teams: [...pyke.teams, retired] }).teams, pyke.teams);
});

test("published guide data resolves every section and board reference", () => {
  const boardsByGuide = new Map(preview.sections.map(s => [s.id, new Set(sectionTeams(s).map(t => t.id))]));
  const rerolls = json("../data/s19-reroll-boards.json");
  for (const { sectionId, stages } of rerolls) {
    for (const stage of stages.filter(stage => stage.pieces)) boardsByGuide.get(sectionId).add(stage.teamId);
  }
  const allBoards = new Set([...boardsByGuide.values()].flatMap(boards => [...boards]));
  const verify = (value, path, owner) => {
    if (!value || typeof value !== "object") return;
    const sectionId = value.sectionId ?? owner;
    const boards = sectionId ? boardsByGuide.get(sectionId) : allBoards;
    assert.ok(boards, path + " section " + sectionId);
    const ids = [value.teamId, value.primaryTeamId, value.entryTeamId, value.parentTeamId,
      ...(value.sharedTeamIds ?? []), ...(value.stageTeamIds ?? [])].filter(id => typeof id === "string");
    for (const id of ids) assert.ok(boards.has(id), path + " board " + id);
    for (const [key, child] of Object.entries(value)) verify(child, path + "/" + key, sectionId);
  };
  for (const file of readdirSync(new URL("../data/", import.meta.url)).filter(name => name.endsWith(".json"))) {
    verify(json("../data/" + file), file);
  }
  for (const id of Object.keys(json("../server/s19-guide-details.json"))) assert.ok(boardsByGuide.has(id), id);

  const placements = json("../data/guide-placement.json").records;
  const classical = guide("0051");
  const [jhin, mf] = ["0034", "0083"].map(id => placements.find(row => row.conditions?.teamId === board(classical, id).id));
  assert.equal(mf.url, jhin.url);
  assert.deepEqual(mf.placementCounts, jhin.placementCounts);
  const jazzJhin = placements.find(row => row.conditions?.teamId === board(classical, "1138").id);
  assert.deepEqual(jazzJhin?.conditions.units, [{ unitId: "jhin", stars: 2, items: 3 }]);
  assert.equal(new URL(jazzJhin.url).searchParams.get("level"), "9");
  assert.equal(jazzJhin.games, jazzJhin.placementCounts.reduce((sum, count) => sum + count, 0));
});

test("Zeri and Xayah use their native families without a competing EDM core", () => {
  const batch = json("../data/guide-placement.json");
  const families = json("../data/guide-family-stats.json");
  const bindings = json("../data/guide-family-map.json");
  const trend = json("../data/comp-trends.json");
  const picks = json("../data/patch-recommendations.json");
  const currentPatch = json("../data/current-patch.json");
  for (const [suffix, clusterId, status, group] of [
    ["0235", "429055", "conditional", "fast9"],
    ["0214", bindings.rows.find(row => row.sectionId === "sample-block-0214" && row.teamId === guide("0214").team.id).clusterId, "conditional", "fast9"],
  ]) {
    const section = guide(suffix);
    const team = section.team;
    const pick = picks.entries.find(entry => entry.sectionId === section.id && entry.teamId === team.id);
    assert.equal(pick.status, status);
    if (currentPatch.launchTransition) {
      assert.equal(pick.group, group);
      assert.equal(pick.launchEntry, true);
      assert.equal(pick.override, "include");
    }
    const binding = bindings.rows.find(row => row.clusterId === clusterId);
    const familyRow = [...families.rows, ...(families.smallSamples ?? [])].find(row => row.clusterId === clusterId);
    const archived = trend.series.find(row => row.sectionId === section.id && row.teamId === team.id);
    if (suffix === "0235") {
      assert.equal(binding, undefined);
      assert.equal(familyRow, undefined);
      const before = json("./fixtures/core-binding-previous-samples.json");
      const matchesZeri = row => row.sectionId === section.id && row.teamId === team.id;
      assert.ok(!before.nativeBindings.some(matchesZeri));
      assert.ok(!before.nativeStats.some(matchesZeri));
      const zeri = bindings.rows.find(matchesZeri);
      assert.ok(zeri.representativeUnits.includes("DA_Zeri19") && zeri.representativeUnits.includes("DA_Jax19"));
      assert.ok(!zeri.trendOnly);
      const visible = guideFamilyRows(families, preview.season.id, section.id, sectionTeams(section));
      assert.deepEqual(visible.map(({ stat }) => stat.clusterId), [zeri.clusterId]);
      assert.ok(archived?.points.some(point => point.clusterId === clusterId));
      // Manual placement is editable independently of the original board.
      if (!currentPatch.launchTransition) assert.ok(pick.timing && pick.upgrade);
      const records = batch.records.filter(row => !row.windowHours && row.conditions?.kind === "core" && row.conditions.teamId === team.id);
      assert.ok(!records.some(row => row.systemSample && !row.sourcePeriod));
      const traitLevels = Object.fromEntries(active(team.pieces).map(trait => [trait.id, trait.level]));
      const sample = findPlacement({ ...batch, records }, team.pieces.map(piece => piece.unitId), usedPopulation(team.pieces), {
        edition: preview.season.id, teamId: team.id, traitLevels, pieces: team.pieces,
      });
      assert.equal(batch.build, currentPatch.build);
      assert.equal(sample?.conditions?.population, 9);
      assert.equal(sample.conditions.kind, "core");
      continue;
    }
    assert.equal(binding.sectionId, section.id);
    assert.equal(binding.teamId, team.id);
    if (!currentPatch.launchTransition) assert.deepEqual(pick.sources, [binding.url]);
    const roles = readingNotes(section, team, preview.season).roles;
    const sourceCarries = roles.find(role => role.label === "主C").units;
    const trendCarries = roles.filter(role => role.label === "主C" || role.label === "副C").flatMap(role =>
      role.units.filter(id => team.pieces.some(piece => piece.unitId === id && piece.items.length)));
    assert.deepEqual(binding.carryIds, sourceCarries);
    assert.deepEqual(familyRow?.carryIds, sourceCarries);
    if (trend.scope === "PBE") assert.deepEqual(archived.carryIds, trendCarries);
    else assert.deepEqual(archived.carryIds, familyRow.carryIds);
    const boards = sectionTeams(section);
    const withYuumi = boards.filter(board => board.pieces.some(piece => piece.unitId === "yuumi"));
    const eight = withYuumi.find(board => board.pieces.length === 8);
    const nine = withYuumi.find(board => board.pieces.length === 9);
    const roster = board => board.pieces.map(piece => piece.unitId).sort();
    assert.deepEqual(roster(nine), [...roster(eight), "rell"].sort());
    const variant = bindings.rows.find(row => row.sectionId === section.id && row.teamId === nine.id);
    assert.notEqual(variant.clusterId, clusterId);
    assert.equal(variant.landingTeamId, eight.id);
    assert.deepEqual(variant.carryIds, ["xayah", "yuumi"]);
    // A source can change its representative board. Never borrow the main line's results for the Yuumi pair.
    const visible = guideFamilyRows(families, preview.season.id, section.id, boards);
    const main = visible.find(row => row.stat.clusterId === clusterId);
    assert.equal(main.team.id, team.id);
    assert.ok(!main.boards.some(board => withYuumi.includes(board)));
    const branch = visible.find(row => row.stat.clusterId === variant.clusterId);
    if (branch) {
      assert.equal(branch.team.id, nine.id);
      assert.deepEqual(branch.boards.map(board => board.id).sort(), [eight.id, nine.id].sort());
    } else {
      assert.ok([...(families.smallSamples ?? []), ...(families.isolatedBindings ?? [])]
        .some(row => row.clusterId === variant.clusterId));
    }
    for (const board of [eight, nine]) {
      const record = batch.records.find(row => row.conditions?.kind === "full" && row.conditions.teamId === board.id);
      assert.deepEqual(record.roster, roster(board));
      assert.equal(record.conditions.population, board.pieces.length);
    }
  }
});

test("K/DA Seraphine ranks with both stars and any gear while the independent feature requires her emblem", () => {
  const team = board(guide("0367"), "0094");
  const batch = json("../data/guide-placement.json");
  const { core: record, feature } = json("./fixtures/partitioned-feature-core-sample.json");
  assert.deepEqual(record.conditions.units, [{ unitId: "seraphine", stars: [2, 3] }]);
  assert.deepEqual(feature.conditions.units, [{ unitId: "seraphine", stars: [2, 3], items: 3, itemIds: ["emblem-k-da"] }]);
  const sourceUnits = url => new URL(url).searchParams.get("unit");
  assert.deepEqual(sourceUnits(record.url).split(","), record.queryParts.map(part => sourceUnits(part.url)));
  for (const url of [feature.url, ...feature.queryParts.map(part => part.url)]) {
    assert.equal(new URL(url).searchParams.get("sf[0][and][0][unit_item_unique]"), "DA_Seraphine19_Indie-1&DA_KDA19_Emblem-1");
  }
  const sample = (stars, items = 3, emblem = true) => {
    const pieces = team.pieces.map(piece => piece.unitId === "seraphine"
      ? { ...piece, stars, items: piece.items.slice(0, items).map(id => !emblem && id === "emblem-k-da" ? "TFT_Item_RabadonsDeathcap" : id) }
      : piece);
    return findPlacement({ ...batch, records: [feature, record] }, pieces.map(piece => piece.unitId), usedPopulation(pieces), {
      edition: preview.season.id, teamId: team.id, pieces,
    });
  };
  assert.equal(sample(2)?.games, record.games);
  assert.equal(sample(3)?.games, record.games);
  assert.equal(sample(1), undefined);
  assert.equal(sample(4), undefined);
  assert.equal(sample(3, 2)?.games, record.games);
  assert.equal(sample(3, 3, false)?.games, record.games);
});

test("K/DA Seraphine counts three items including her emblem at any star", () => {
  const team = board(guide("0367"), "0094");
  const batch = json("../data/guide-placement.json");
  const live = row => !row.sourcePeriod && !row.windowHours;
  const record = batch.records.find(row => live(row) && row.systemSample && row.conditions?.teamId === team.id);
  const feature = batch.records.find(row => live(row) && row.detailOnly && row.conditions?.teamId === team.id && row.sampleLabel?.includes("装数不限"));
  assert.equal(new URL(record.url).searchParams.get("sf[0][and][0][unit_item_unique]"), "DA_Seraphine19_Indie-1&DA_KDA19_Emblem-1");
  assert.deepEqual(record.conditions.coreRoster, ["seraphine"]);
  assert.equal(feature.conditions.units, undefined);
  assert.deepEqual(new URL(record.url).searchParams.getAll("unit"), ["DA_Seraphine19_Indie-1_.*_3"]);
  assert.deepEqual(record.conditions.units, [{ unitId: "seraphine", items: 3, itemIds: ["emblem-k-da"] }]);
  assert.equal(new URL(feature.url).searchParams.get("sf[0][and][0][unit_item_unique]"), "DA_Seraphine19_Indie-1&DA_KDA19_Emblem-1");
  const sample = stars => {
    const pieces = team.pieces.map(piece => piece.unitId === "seraphine" ? { ...piece, stars } : piece);
    return findPlacement({ ...batch, records: [feature, record] }, pieces.map(piece => piece.unitId), usedPopulation(pieces), {
      edition: preview.season.id, teamId: team.id, pieces,
    });
  };
  for (const stars of [1, 2, 3]) assert.equal(sample(stars)?.games, record.games);
});

test("the retired Smeech family keeps its original board queries across queues", () => {
  const section = guide("0275");
  const landing = board(section, "0014");
  const anchor = board(section, "0082");
  const bindings = json("../data/guide-family-map.json");
  const families = json("../data/guide-family-stats.json");
  const trends = json("../data/comp-trends.json");
  const placement = json("../data/guide-placement.json");
  assert.ok(!bindings.rows.some(row => row.clusterId === "429004"));
  assert.ok(![...families.rows, ...(families.smallSamples ?? [])].some(row => row.clusterId === "429004"));
  const series = trends.series.find(row => row.sectionId === section.id && row.teamId === anchor.id);
  if (trends.scope === "PBE") assert.ok(series?.points.some(point => point.clusterId === "429004"));
  else assert.ok(trends.series.every(row => row.points.every(point => point.clusterId !== "429004")));
  for (const [team, population] of [[landing, 8], [anchor, 9]]) {
    const records = placement.records.filter(row => row.sectionId === section.id && !row.sourcePeriod && !row.windowHours &&
      row.conditions?.teamId === team.id && row.conditions.population === population);
    assert.ok(records.some(row => row.conditions.kind === "full"));
    assert.ok(records.some(row => row.conditions.kind === "core"));
  }
});

test("older published Smeech wording uses the reviewed fast-eight classification", () => {
  const section = structuredClone(guide("0275"));
  const style = section.blocks.find(block => block.id === "sample-block-0381");
  style.text = style.elements[0].text_run.content = "打法：速九运营";
  refreshWebDetails(section);
  assert.equal(guidePlaystyle(section), "84");
});

test("Jazz Jinx shares one native rating from the fast-eight landing to the nine-unit upgrade", () => {
  const section = guide("1110");
  const teams = sectionTeams(section);
  const [landing, anchor] = ["1252", "1251"].map(id => board(section, id));
  const batch = json("../data/guide-family-stats.json");
  const picks = json("../data/patch-recommendations.json");
  const [family] = guideFamilyRows(batch, preview.season.id, section.id, teams);
  const pick = picks.entries.find(entry => entry.sectionId === section.id);
  const binding = json("../data/guide-family-map.json").rows.find(row => row.sectionId === section.id);
  assert.ok(binding.representativeUnits.includes("DA_Jinx19"));
  assert.equal(family.stat.clusterId, binding.clusterId);
  assert.equal(family.team.id, anchor.id);
  assert.deepEqual(family.boards.map(team => team.id), [landing.id, anchor.id]);
  assert.equal(usedPopulation(landing.pieces), 8);
  assert.ok(landing.pieces.every(piece => piece.unitId !== "smeech"));
  assert.equal(pick.teamId, landing.id);
  assert.ok(homeRecommendationEligible({ ...family.stat, mean: 4.39 }));
  if (pick.launchEntry) assert.equal(pick.override, "include");
  else assert.deepEqual(pick.sources, [family.stat.url]);

  const small = { ...batch, rows: [], smallSamples: [{ ...family.stat, games: 99 }] };
  assert.deepEqual(guideFamilyRows(small, preview.season.id, section.id, teams), []);
  assert.deepEqual([...guideFamilyBoardIds(small, preview.season.id, section.id, anchor.id)], [landing.id, anchor.id]);
});
