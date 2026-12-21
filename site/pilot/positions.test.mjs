import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { candidate } from "./base.mjs";
import { admin, guest, start, compile } from "./runtime.mjs";
import { backup, restoreEmpty } from "./archive.mjs";
import { checkCutover, inspectBoard } from "./preflight.mjs";
import { pilot, pilotLink, changesPath, checkedLayout, preflight, projectChange, scope } from "../domain/position-pilot.ts";
import { applyBoardLayout, boardLayout } from "../domain/published-board-layout.ts";
import { published, state } from "./storage.mjs";

const moved = (base, n) => {
  const layout = structuredClone(base);
  layout.pieces.find(p => p.unitId === "jinx").position = n;
  return layout;
};

test("trial accepts only the same-site level-eight link and valid, position-only changes", async () => {
  const { base, team } = await candidate();
  const path = pilot.href + "&from=%2F%23guide-card-patch&stage=late#guide";
  assert.equal(pilotLink("https://tftnotes.com" + path), path);
  for (const bad of ["//tftnotes.com" + path, "https://example.org" + path, path.replace("lv8", "lv9-rell"),
    pilot.href + "&from=%2F%2Fexample.org", pilot.href + "&ownerEdit=1", pilot.href + "&team=lv8", "/editor"]) {
    assert.equal(pilotLink(bad), undefined, bad);
  }
  const layout = moved(base, 22);
  const change = { scope, base, version: 1, layout };
  assert.equal(preflight(team, change), "overlay");
  assert.equal(preflight(applyBoardLayout(team, layout), change), "included");
  assert.equal(preflight(team, { ...change, scope: scope.replace("s19", "s20") }), "conflict");
  const revised = structuredClone(team);
  const piece = revised.pieces.find(p => p.unitId === "jinx");
  piece.items = ["new-item"];
  const other = revised.pieces.find(p => p.unitId === "braum");
  other.position = 0;
  const merged = applyBoardLayout(revised, projectChange(change, revised));
  const expected = structuredClone(revised);
  expected.pieces.find(p => p.unitId === "jinx").position = 22;
  assert.deepEqual(merged, expected);
  piece.position = 26;
  assert.equal(preflight(revised, change), "conflict");
  piece.unitId = "other";
  assert.equal(preflight(revised, change), "conflict");
  const withInstrument = { ...base, instrumentPositions: { maracas: 22 } };
  assert.throws(() => checkedLayout(moved(withInstrument, 22), withInstrument));
  assert.throws(() => checkedLayout({ ...base, instrumentPositions: { invented: 16 } }, base));
});

