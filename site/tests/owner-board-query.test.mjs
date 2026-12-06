import assert from "node:assert/strict";
import { test } from "node:test";
import { publicationWithBoardRevision } from "../domain/publication-record.ts";
import { familyRosterMatches } from "../domain/guide-family-stats.ts";
import { boardQuerySignature, publishedBoardRefreshPlan, supportsOrdinaryBoardQuery } from "../domain/owner-board-query.ts";
import { applyBoardOverrides, publishedBoardContent, rekeyMovedBoardEdits } from "../domain/published-board-layout.ts";

const edition = "s19-pbe-19.1";
const build = "6045507";
const unitIds = { a: "TFT19_A", b: "TFT19_B", c: "TFT19_C" };
const piece = (unitId, position, instanceId = unitId) => ({ unitId, instanceId, position, stars: 2, items: [] });
const original = { id: "board", pieces: [piece("a", 0), piece("b", 9)] };

function published(pieces, { conditions, guideConditions, category = "普通攻略", source = original,
  teams, originalBoard = original, items = [] } = {}) {
  return applyBoardOverrides({
    season: { id: edition, items },
    sections: [{ id: "guide", category, team: originalBoard, teams }],
    boardOverrides: [{
      sectionId: "guide", teamId: "board", edition,
      source: publishedBoardContent(source),
      content: publishedBoardContent({ pieces, conditions, guideConditions }),
    }],
  });
}

test("moved board edits preserve owner positioning and prefer a save under the new guide", () => {
  const team = { ...original, id: "f4ce186b-90a8-44ac-996a-ea5a7e5af056" };
  const before = { id: "sample-block-0854", team };
  const after = { id: "choreo-ahri-alune", team };
  const oldEdit = { sectionId: before.id, teamId: team.id, edition,
    source: publishedBoardContent(team), content: publishedBoardContent({ pieces: [piece("a", 2), piece("b", 9)] }) };
  assert.deepEqual(rekeyMovedBoardEdits([before], [oldEdit]), [oldEdit]);
  const migrated = rekeyMovedBoardEdits([after], [oldEdit]);
  assert.deepEqual(migrated, [{ ...oldEdit, sectionId: after.id }]);
  const rendered = applyBoardOverrides({ season: { id: edition, items: [] }, sections: [after], boardOverrides: migrated });
  assert.equal(rendered.sections[0].team.pieces.find(piece => piece.unitId === "a").position, 2);
  const currentEdit = { ...migrated[0], content: publishedBoardContent({ pieces: [piece("a", 3), piece("b", 9)] }) };
  assert.deepEqual(rekeyMovedBoardEdits([after], [oldEdit, currentEdit]), [currentEdit]);
});

test("站主挪格或重新添加同名棋子不重查，换任意实际上场棋子才重查", () => {
  const same = published([piece("b", 0), piece("a", 22, "readded")]);
  assert.equal(same.sections[0].team.publishedRosterChanged, undefined);
  assert.deepEqual(publishedBoardRefreshPlan(same, { build, records: [] }, build, unitIds), { boards: [], review: [] });

  const different = published([piece("a", 0), piece("c", 9)]);
  const board = different.sections[0].team;
  const signature = boardQuerySignature(board.pieces);
  const oldSignature = boardQuerySignature(original.pieces);
  const oldRecord = { build, conditions: { teamId: "board" }, querySignature: oldSignature };
  const plan = publishedBoardRefreshPlan(different, { build, records: [oldRecord] }, build, unitIds);
  assert.deepEqual(plan.boards, [{
    sectionId: "guide", teamId: "board", population: 2, roster: ["a", "c"],
    units: ["TFT19_A-1", "TFT19_C-1"], signature,
  }]);
  assert.deepEqual(plan.review, []);
  assert.equal(familyRosterMatches({ boardSignatures: { board: oldSignature } }, board), false);
  assert.equal(familyRosterMatches({ boardSignatures: { board: signature } }, board), true);

  const completed = { ...oldRecord, querySignature: signature };
  assert.deepEqual(publishedBoardRefreshPlan(different, { build, records: [completed] }, build, unitIds).boards, []);
  assert.deepEqual(publishedBoardRefreshPlan(different, {
    build, sampleStatus: "pending", records: [{ ...completed, games: 0 }],
  }, build, unitIds).boards, plan.boards);
  assert.equal(publishedBoardRefreshPlan(different, {
    build, records: [{ ...completed, build: "prior" }],
  }, build, unitIds).boards.length, 1);
});

test("仓库接管网页攻略后，换人沿用仓库的原盘重查路径", () => {
  const baseSection = { id: "guide", category: "普通攻略", team: original };
  const base = { season: { id: edition, items: [] }, sections: [baseSection], publishedAt: "2026-12-01" };
  const pieces = [piece("a", 0), piece("c", 9)];
  const revision = {
    kind: "repository-board-revision", id: "revision", previousId: "base", publishedAt: "2026-12-04",
    webGuides: [{ ...baseSection, statsTeamIds: [] }],
    boardOverrides: [{ sectionId: "guide", teamId: "board", edition,
      source: publishedBoardContent(original), content: publishedBoardContent({ pieces }) }],
  };
  const publication = applyBoardOverrides(publicationWithBoardRevision(base, revision));
  assert.deepEqual(publication.webGuides ?? [], []);
  assert.equal(revision.webGuides.length, 1);
  assert.deepEqual(publishedBoardRefreshPlan(publication, { build, records: [] }, build, unitIds), {
    boards: [{ sectionId: "guide", teamId: "board", population: 2, roster: ["a", "c"],
      units: ["TFT19_A-1", "TFT19_C-1"], signature: boardQuerySignature(pieces) }],
    review: [],
  });
});

