import assert from "node:assert/strict";
import { test } from "node:test";
import catalog from "../data/medley-groups.json" with { type: "json" };
import preview from "../data/public-preview.json" with { type: "json" };
import data from "../data/season.json" with { type: "json" };
import { checkGuideUnlock, completeSmeechLineup, guideUnlockExample, guideUnlockTarget } from "../domain/guide-unlock-example.ts";
import { exportGuideOverlays, readGuideOverlays } from "../domain/owner-guide-overlays.ts";
import { createOwnerStage, exceedsOwnerStageLimit, ownerStageBoards, ownerStageStatus, stageSlug } from "../domain/owner-guide-stages.ts";
import { boardPublicSlugFor, canonicalGuidePath, resolveBoardTeamIdFor } from "../domain/guide-slugs.ts";
import { publishedBoardRefreshPlan } from "../domain/owner-board-query.ts";
import { guideMainTeam } from "../domain/guide-reading.ts";

const section = preview.sections.find(section => section.id === "true-damage-akali");
const parent = section.teams.find(board => board.id === section.primaryTeamId);
const group = catalog.groups.find(group => group.number === 5);
const lineup = { label: "第五组合奏", unitIds: group.unitIds, medleyGroup: group.number };

test("解锁名单分别返回满足、缺羁绊、没有可判条件，补全保留原有顺序", () => {
  const target = guideUnlockTarget("开史密奇 SMQ", data.units);
  const incomplete = checkGuideUnlock(target, lineup, data.units);
  assert.equal(incomplete.satisfied, false);
  assert.match(incomplete.message, /还缺 .*非唯一羁绊/);
  const completed = completeSmeechLineup(lineup);
  assert.deepEqual(completed.unitIds.slice(0, group.unitIds.length), group.unitIds);
  assert.equal(checkGuideUnlock(target, completed, data.units).satisfied, true);
  assert.match(checkGuideUnlock(target, { ...lineup, unitIds: ["bard"] }, data.units).message, /名本组合奏棋子/);
  assert.equal(checkGuideUnlock(guideUnlockTarget("解锁瑟拉芬妮 seraphine", data.units), lineup, data.units), undefined);
  assert.equal(checkGuideUnlock(guideUnlockTarget("下轮换人", data.units), lineup, data.units), undefined);
  const eve = guideUnlockTarget("开伊芙琳", data.units);
  assert.equal(checkGuideUnlock(eve, { ...lineup, unitIds: ["ahri", "graves", "qiyana"] }, data.units).satisfied, true);
  assert.equal(checkGuideUnlock(eve, { ...lineup, unitIds: ["ahri"] }, data.units).satisfied, false);
});

test("解锁编辑序列化保留组别、棋子顺序及显式移除", () => {
  const initial = section.unlockExample.lineups;
  const after = { title: "新开史密奇", lineups: [lineup, { ...initial[1], label: "改名", unitIds: [...initial[1].unitIds].reverse() }] };
  const schema = guideUnlockExample.nullable().optional();
  assert.deepEqual(schema.parse(JSON.parse(JSON.stringify(after))), after);
  assert.equal(schema.parse(null), null);
  assert.equal(schema.parse(undefined), undefined);
});

