import test from "node:test";
import assert from "node:assert/strict";
import {
  exportPlayerTeams, findPlayerGuideTeam, importPlayerTeams, readPlayerTeams,
  resetPlayerGuideBoard, samePlayerBoard, savePlayerTeam,
} from "../components/player-team-storage.ts";
import { stageGuideBoardTransfer, takeGuideBoardTransfer } from "../components/guide-board-transfer.ts";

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
  stageGuideBoardTransfer("transfer", { team, ...sourceGuide, sourceGuide });
  assert.equal(takeGuideBoardTransfer("stale"), undefined);
  assert.deepEqual(takeGuideBoardTransfer("transfer").sourceGuide, sourceGuide);
  assert.equal(takeGuideBoardTransfer("transfer"), undefined);
  assert.equal(window.localStorage.length + window.sessionStorage.length + sessionStorage.length, 0);
  const saved = await savePlayerTeam({ ...team, sourceGuide });
  const legacy = await savePlayerTeam({ ...team, id: "legacy" });
  const malformed = await savePlayerTeam({ ...team, id: "malformed", sourceGuide: { ...sourceGuide, href: "//foreign.test" } });
  assert.deepEqual(readPlayerTeams().find(entry => entry.id === saved.id).sourceGuide, sourceGuide);
  assert.equal(readPlayerTeams().find(entry => entry.id === legacy.id).sourceGuide, undefined);
  assert.equal(malformed.sourceGuide, undefined);
  assert.deepEqual(await importPlayerTeams(exportPlayerTeams(), saved.id, () => true), { added: 3, copies: 3 });
  assert.equal(readPlayerTeams().filter(entry => entry.sourceGuide?.teamId === "board").length, 2);
});

test("a second tab cannot overwrite a newer manual save with an outdated board", async t => {
  useStorage(t);
  const first = await savePlayerTeam(team);
  const newer = await savePlayerTeam({ ...first, notes: "newer" });
  await assert.rejects(savePlayerTeam({ ...first, notes: "older" }), /已在另一页更新/);
  assert.deepEqual(readPlayerTeams(), [newer]);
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

test("only a matching guide can offer a saved position, and reset keeps its revision", () => {
  const legacy = { ...team, id: "legacy", revision: 1 };
  const differentGuide = { ...team, id: "other", sourceGuide: { ...sourceGuide, teamId: "other" } };
  const otherStage = { ...team, id: "early", sourceGuide: { ...sourceGuide, href: sourceGuide.href + "&stage=early" } };
  const edited = { ...team, name: "调整过名字", sourceGuide, revision: 4, notes: "我的备注",
    instrumentPositions: { maracas: 7 }, pieces: [{ ...piece, position: 12, items: ["other-item"] }] };
  const older = { ...edited, id: "older", revision: 2 };
  const restored = findPlayerGuideTeam([legacy, otherStage, differentGuide, edited, older],
    { ...sourceGuide, href: sourceGuide.href + "&from=%2F" });
  assert.equal(restored, edited);
  assert.equal(findPlayerGuideTeam([differentGuide, legacy, { ...legacy, id: "older-legacy" }], sourceGuide), undefined);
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
