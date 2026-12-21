import { test } from "node:test";
import assert from "node:assert/strict";
import { start } from "../pilot/runtime.mjs";
import { drain } from "./sample.mjs";
import { feed } from "./records.mjs";
import { planCreatedSample, createdSampleStatements, createdSampleStatus } from "./created-sample.mjs";

const id = "created-guide", edition = "live", build = "test-build";
const meta = {
  patch: { seasonId: edition, build, queue: "1100", metaTftPatch: {patch: "19.2", bPatch: "b"},
    patchWindowDays: 30, tierFilter: ["MASTER", "DIAMOND"], label: "19.2b" },
  ids: { ashe: "Ashe", braum: "Braum", elise: "Elise" }, itemIds: { crest: "Emblem" },
};
const board = { id, edition, build, catalog: { units: Object.keys(meta.ids), items: { crest: "emblem", bow: "component" } } };
const lineup = (tank = "braum") => ({ pieces: ["ashe", tank].map((unitId, position) =>
  ({ unitId, position, stars: 2, items: [] })), conditions: [] });
const plan = (layout, active, action = "publish") => planCreatedSample({ board, layout, active, action, meta });

test("created boards use only exact, current, published lineups", () => {
  assert.equal(planCreatedSample({action: "draft"}), null);
  assert.deepEqual(createdSampleStatements(null, {}, null), []);
  const layout = lineup();
  const publish = plan(layout);
  assert.equal(publish.queued, true);
  assert.equal(publish.changed, true);
  assert.equal(publish.sample, null);
  const params = new URLSearchParams(publish.query.params);
  assert.deepEqual(params.getAll("unit_unique"), ["Ashe-1", "Braum-1"]);
  assert.equal(params.get("level"), "2");
  assert.equal(params.get("rank"), "DIAMOND,MASTER");
  assert.equal(params.get("b_patch"), "b");
  layout.conditions.push({ kind: "option", itemId: "crest", recipientId: "ashe" });
  assert.equal(plan(layout, publish).queued, false);
  layout.conditions[0].kind = "required";
  const required = plan(layout, publish, "resolve");
  assert.equal(required.queued, true);
  assert.equal(new URLSearchParams(required.query.params).get("sf[0][and][0][unit_item_unique]"), "Ashe-1&Emblem-1");
  assert.throws(() => plan(lineup("ashe")), /英雄编号/);
  for (const bad of [{ build: "old" }, { team: { flexSlots: [{}] } }])
    assert.throws(() => planCreatedSample({ board: {...board, ...bad}, layout, meta, action: "publish" }), e => e.status === 400);
  const exact = { counts: [1,0,0,0,0,0,0,0], build, at: Date.now(), flex: false };
  for (const wrong of [{ build: "old" }, { flex: true }, { counts: [1,2] }, { counts: [0,0,0,0,-1,1,1,1] }]) {
    const sample = { ...exact, ...wrong };
    assert.deepEqual(createdSampleStatus({ sample, build }), { state: "unavailable", games: null });
    assert.equal(plan(lineup(), { ...publish, sample }).sample, null);
  }
});

test("created feed and existing queue keep retries, reject stale writes and distinguish zero games", async t => {
  const { db, mf } = await start({ ui: false, sockets: false });
  t.after(() => mf.dispose());
  const active = async () => JSON.parse(await feed(db, edition)).boards[id];
  const job = () => db.prepare("SELECT * FROM collection WHERE id=?").bind(id).first();
  const status = async () => createdSampleStatus({ sample: (await active())?.sample, job: await job(), build });
  const statements = (version, p) => createdSampleStatements(db, { id, edition, version }, p);
  async function publish(version, layout, action) {
    const p = plan(layout, await active(), action);
    const { changed, signature, sample } = p;
    const body = JSON.stringify({ boards: { [id]: { version, changed, signature, sample } } });
    await db.batch([db.prepare("INSERT OR REPLACE INTO feed(edition, body) VALUES(?,?)").bind(edition, body),
      ...statements(version, p)]);
    return p;
  }
  const first = await publish(1, lineup());
  assert.deepEqual(await status(), { state: "pending", games: null });
  await drain(db, id, async () => Response.json({ data: [], filter_adjustment: true }));
  assert.deepEqual(await status(), { state: "retry", games: null });
  const failed = await job();
  const edit = lineup();
  edit.notes = "只改展示";
  edit.pieces.reverse();
  Object.assign(edit.pieces[0], { items: ["bow"], stars: 3, position: 7 });
  assert.equal((await publish(2, edit)).queued, false);
  assert.deepEqual(await job(), { ...failed, rev: 2 });
  const lost = plan(lineup("elise"));
  await db.batch([...statements(2, lost), ...statements(3, lost)]); // Wrong signature or revision.
  assert.deepEqual(await job(), { ...failed, rev: 2 });

  await db.prepare("UPDATE collection SET due=0 WHERE id=?").bind(id).run();
  const row = { units_traits: "Braum&Ashe|x", placement_count: [1,0,0,0,0,0,0,1], total_games: 2 };
  await drain(db, id, async () => {
    await publish(3, lineup("elise"));
    return Response.json({ data: [row] });
  });
  assert.equal((await active()).sample, null);
  assert.equal((await job()).attempt, 0);
  await drain(db, id, async () => Response.json({ data: [row] })); // Different roster.
  assert.deepEqual(await status(), { state: "empty", games: 0 });
  assert.equal((await publish(4, lineup("elise"))).queued, false);
  assert.equal(await job(), null);
  assert.equal((await publish(5, lineup(), "restore")).queued, true);
  await drain(db, id, async () => Response.json({ data: [row] }));
  assert.deepEqual(await status(), { state: "ready", games: 2 });
  assert.equal((await publish(6, edit)).queued, false);
  await db.batch(statements(1, first));
  assert.deepEqual((await active()).sample.counts, row.placement_count);
  assert.equal(await job(), null);

  // A missing result with no pending job must not trigger a fresh lookup on a cosmetic edit.
  await db.prepare("UPDATE feed SET body=json_remove(body,?) WHERE edition=?")
    .bind('$.boards."' + id + '".sample', edition).run();
  assert.equal((await publish(7, lineup())).queued, false);
  assert.deepEqual(await status(), { state: "unavailable", games: null });
});
