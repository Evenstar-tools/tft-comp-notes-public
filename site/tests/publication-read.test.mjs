import assert from "node:assert/strict";
import test from "node:test";
import { publicReadPath } from "../domain/public-read.ts";
import { readPublishedGuideRows } from "../server/publication-read.ts";
import { getDatabaseClient } from "../server/runtime-db.ts";
import { webGuideRecording, withWebGuideRecording } from "../server/web-guide-recording.ts";

test("edge query objects without an iterator keep visitor routes usable and private queries separate", () => {
  const edge = raw => {
    const params = new URLSearchParams(raw);
    return { get: params.get.bind(params), forEach: params.forEach.bind(params) };
  };
  const guides = new Set(["juggernaut-graves/lv8-pentakill-rock", "test/a"]);
  const read = (path, query) => publicReadPath(path, edge(query), guides);
  assert.equal(read("/", "rum_ignore=1"), "/read/home/home");
  assert.equal(read("/", "view=tier-wall&utm_source=x"), "/read/home/tiers");
  assert.equal(read("/guides/ocean-graves", "team=lv8-pentakill-rock"), undefined);
  assert.equal(read("/guides/juggernaut-graves", "team=lv8-pentakill-rock"), "/read/guide/juggernaut-graves/lv8-pentakill-rock");
  for (const query of ["view=tier-wall&view=comp-trends", "ownerEdit=1", "q=foo", "view=other"]) {
    assert.equal(read("/", query), undefined);
  }
  assert.equal(read("/guides/test", "team=a&team=b"), undefined);
  assert.equal(publicReadPath("/items", {}, guides), undefined);
  assert.equal(publicReadPath("/", {}, guides), undefined);
});

test("reads an internally consistent published view and only sends its body when the version changes", async t => {
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "file::memory:";
  let client;
  try {
    const empty = await readPublishedGuideRows();
    assert.deepEqual(empty, {
      board_id: null, owner_revision: 0, body: null, has_document: 0, owner_rows: "[]", legacy_bindings: "{}", web_publications: "[]",
    });
    client = await getDatabaseClient();
    await client.batch([
      "INSERT INTO settings VALUES ('published_id','board-1'), ('binding:board-1','{\"textId\":\"caption\"}'), ('document_draft','private')",
      "INSERT INTO snapshots VALUES ('board-1','{\"id\":\"board-1\"}','now')",
      `INSERT INTO owner_content VALUES ('s19','home',2,1,'{"intro":"live"}','{"intro":"draft"}')`,
      `INSERT INTO owner_content VALUES ('s19','guide',2,1,'{}','{"title":"draft"}')`,
    ], "write");
    const stalled = t.mock.method(client, "execute", () => new Promise(() => {}));
    await assert.rejects(readPublishedGuideRows(empty, 5), /读取超时/);
    stalled.mock.restore();
    const live = await readPublishedGuideRows(empty);
    assert.equal(live.board_id, "board-1");
    assert.equal(live.owner_revision, 4);
    assert.equal(live.has_document, 1);
    assert.deepEqual(JSON.parse(live.body), { id: "board-1" });
    assert.deepEqual(JSON.parse(live.legacy_bindings), { "binding:board-1": '{"textId":"caption"}' });
    assert.deepEqual(JSON.parse(live.owner_rows).sort((a, b) => a.target.localeCompare(b.target)), [
      { scope: "s19", target: "guide", published: "{}" },
      { scope: "s19", target: "home", published: '{"intro":"live"}' },
    ]);

    await client.execute("UPDATE owner_content SET revision=3, drafts='{}' WHERE target='home'");
    assert.deepEqual(await readPublishedGuideRows(live), {
      board_id: "board-1", owner_revision: 4, body: null, has_document: null, owner_rows: null, legacy_bindings: null, web_publications: null,
    });
    await client.execute("UPDATE owner_content SET published='{}', published_revision=2 WHERE target='home'");
    const edited = await readPublishedGuideRows(live);
    assert.equal(edited.owner_revision, 5);
    assert.equal(JSON.parse(edited.owner_rows).find(row => row.target === "home").published, "{}");
    await client.execute("INSERT INTO owner_content VALUES ('s19-current','guide',1,0,'{}','{}')");
    const cleared = await readPublishedGuideRows(edited);
    assert.equal(cleared.owner_revision, 6);
    assert.ok(JSON.parse(cleared.owner_rows).some(row => row.scope === "s19-current" && row.published === "{}"));
    await client.execute("UPDATE settings SET value='board-2' WHERE key='published_id'");
    const revised = await readPublishedGuideRows(cleared);
    assert.equal(revised.board_id, "board-2");
    assert.equal(revised.body, null);
    assert.ok(revised.owner_rows);

    await t.test("the public snapshot includes only recorded publications for known live web guides", async () => {
      const snapshot = { id: "live", webGuides: [{ id: "web-guide", team: { id: "main-board" } }] };
      await client.batch([
        "UPDATE settings SET value='live' WHERE key='published_id'",
        { sql: "INSERT INTO snapshots VALUES (?,?,?)", args: [snapshot.id, JSON.stringify(snapshot), "2026-12-05T12:00:00Z"] },
        ...[
          ["a", "web-guide", "publish", "main-board", Date.parse("2026-12-05T09:00:00Z")],
          ["b", "web-guide", "draft", "draft-board", Date.parse("2026-12-05T12:00:00Z")],
          ["c", "offline-guide", "publish", "offline-board", Date.parse("2026-12-05T11:00:00Z")],
        ].map(([id, slug, kind, teamId, at]) => ({
          sql: "INSERT INTO owner_content_revisions VALUES (?,'web_guide',?,?,1,?,?, 'author', '站主', ?)",
          args: [id, slug, slug, kind, JSON.stringify({ boards: [{ team: { id: teamId, notes: "非公开历史详情" } }] }), at],
        })),
      ], "write");
      const live = await readPublishedGuideRows();
      const events = JSON.parse(live.web_publications);
      assert.deepEqual(events, [{
        slug: "web-guide", at: Date.parse("2026-12-05T09:00:00Z"), teamIds: ["main-board"],
      }]);
      const current = withWebGuideRecording(snapshot.webGuides[0], webGuideRecording(events).get("web-guide"));
      assert.equal(current.recordedAt, "2026-12-05T09:00:00.000Z");
      assert.equal(current.team.recordedAt, current.recordedAt);
      assert.equal((await readPublishedGuideRows(live)).web_publications, null);
    });
  } finally {
    client?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});


test("republishing the same boards keeps their clocks while an added board gets its own", () => {
  const firstAt = "2026-12-04T09:00:00.000Z";
  const variantAt = "2026-12-05T09:00:00.000Z";
  const editedAt = "2026-12-06T09:00:00.000Z";
  const first = { id: "guide", team: { id: "one", updatedAt: firstAt }, teams: [{ id: "one", updatedAt: firstAt }] };
  const published = withWebGuideRecording(first, undefined, undefined, { at: firstAt, first: true });
  const variant = { id: "two", updatedAt: firstAt };
  const revised = withWebGuideRecording({ ...first, teams: [...first.teams, variant] }, undefined, published, { at: variantAt, first: false });
  assert.equal(revised.recordedAt, firstAt);
  assert.deepEqual(revised.teams.map(team => team.recordedAt), [firstAt, variantAt]);
  const edited = { ...first, teams: revised.teams.map(({ id }) => ({ id, updatedAt: editedAt })) };
  const republished = withWebGuideRecording(edited, undefined, revised, { at: editedAt, first: false });
  assert.deepEqual(republished.teams.map(team => team.recordedAt), [firstAt, variantAt]);
});