test("two Workers and isolated D1: auth, races, draft privacy, cutover, restore, retry and recovery", async t => {
  const dir = await mkdtemp(join(tmpdir(), "tft-positions-"));
  const code = crypto.randomUUID(), password = crypto.randomUUID(), file = join(dir, "backup.bin");
  const compiled = await compile(false);
  const settings = { compiled, code, sockets: false, store: join(dir, "d1") };
  let site = await start(settings);
  t.after(async () => {
    await site.mf.dispose();
    await rm(dir, { force: true, recursive: true });
  });
  const { board } = site;
  const read = (path = changesPath, options) => site.reader.fetch(guest + path, options);
  const publicFetch = (address, init) => site.reader.fetch(address, init);
  const changes = async () => (await (await read()).json()).change;
  const api = (path, session, body, extra = {}) => site.owner.fetch(admin + "/api/" + path, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Origin: admin, ...session, ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const login = async () => {
    const r = await api("login", null, { code });
    assert.equal(r.status, 200);
    const cookie = r.headers.get("set-cookie");
    assert.match(cookie, /^__Host-/);
    assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(cookie, /Domain=/);
    return { Cookie: cookie.split(";")[0], "X-CSRF-Token": (await r.json()).csrf };
  };
  const job = (action, revision, layout = moved(board.base, 22)) => ({
    baseline: board.baseline, scope, revision, action, layout, operation: crypto.randomUUID(),
  });
  const total = async () => (await site.db.prepare("SELECT COUNT(*) AS n FROM edits").first()).n;
  assert.equal((await api("state")).status, 401);
  assert.equal((await api("save", { Cookie: "tft_session=old" }, job("publish", 0))).status, 401);
  assert.equal((await read(changesPath + "&draft=1")).status, 400);
  assert.equal((await read(changesPath, { method: "POST" })).status, 405);
  assert.equal((await read("/api/state")).status, 404);
  assert.equal((await read("/api/save", { method: "POST" })).status, 405);
  const one = await login(), two = await login();
  assert.equal((await api("save", one, job("publish", 0), { Origin: guest })).status, 403);
  assert.equal((await api("save", one, job("publish", 0), { "X-CSRF-Token": "" })).status, 403);
  const forged = moved(board.base, 22);
  forged.pieces[0].items = [];
  for (const bad of [forged, moved(board.base, 23), moved(board.base, 28), moved(board.base, 1.5), { pieces: [] }]) {
    assert.equal((await api("save", one, job("publish", 0, bad))).status, 400);
  }
  assert.equal((await api("save", one, { ...job("publish", 0), baseline: "stale" })).status, 409);
  assert.equal(await total(), 0);
  const draft = job("draft", 0);
  assert.equal((await api("save", one, draft)).status, 200);
  const fromTwo = await (await api("state", two)).json();
  assert.deepEqual(fromTwo.draft.layout, draft.layout);
  assert.equal(await changes(), null);
  assert.equal((await (await api("save", one, job("draft", 1))).json()).unchanged, true);
  assert.equal(await total(), 1);
  const publish = job("publish", 1);
  const concurrent = await Promise.all([one, two].map(s => api("save", s, publish)));
  assert.deepEqual(concurrent.map(r => r.status), [200, 200]);
  assert.equal(await total(), 2);
  assert.equal((await api("save", two, { ...publish, layout: moved(board.base, 26) })).status, 409);
  const first = await changes();
  assert.deepEqual(Object.keys(first).sort(), ["base", "layout", "scope", "version"]);
  assert.deepEqual(first.layout, draft.layout);
  assert.equal((await read()).headers.get("cache-control"), "no-store");
  assert.equal((await api("save", one, job("publish", 1, moved(board.base, 26)))).status, 409);
  assert.equal(await total(), 2);
  assert.equal((await inspectBoard(guest, publicFetch, board)).status, "overlay");
  await assert.rejects(checkCutover(guest, async () => {
    const a = job("publish", 2, moved(board.base, 26)), b = job("publish", 2, moved(board.base, 20));
    const statuses = await Promise.all([a, b].map(async input => (await api("save", one, input)).status));
    assert.deepEqual(statuses.sort(), [200, 409]);
  }, publicFetch, board), /又有发布/);
  assert.equal(await total(), 3);
  const rollback = job("restore", 3);
  delete rollback.layout;
  rollback.target = 1;
  assert.equal((await api("save", two, rollback)).status, 404);
  rollback.target = 2;
  assert.equal((await api("save", two, rollback)).status, 200);
  assert.equal(await total(), 4);
  assert.deepEqual(await changes(), { ...first, version: 4 });
  assert.equal((await api("logout", one, {})).status, 200);
  assert.equal((await api("state", one)).status, 401);
  await site.db.prepare("UPDATE sessions SET expires=0").run();
  assert.equal((await api("save", two, job("publish", 4))).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await api("login", null, { code: "invalid" })).status, 401);
  assert.equal((await api("login", null, { code })).status, 429);
  assert.equal(await backup(site.db, board, file, password), 4);
  assert.equal((await readFile(file)).includes(Buffer.from("jinx")), false);
  await assert.rejects(restoreEmpty(site.db, file, password), /空试点库/);
  const before = await state(site.db, board);
  await site.mf.dispose();
  site = await start({ ...settings, flags: { WRITES_DISABLED: "1", READS_DISABLED: "1" } });
  assert.equal((await read()).status, 503);
  assert.equal(await total(), 4);
  await site.mf.dispose();
  site = await start(settings);
  assert.deepEqual(await changes(), { ...first, version: 4 });
  await site.mf.dispose();
  site = await start({ ...settings, store: false, code: "" });
  assert.equal((await api("login", null, { code })).status, 503);
  await assert.rejects(restoreEmpty(site.db, file, "incorrect-" + password));
  assert.equal(await total(), 0);
  const recovered = await restoreEmpty(site.db, file, password);
  assert.deepEqual(await state(site.db, recovered), before);
  const live = await published(site.db);
  const restored = applyBoardLayout(recovered.team, live.layout);
  assert.deepEqual(boardLayout(restored), first.layout);
  assert.deepEqual(restored, applyBoardLayout(board.team, draft.layout));
  const stats = await site.db.prepare("SELECT rev FROM edits WHERE scope=? AND action <> 'draft' ORDER BY rev DESC LIMIT 1").bind(scope).all();
  assert.equal(stats.results[0].rev, 4);
  t.diagnostic("D1 local, indexed head read: " + stats.meta.rows_read + " rows");
});
