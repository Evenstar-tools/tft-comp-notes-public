import test from "node:test";
import { editorDraftSession } from "../components/editor-draft-sessions.ts";
import assert from "node:assert/strict";
import {
  exportPlayerTeams, findPlayerGuideTeam, importPlayerTeams, readPlayerEditorDraft, readPlayerTeams,
  resetPlayerGuideBoard, samePlayerBoard, savePlayerTeam,
} from "../components/player-team-storage.ts";
import { guideBoardTransferKey, readGuideBoardTransfer } from "../components/guide-board-transfer.ts";

function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

function useStorage(t) {
  const localStorage = memoryStorage();
  globalThis.window = { localStorage, sessionStorage: memoryStorage(), navigator: {} };
  globalThis.sessionStorage = memoryStorage();
  t.after(() => { delete globalThis.window; delete globalThis.sessionStorage; });
  return localStorage;
}

const sourceGuide = { sectionId: "guide", teamId: "board", href: "/guides/guide?team=board", title: "攻略 · 主阵" };
const piece = { unitId: "teemo", instanceId: "official-piece", position: 4, stars: 2, items: ["item"] };
const team = {
  id: "local", name: sourceGuide.title, category: "待分类", notes: "", pieces: [piece],
  revision: 0, updatedAt: "2026-11-26T00:00:00.000Z",
};

test("guest guide metadata survives transfer, local saves and backup round-trips", async t => {
  useStorage(t);
  sessionStorage.setItem(guideBoardTransferKey, JSON.stringify({ id: "transfer", team, ...sourceGuide, sourceGuide }));
  assert.deepEqual(readGuideBoardTransfer("transfer").sourceGuide, sourceGuide);
  const saved = await savePlayerTeam({ ...team, sourceGuide });
  const legacy = await savePlayerTeam({ ...team, id: "legacy" });
  const malformed = await savePlayerTeam({ ...team, id: "malformed", sourceGuide: { ...sourceGuide, href: "//foreign.test" } });
  assert.deepEqual(readPlayerTeams().find(entry => entry.id === saved.id).sourceGuide, sourceGuide);
  assert.equal(readPlayerTeams().find(entry => entry.id === legacy.id).sourceGuide, undefined);
  assert.equal(malformed.sourceGuide, undefined);
  assert.deepEqual(await importPlayerTeams(exportPlayerTeams(), saved.id, () => true), { added: 3, copies: 3 });
  assert.equal(readPlayerTeams().filter(entry => entry.sourceGuide?.teamId === "board").length, 2);
});

test("the guest draft restores an unsaved board, the active stage, and its guide source", t => {
  const storage = useStorage(t);
  assert.equal(readPlayerEditorDraft(), null);
  const draft = { ...team, pieces: [{ ...piece, position: 12 }], sourceGuide };
  const guideBoardSource = {
    draftId: draft.id, title: sourceGuide.title, href: sourceGuide.href, sourceGuide,
    officialBoard: { pieces: [piece] }, restoredPlayerTeam: true, sharedConditions: [],
  };
  const old = { team: draft, stage: "mid", guideBoardSource };
  storage.setItem("tft-player-editor-draft-v1", JSON.stringify(old));
  const firstTab = window.sessionStorage;
  const first = editorDraftSession();
  assert.equal(storage.getItem("tft-player-editor-draft-v1"), null);
  assert.deepEqual(first.resume().guideBoardSource, guideBoardSource);
  const secondTab = window.sessionStorage = memoryStorage();
  const second = editorDraftSession();
  const cleared = { ...draft, pieces: [] };
  second.save({ team: cleared, stage: "late", guideBoardSource }, true);
  first.save({ ...old, stage: "early" }, true);
  window.sessionStorage = firstTab;
  assert.equal(editorDraftSession().resume().stage, "early");
  window.sessionStorage = secondTab;
  assert.deepEqual(editorDraftSession().resume().team.pieces, []);
  assert.equal(second.recent()[0].stage, "early");
  assert.equal(second.discard(second.resume()), true);
  assert.deepEqual(first.resume().team, draft);
  assert.equal(editorDraftSession("accountA").resume(), null);
  assert.equal(editorDraftSession("accountB").resume(), null);
  first.save({ team: { ...cleared, id: "new" }, stage: "late", guideBoardSource: null }, true);
  assert.equal(first.resume().guideBoardSource, null);
  assert.equal(first.recent()[0].stage, "early");
  storage.setItem("tft-player-editor-draft-v1", "{");
  assert.equal(readPlayerEditorDraft(), null);
});

