import assert from "node:assert/strict";
import { test } from "node:test";
import { pullPublishedEdits } from "../scripts/pull-published-owner-edits.mjs";

const payload = { schemaVersion: 1, publicationId: "pub", seasonId: "s19-pbe", build: "6045507",
  boards: [], content: { guides: [] } };

test("a cloud backup uses an existing session for the single read-only export", async () => {
  let count = 0;
  const snapshot = await pullPublishedEdits("https://tftnotes.com", { cookie: "test-session=example" }, (url, options) => {
    count++;
    assert.equal(url, "https://tftnotes.com/api/owner/export?rum_ignore=1");
    assert.equal(options.method, undefined);
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Cookie, "test-session=example");
    return Response.json(payload);
  });
  assert.equal(count, 1);
  assert.deepEqual(snapshot, payload);
});

test("production credentials never go to another origin or a local fixture", async () => {
  const request = () => assert.fail("unexpected request");
  const credentials = { code: "fixture-code" };
  await assert.rejects(pullPublishedEdits("https://example.org", credentials, request), /导出入口/);
  await assert.rejects(pullPublishedEdits("http://127.0.0.1:5173", credentials, request), /隔离库凭据/);
  await assert.rejects(pullPublishedEdits("https://tftnotes.com", { cookie: "fixture" },
    () => Response.json({ ...payload, content: {} })), /保留上次备份/);
});
