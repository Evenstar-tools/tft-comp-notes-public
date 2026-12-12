import assert from "node:assert/strict";
import test from "node:test";
import season from "../data/season.json" with { type: "json" };
import medley from "../data/medley-groups.json" with { type: "json" };
import preview from "../data/public-preview.json" with { type: "json" };
import { medleyHandPath, smeechGuideHand, smeechUnlockPath } from "../domain/smeech-links.ts";
import {
  comboPlanFor, comboRequirements, missingEmblems, defaultSmeechInput, matchSmeechGuides, parseSmeechParams, smeechPlannerPath, solveSmeech,
} from "../domain/smeech-solver.ts";
import { teamFromCombo, traitCounts } from "../domain/team.ts";

const units = new Map(season.units.map(unit => [unit.id, unit]));
const solve = overrides => solveSmeech({ ...defaultSmeechInput, ...overrides });
const completeHand = ["elise", "neeko", "ziggs", "annie", "jax", "nasus", "ekko", "jhin", "shyvana"];

function assertBoards(boards, input = {}) {
  const population = input.crown ? 10 : 9;
  const hand = input.handUnitIds ?? [];
  const members = medley.groups.find(group => group.number === input.medleyGroup)?.unitIds ?? [];
  assert.ok(boards.length > 0 && boards.length <= 15);
  assert.equal(new Set(boards.map(board => [...board.unitIds].sort().join("."))).size, boards.length);
  for (const board of boards) {
    assert.equal(board.unitIds.length, population);
    assert.deepEqual([...board.tanks, ...board.carries, ...board.flex].sort(), [...board.unitIds].sort());
    assert.equal(new Set(board.unitIds.map(id => units.get(id).nameEn)).size, population);
    assert.ok(hand.every(id => board.unitIds.includes(id)));
    assert.equal(board.missingCount, population - hand.length);
    assert.ok(board.unitIds.every(id => id !== "smeech" && units.get(id).cost < 7));
    assert.ok(board.unitIds.every(id => !units.get(id).unlock || input.unlockedUnitIds?.includes(id)));
    assert.equal(board.medleyCount, board.unitIds.filter(id => members.includes(id)).length);
    const counts = season.traits.flatMap(trait => {
      if (!trait.thresholds.some(level => level > 1) || (trait.dynamic && trait.id !== "collab")) return [];
      const emblemCount = (input.emblems ?? []).filter(id => id === trait.id).length;
      const count = (trait.id === "collab" ? board.medleyCount :
        board.unitIds.filter(id => units.get(id).traits.includes(trait.id)).length) + emblemCount;
      return count >= trait.thresholds[0] ? [[trait.id, count, emblemCount]] : [];
    });
    assert.ok(counts.length >= 9);
    assert.deepEqual(board.activeTraits.map(trait => [trait.id, trait.count, trait.emblemCount]), counts);
  }
}

test("empty hand, six locked cards, and a complete hand all produce legal nine-unit boards", () => {
  const baseline = solve();
  assert.ok(baseline.length >= 10);
  assertBoards(baseline);
  const handUnitIds = completeHand.slice(0, 6);
  assertBoards(solve({ handUnitIds }), { handUnitIds });
  assertBoards(solve({ handUnitIds: completeHand }), { handUnitIds: completeHand });
  assert.deepEqual(solve({ handUnitIds: [...completeHand, "lillia"] }), []);
});

test("the selected group contributes Collab and keep-three is enforced", () => {
  const input = { medleyGroup: 2, requireMedley3: true };
  const boards = solve(input);
  assertBoards(boards, input);
  assert.ok(boards.every(board => board.medleyCount >= 3 && board.activeTraits.some(trait => trait.id === "collab")));
  assert.deepEqual(solve({ ...input, handUnitIds: completeHand }), []);
  assertBoards(solve({ ...input, requireMedley3: false, handUnitIds: completeHand }), { ...input, handUnitIds: completeHand });
});