test("过渡盘以 UUID v4 和人口短链发布，预留原短链，老路线继续可编辑", () => {
  const existing = ownerStageBoards(section, parent);
  assert.equal(existing.length, 1);
  const board = createOwnerStage(parent, "过渡盘", 8, true);
  assert.match(board.teamId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(stageSlug(section, board.population), "lv8-2");
  assert.equal(stageSlug(section, board.population, ["lv8-2"]), "lv8-3");
  assert.equal(board.stats, false);
  assert.equal(exceedsOwnerStageLimit(parent, existing, [...existing, board, createOwnerStage(parent, "空盘", 7, false)]), false);
  assert.equal(exceedsOwnerStageLimit(parent, existing, [...existing, board, board, board]), true);
  assert.equal(exceedsOwnerStageLimit(parent, [board, board, board, board], [board, board, board, board]), false);
});

test("仓库过渡盘改名沿用原战绩，主动勾选才写入网页统计设置", () => {
  const [original] = ownerStageBoards(section, parent);
  assert.equal(original.stats, false);
  const board = { ...original, name: "原盘改名" };
  const edit = { parentTeamId: parent.id, slug: boardPublicSlugFor(section, board.teamId), source: original, board };
  const overlay = { stages: { [board.teamId]: edit } };
  const renamed = exportGuideOverlays(section, overlay, data).stages[0];
  assert.equal(renamed.effective.team.webTitle, `${board.population}级 · 原盘改名`);
  assert.equal(renamed.effective.stats, undefined);
  assert.equal(readGuideOverlays(section, overlay, data).section.webStageStats[board.teamId], undefined);

  const enrolled = { stages: { [board.teamId]: { ...edit, board: { ...board, stats: true } } } };
  assert.equal(readGuideOverlays(section, enrolled, data).section.webStageStats[board.teamId], true);
});

test("导出沿用稳定 ID、原盘与阶段格式，合批和仓库冲突按字段读回", () => {
  const board = createOwnerStage(parent, "前期试盘", 9, true);
  const edit = { parentTeamId: parent.id, slug: stageSlug(section, 9), source: null, board };
  const unlock = { source: section.unlockExample, content: { title: "新开史密奇", lineups: [lineup] } };
  const overlay = { unlock, stages: { [board.teamId]: edit } };
  const exported = exportGuideOverlays(section, overlay, data);
  assert.equal(exported.sectionId, section.id);
  assert.deepEqual(exported.unlockExample.effective, unlock.content);
  assert.equal(exported.unlockExample.conflict, false);
  const [stage] = exported.stages;
  assert.equal(stage.teamId, board.teamId);
  assert.equal(stage.effective.stage.parentTeamId, parent.id);
  assert.equal(stage.effective.stage.boardRole, "stage");
  assert.equal(stage.effective.stage.ownEvidenceOnly, true);
  assert.equal(stage.effective.stats, false);
  assert.deepEqual(JSON.parse(JSON.stringify(stage.effective.team.pieces)), JSON.parse(JSON.stringify(board.pieces)));
  const resolved = readGuideOverlays(section, overlay, data).section;
  const path = canonicalGuidePath(resolved, board.teamId);
  assert.equal(path, "/guides/true-damage-akali?team=lv9-2");
  assert.equal(resolveBoardTeamIdFor(resolved, "lv9-2"), board.teamId);
  const warehouse = { ...section, unlockExample: { ...section.unlockExample, title: "库内新标题" },
    boardSlugs: { [parent.id]: edit.slug } };
  const conflict = exportGuideOverlays(warehouse, overlay, data);
  assert.equal(conflict.unlockExample.conflict, true);
  assert.equal(conflict.unlockExample.effective.title, warehouse.unlockExample.title);
  assert.equal(conflict.stages[0].conflict, true);
  assert.equal(conflict.stages[0].effective, null);
  assert.equal(ownerStageStatus(resolved, edit), "merged");

  const roster = Object.fromEntries(board.pieces.map(piece => [piece.unitId, piece.unitId]));
  const query = publishedBoardRefreshPlan({ season: data, sections: [resolved] }, { records: [] }, "build", roster);
  assert.deepEqual(query.boards, []);
  const eligible = { ...resolved, webStageStats: { [board.teamId]: true } };
  const optIn = publishedBoardRefreshPlan({ season: data, sections: [eligible] }, { records: [] }, "build", roster);
  assert.equal(optIn.boards[0].webGuide, true);
  assert.equal(optIn.boards[0].teamId, board.teamId);
});

test("主线覆盖选择有效变种，原锚点、阶段和直链保留", () => {
  const guide = preview.sections.find(entry => entry.id === "true-damage-senna");
  const variant = "bbba1636-14ed-42cf-85fd-7d5b02ceca7f";
  const stage = "2fb69b33-383b-428d-ab44-c370b784a0ea";
  const primary = { source: guide.primaryTeamId, content: variant };
  const effective = readGuideOverlays(guide, { primaryTeamId: primary }, data).section;
  assert.equal(guideMainTeam(effective, effective.teams).id, variant);
  assert.equal(effective.primaryTeamId, guide.primaryTeamId);
  assert.equal(effective.teams, guide.teams);
  assert.equal(resolveBoardTeamIdFor(effective, "lv7"), guide.primaryTeamId);
  assert.equal(resolveBoardTeamIdFor(effective, "lv8-heartsteel"), variant);
  const exported = exportGuideOverlays(guide, { primaryTeamId: primary }, data);
  assert.deepEqual(exported.primaryTeamId, { ...primary, conflict: false, effective: variant });
  assert.equal(exportGuideOverlays(effective, { primaryTeamId: primary }, data).primaryTeamId.conflict, false);
  const restored = { primaryTeamId: { source: variant, content: null } };
  assert.equal(readGuideOverlays(effective, restored, data).section.ownerPrimaryTeamId, undefined);
  assert.deepEqual(exportGuideOverlays(effective, restored, data).primaryTeamId,
    { source: variant, content: null, conflict: false, effective: null });
  for (const current of [
    exportGuideOverlays(guide, { primaryTeamId: { ...primary, content: stage } }, data),
    exportGuideOverlays({ ...guide, primaryTeamId: stage }, { primaryTeamId: primary }, data),
  ]) {
    assert.equal(current.primaryTeamId.conflict, true);
    assert.equal(current.primaryTeamId.effective, null);
  }
});