test("saved visits and reloads do not evict distinct unsaved drafts", t => {
  useStorage(t);
  const draft = { team, stage: "mid", guideBoardSource: null };
  const tab = editorDraftSession();
  for (let i = 0; i < 16; i++) tab.save({ ...draft, team: { ...team, id: "draft-" + i } }, true);
  for (let i = 0; i < 17; i++) {
    editorDraftSession().save({ ...draft, team: { ...team, id: "view-" + i, revision: 1 } }, false);
  }
  const reopened = editorDraftSession();
  assert.equal(reopened.recent().length, 16);
  const latest = reopened.recent()[0];
  for (let i = 0; i < 17; i++) editorDraftSession().save(latest, true);
  assert.equal(editorDraftSession().recent().length, 15);
  assert.equal(editorDraftSession().resume().team.id, latest.team.id);
});

test("two tabs keep independent copies across refresh even when the shared draft list is full", t => {
  useStorage(t);
  let at = 0;
  t.mock.method(Date, "now", () => ++at);
  const firstTab = window.sessionStorage;
  const first = editorDraftSession();
  const draft = { team, stage: "mid", guideBoardSource: null };
  for (let i = 0; i < 15; i++) first.save({ ...draft, team: { ...team, id: "other-" + i } }, true);
  first.save(draft, true);
  const secondTab = window.sessionStorage = memoryStorage();
  const second = editorDraftSession();
  second.save(second.resume(), true);
  second.save({ ...draft, team: { ...team, name: "第二页" } }, true);
  window.sessionStorage = firstTab;
  const reopened = editorDraftSession();
  assert.deepEqual(reopened.resume().team, team);
  assert.equal(reopened.resume().stage, "mid");
  assert.equal(reopened.discard(reopened.resume()), true);
  assert.equal(firstTab.length, 0);
  window.sessionStorage = secondTab;
  assert.equal(editorDraftSession().resume().team.name, "第二页");
});

test("a second tab cannot recover or discard an edit that changed within the same millisecond", t => {
  useStorage(t);
  t.mock.method(Date, "now", () => 123);
  const writer = editorDraftSession();
  const draft = { team, stage: "mid", guideBoardSource: null };
  writer.save(draft, true);
  window.sessionStorage = memoryStorage();
  const reader = editorDraftSession();
  const [old] = reader.recent();
  assert.equal(reader.unchanged(old), true);
  writer.save({ ...draft, stage: "early" }, true);
  assert.equal(reader.unchanged(old), false);
  assert.equal(reader.discard(old), false);
  assert.equal(writer.resume().stage, "early");
});

test("only an unedited guest draft resumes a later saved revision, retaining its stage", async t => {
  useStorage(t);
  const reader = editorDraftSession();
  const original = await savePlayerTeam(team);
  reader.save({ team: original, stage: "mid", guideBoardSource: null }, false);
  const other = await savePlayerTeam({ ...original, name: "另一页" });
  assert.deepEqual(reader.resume().team, other);
  assert.equal(reader.resume().stage, "mid");
  const mine = { ...original, notes: "未保存" };
  reader.save({ team: mine, stage: "mid", guideBoardSource: null }, true);
  assert.deepEqual(reader.resume().team, mine);
  await assert.rejects(savePlayerTeam(mine), /另一页/);
});

test("importing an older backup does not supersede a more recent guide edit", async t => {
  useStorage(t);
  const latest = await savePlayerTeam({ ...team, sourceGuide, notes: "本机新站位" });
  const old = { ...team, sourceGuide, revision: 1, updatedAt: "2020-01-01T00:00:00Z" };
  const backup = JSON.stringify({ format: "tft-player-teams-v1", teams: [old] });
  await importPlayerTeams(backup, "", () => true);
  const all = readPlayerTeams();
  assert.equal(all.find(saved => saved.id !== latest.id).updatedAt, old.updatedAt);
  assert.equal(findPlayerGuideTeam(all, sourceGuide).id, latest.id);
});