test("one-member Heartsteel and R&B count toward Smeech while unique traits do not", () => {
  for (const [id, handUnitIds] of [
    ["heartsteel", ["kayn", "neeko", "nasus", "braum", "ekko", "viego", "ahri", "leona", "yuumi"]],
    ["r-b", ["elise", "neeko", "mel", "annie", "jax", "nasus", "ekko", "jhin", "shyvana"]],
  ]) {
    const boards = solve({ handUnitIds });
    assertBoards(boards, { handUnitIds });
    assert.equal(boards[0].activeTraits.length, 9);
    assert.deepEqual(boards[0].activeTraits.find(trait => trait.id === id),
      { id, count: 1, level: 1, emblemCount: 0 });
  }
});

test("emblems contribute directly at the real threshold and retain their counts", () => {
  const input = {
    handUnitIds: ["elise", "katarina", "camille", "jax", "lucian", "nasus", "jinx", "locke", "shyvana"],
    unlockedUnitIds: ["jinx"], medleyGroup: 2, emblems: ["rock", "rock"],
  };
  const boards = solve(input);
  assertBoards(boards, input);
  assert.deepEqual(boards[0].activeTraits.find(trait => trait.id === "rock"),
    { id: "rock", count: 4, level: 4, emblemCount: 2 });
  const draft = teamFromCombo(boards[0].unitIds.join("."), season.units, season.traits);
  const plan = comboPlanFor(draft, smeechPlannerPath({ ...defaultSmeechInput, ...input }));
  assert.equal(plan.target, 9);
  const { members, emblems } = comboRequirements(plan);
  const items = [{ id: "emblem-rock", traitId: "rock" }];
  const eligible = draft.pieces.filter(piece => !units.get(piece.unitId).traits.includes("rock"));
  assert.deepEqual(missingEmblems(draft.pieces, emblems), ["rock", "rock"]);
  eligible[0].items.push(items[0].id);
  assert.deepEqual(missingEmblems(draft.pieces, emblems), ["rock"]);
  eligible[1].items.push(items[0].id);
  assert.deepEqual(missingEmblems(draft.pieces, emblems), []);
  const opened = traitCounts(draft.pieces, season.units, season.traits, items, members)
    .filter(t => t.active && t.thresholds.some(n => n > 1));
  assert.deepEqual(opened.map(t => [t.id, t.level]).sort(), boards[0].activeTraits.map(t => [t.id, t.level]).sort());
  assert.deepEqual(solve({ ...input, emblems: [] }), []);
  assert.deepEqual(solve({ ...input, unlockedUnitIds: [] }), []);
});

test("crown makes room for ten cards, and editor import preserves the selected roster", () => {
  for (const crown of [false, true]) {
    const boards = solve({ crown, unlockedUnitIds: ["smeech", "sona"], medleyGroup: 2 });
    assertBoards(boards, { crown, medleyGroup: 2 });
    const board = boards[0];
    const imported = teamFromCombo(board.unitIds.join("."), season.units, season.traits);
    assert.deepEqual(imported.pieces.map(piece => piece.unitId), board.unitIds);
    assert.equal(new Set(imported.pieces.map(piece => piece.position)).size, crown ? 10 : 9);
    assert.ok(imported.pieces.every(piece => piece.stars === 1));
    assert.equal(teamFromCombo([...board.unitIds.slice(1), "smeech"].join("."), season.units, season.traits), null);
  }
  const ten = solve({ crown: true })[0].unitIds;
  assertBoards(solve({ crown: true, handUnitIds: ten }), { crown: true, handUnitIds: ten });
});

test("four-cost priority puts zero fives first while both modes can supply a tank and item carry", () => {
  const boards = solve();
  const fiveCosts = boards.map(board => board.fiveCostCount);
  assert.equal(fiveCosts[0], 0);
  assert.deepEqual(fiveCosts, [...fiveCosts].sort((a, b) => a - b));
  for (const board of boards) {
    assert.ok(board.tanks.some(id => units.get(id).cost === 4));
    assert.ok(board.carries.some(id => [4, 5].includes(units.get(id).cost)));
  }
  const unrestricted = solve({ preferFourCost: false });
  assertBoards(unrestricted);
  assert.ok(unrestricted.some(board => board.fiveCostCount >= 2));
});

test("a complete hand may fall back on roles while still meeting the unlock", () => {
  const input = {
    handUnitIds: completeHand.map(id => id === "shyvana" ? "galio" : id),
    emblems: ["ionic-spark"],
  };
  const boards = solve(input);
  assertBoards(boards, input);
  assert.deepEqual(boards[0].tanks, []);
  assert.ok(boards[0].carries.includes("jhin"));
});