test("必需条件、英雄强化、重复棋子和灵活格交数据维护复核，冲突源盘不生效", () => {
  const roster = [piece("a", 0), piece("c", 9)];
  for (const publication of [
    published(roster, { conditions: [{ kind: "required", augmentId: "special" }] }),
    published(roster, { category: "英雄强化阵容" }),
    published([piece("a", 0), piece("a", 9, "other-a")]),
    published(roster, { originalBoard: { ...original, flexSlots: [{ position: 16 }] } }),
  ]) {
    const { boards, review } = publishedBoardRefreshPlan(publication, { build, records: [] }, build, unitIds);
    assert.deepEqual(boards, []);
    assert.equal(review[0].teamId, "board");
  }
  const signature = boardQuerySignature(roster);
  const stats = { boardSignatures: { board: signature } };
  const placement = { build, records: [{ build, conditions: { teamId: "board" }, querySignature: signature }] };
  const restricted = published(roster, { conditions: [{ kind: "required", augmentId: "special" }] });
  assert.equal(familyRosterMatches(stats, restricted.sections[0].team), false);
  assert.equal(publishedBoardRefreshPlan(restricted, placement, build, unitIds).review.length, 1);

  const sameRoster = published(original.pieces, { conditions: [{ kind: "required", augmentId: "special" }] });
  assert.equal(familyRosterMatches({ boardSignatures: { board: boardQuerySignature(original.pieces) } }, sameRoster.sections[0].team), false);
  assert.equal(publishedBoardRefreshPlan(sameRoster, { build, records: [] }, build, unitIds).review.length, 1);

  for (const itemId of ["TFT_Item_ForceOfNature", "TFT_Item_TacticiansRing", "TFT_Item_TacticiansScepter"]) {
    const withPopulation = published([{ ...roster[0], items: [itemId] }, roster[1]], {
      items: [{ id: itemId, category: "team-size" }],
    });
    const { boards, review } = publishedBoardRefreshPlan(withPopulation, placement, build, unitIds);
    assert.deepEqual(boards, []);
    assert.equal(review.length, 1);
    assert.equal(familyRosterMatches(stats, withPopulation.sections[0].team), false);
  }

  assert.equal(boardQuerySignature([piece("baron-nashor", 0)]), '[2,["baron-nashor"]]');
});

test("冲突覆盖回退后沿用仓库战绩和日更计划，仓库已有换人标记时也不重查", () => {
  const old = { ...original, pieces: [piece("b", 0), piece("c", 9)] };
  const staleRoster = [piece("a", 0), piece("c", 9)];
  const placement = { build, records: [] };
  for (const originalBoard of [original, { ...original, publishedRosterChanged: true }]) {
    const stale = published(staleRoster, { source: old, originalBoard });
    const [section] = stale.sections;
    assert.deepEqual(section.team, { ...originalBoard, boardOverrideConflict: true });
    assert.ok(supportsOrdinaryBoardQuery(section, section.team, stale.season));
    assert.ok(familyRosterMatches({ boardSignatures: { board: boardQuerySignature(originalBoard.pieces) } }, section.team));
    const repo = { ...stale, boardOverrides: [], sections: [{ ...section, team: originalBoard }] };
    assert.deepEqual(publishedBoardRefreshPlan(stale, placement, build, unitIds),
      publishedBoardRefreshPlan(repo, placement, build, unitIds));
  }
});

test("整套必需条件影响原路线与变阵，条件变更不会沿用普通固定盘", () => {
  const variant = { id: "variant", pieces: [piece("b", 0), piece("c", 9)] };
  const options = { teams: [variant], guideConditions: [{ kind: "required", augmentId: "a" }] };
  const onlyNewCondition = published(original.pieces, options);
  assert.equal(onlyNewCondition.sections[0].team.publishedRosterChanged, undefined);
  const plan = publishedBoardRefreshPlan(onlyNewCondition, { build, records: [] }, build, unitIds);
  assert.deepEqual(plan.boards, []);
  assert.deepEqual(plan.review.map(row => row.teamId), ["board", "variant"]);
  assert.ok(!familyRosterMatches({}, onlyNewCondition.sections[0].teams[0]));

  const newRoster = published([piece("a", 0), piece("c", 9)], options);
  assert.deepEqual(publishedBoardRefreshPlan(newRoster, { build, records: [] }, build, unitIds).boards, []);
  const originalBoard = { ...original, guideConditions: options.guideConditions };
  const removed = published(original.pieces, { ...options, originalBoard, source: originalBoard, guideConditions: [] });
  const removedPlan = publishedBoardRefreshPlan(removed, { build, records: [] }, build, unitIds);
  assert.deepEqual(removedPlan.review.map(row => row.teamId), ["board", "variant"]);
  assert.notEqual(removedPlan.review[0].signature, plan.review[0].signature);
});