test("a backup from a future clock cannot outrank a subsequent local save", async t => {
  useStorage(t);
  const local = await savePlayerTeam({ ...team, sourceGuide });
  const future = { ...local, updatedAt: "2099-01-01T00:00:00Z" };
  const backup = JSON.stringify({ format: "tft-player-teams-v1", teams: [future] });
  await importPlayerTeams(backup, "", () => true);
  const saved = await savePlayerTeam({ ...local, notes: "刚刚改盘" });
  const all = readPlayerTeams();
  const imported = all.find(row => row.id !== saved.id);
  assert.ok(Date.parse(imported.updatedAt) < Date.parse(saved.updatedAt));
  assert.equal(findPlayerGuideTeam(all, sourceGuide).id, saved.id);
});

test("a backup keeps conditions, verifies before importing, and rolls back partial quota writes", async t => {
  const storage = useStorage(t);
  const current = await savePlayerTeam({ ...team, conditions: [{ kind: "option", itemId: "emblem", recipientId: "teemo", replaces: "item" }],
    guideConditions: [{ kind: "required", augmentId: "augment" }], comboPlan: { v: 1, from: "/combos?group=2", target: 10 } });
  const raw = exportPlayerTeams();
  const malformed = JSON.parse(raw);
  malformed.teams.push({ ...current, id: "bad", conditions: [{ invalid: true }] });
  await assert.rejects(importPlayerTeams(JSON.stringify(malformed), "", () => true), /未导入/);
  assert.deepEqual(readPlayerTeams(), [current]);
  await importPlayerTeams(raw, "", () => true);
  const copy = readPlayerTeams().find(t => t.id !== current.id);
  for (const field of ["conditions", "guideConditions", "comboPlan"]) assert.deepEqual(copy[field], current[field]);
  const before = exportPlayerTeams();
  const set = storage.setItem;
  let writes = 0;
  storage.setItem = (key, value) => {
    if (++writes === 2) throw new DOMException("quota", "QuotaExceededError");
    set(key, value);
  };
  await assert.rejects(importPlayerTeams(before, "", () => true), /不足/);
  assert.equal(exportPlayerTeams(), before);
});

test("reimport chooses the latest matching source ahead of a legacy name and keeps its revision on reset", () => {
  const legacy = { ...team, id: "legacy", revision: 1 };
  const differentGuide = { ...team, id: "other", sourceGuide: { ...sourceGuide, teamId: "other" } };
  const otherStage = { ...team, id: "early", sourceGuide: { ...sourceGuide, href: sourceGuide.href + "&stage=early" } };
  const edited = { ...team, name: "调整过名字", sourceGuide, revision: 4, notes: "我的备注",
    instrumentPositions: { maracas: 7 }, pieces: [{ ...piece, position: 12, items: ["other-item"] }] };
  const older = { ...edited, id: "older", revision: 2 };
  const restored = findPlayerGuideTeam([legacy, otherStage, differentGuide, edited, older],
    { ...sourceGuide, href: sourceGuide.href + "&from=%2F" });
  assert.equal(restored, edited);
  assert.equal(findPlayerGuideTeam([differentGuide, legacy, { ...legacy, id: "older-legacy" }], sourceGuide), legacy);
  assert.equal(findPlayerGuideTeam([otherStage], sourceGuide), undefined);
  assert.equal(samePlayerBoard(edited, team), false);
  const reset = resetPlayerGuideBoard(restored, team);
  assert.equal(reset.id, edited.id);
  assert.equal(reset.revision, 4);
  assert.equal(reset.notes, edited.notes);
  assert.notEqual(reset.pieces[0].instanceId, piece.instanceId);
  assert.equal(samePlayerBoard(reset, team), true);
  assert.equal(samePlayerBoard({ pieces: [{ ...piece, alternate: piece }] }, team), false);
});