test("guide matching weights core overlap, deduplicates guide sections and uses public slugs", () => {
  const jazz = preview.sections.find(section => section.title === "爵士金克丝");
  const first = jazz.teams[0];
  const board = { unitIds: first.pieces.map(piece => piece.unitId), tanks: ["shyvana"], carries: ["jinx"] };
  const guides = [
    { sectionId: "other-guide", teamId: "other", title: "同拼图", unitIds: board.unitIds, coreIds: [] },
    ...jazz.teams.map(team => ({
      sectionId: jazz.id, teamId: team.id, title: jazz.title,
      unitIds: team.pieces.map(piece => piece.unitId), coreIds: ["shyvana", "jinx"],
    })),
    { sectionId: "medley-sona", teamId: "107", title: "合奏琴女", unitIds: ["sona"], coreIds: [] },
  ];
  const matches = matchSmeechGuides(board, guides, true);
  assert.equal(matches.length, 2);
  assert.equal(matches[0].title, "爵士金克丝");
  assert.match(matches[0].href, /^\/guides\/jazz-jinx\?team=lv9-smeech$/);
  assert.equal(matches[1].href, "/guides/medley-sona");
  assert.equal(matchSmeechGuides(board, guides, false).filter(guide => guide.title === jazz.title).length, 1);
});

test("Medley and the planner exchange only shared hand members without dropping owned unlocks", () => {
  const group = number => ({ number, units: medley.groups.find(row => row.number === number).unitIds.map(id => units.get(id)) });
  const query = path => new URL(path, "https://tft.local").searchParams;
  const picked = ["gnar", "taric", "illaoi"];
  const planner = parseSmeechParams(query(medleyHandPath(group(28), [...picked, "sona"], "planner")));
  assert.equal(planner.medleyGroup, 28);
  assert.deepEqual(planner.handUnitIds, picked);
  const back = query(medleyHandPath(group(28), [...planner.handUnitIds, "nasus"], "details"));
  assert.equal(back.get("group"), "28");
  assert.equal(back.get("hand"), picked.join(","));
  assert.equal(medleyHandPath(group(28), ["nasus"], "details"), "/traits/medley?group=28");
  const owned = parseSmeechParams(query(medleyHandPath(group(18), ["jinx"], "planner")));
  assert.deepEqual(owned.unlockedUnitIds, ["jinx"]);
});

test("planner links parse and restore group, hand, emblems, and optional controls", () => {
  const params = new URLSearchParams("mode=smeech&medley=2&hand=shyvana,jinx,nasus,smeech,shyvana&emblems=rock,invalid,rock");
  const input = parseSmeechParams(params);
  assert.deepEqual(input, {
    crown: false, handUnitIds: ["shyvana", "jinx", "nasus"], unlockedUnitIds: ["jinx"], medleyGroup: 2,
    emblems: ["rock", "rock"], requireMedley3: true, preferFourCost: true,
  });
  const options = { ...input, crown: true, preferFourCost: false, requireMedley3: false };
  assert.deepEqual(parseSmeechParams(new URL(smeechPlannerPath(options), "https://tft.local").searchParams), options);
  assert.equal(parseSmeechParams(new URLSearchParams("medley=41")).medleyGroup, undefined);
  const oldLink = parseSmeechParams(new URLSearchParams("mode=jazz&purpose=bronze&hand=jinx:2.nasus"));
  assert.deepEqual(oldLink.handUnitIds, ["jinx", "nasus"]);
  assertBoards(solve(oldLink), oldLink);
  assert.equal(smeechPlannerPath(oldLink), "/combos?hand=jinx%2Cnasus&unlocked=jinx");
  assert.equal(smeechPlannerPath(defaultSmeechInput), "/combos");
  const hand = smeechGuideHand(["shyvana", "jinx", "smeech", "sona", "nasus", "shyvana"], season.units);
  assert.deepEqual(hand, ["shyvana", "nasus"]);
  assert.equal(smeechUnlockPath({ medley: 2 }), "/combos?medley=2");
  assert.deepEqual(parseSmeechParams(new URL(smeechUnlockPath({ hand }), "https://tft.local").searchParams).handUnitIds, hand);
});
