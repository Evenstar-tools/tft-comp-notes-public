import assert from "node:assert/strict";
import test from "node:test";
import { readPublishedGuideRows } from "../server/publication-read.ts";
import { getDatabaseClient } from "../server/runtime-db.ts";

test("reads an internally consistent published view and only sends its body when the version changes", async () => {
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "file::memory:";
  let client;
  try {
    const empty = await readPublishedGuideRows();
    assert.deepEqual(empty, {
      board_id: null, owner_revision: 0, body: null, has_document: 0, owner_rows: "[]", legacy_bindings: "{}",
    });
    client = await getDatabaseClient();
    await client.batch([
      "INSERT INTO settings VALUES ('published_id','board-1'), ('binding:board-1','{\"textId\":\"caption\"}'), ('document_draft','private')",
      "INSERT INTO snapshots VALUES ('board-1','{\"id\":\"board-1\"}','now')",
      `INSERT INTO owner_content VALUES ('s19','home',2,1,'{"intro":"live"}','{"intro":"draft"}')`,
      `INSERT INTO owner_content VALUES ('s19','guide',2,1,'{}','{"title":"draft"}')`,
    ], "write");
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
      board_id: "board-1", owner_revision: 4, body: null, has_document: null, owner_rows: null, legacy_bindings: null,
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
  } finally {
    client?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});
