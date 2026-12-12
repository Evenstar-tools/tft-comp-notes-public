import assert from "node:assert/strict";
import { test } from "node:test";
import { comparePublishedEdits, pullPublishedEdits } from "../scripts/pull-published-owner-edits.mjs";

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

test("the pre-merge comparison identifies board and text changes without exposing their values", () => {
  const a = { ...payload, ownerRevision: 3, boards: [{ sectionId: "ashe", teamId: "lv6", effective: { pieces: [] } }],
    content: { guides: [{ sectionId: "ashe", fields: { opening: "old" } }] } };
  const b = structuredClone(a);
  assert.deepEqual(comparePublishedEdits(a, b), []);
  b.content.guides[0].fields.opening = "new";
  b.boards[0].effective.pieces.push({ unitId: "ashe" });
  b.ownerRevision++;
  assert.deepEqual(comparePublishedEdits(a, b), ["棋盘/ashe/lv6.effective.pieces", "攻略/ashe.opening", "ownerRevision"]);
  assert.ok(comparePublishedEdits(payload, payload).includes("正文修订未确认"));
});

test("production credentials never go to another origin or a local fixture", async () => {
  const request = () => assert.fail("unexpected request");
  const credentials = { code: "fixture-code" };
  await assert.rejects(pullPublishedEdits("https://example.org", credentials, request), /导出入口/);
  await assert.rejects(pullPublishedEdits("http://127.0.0.1:5173", credentials, request), /隔离库凭据/);
  await assert.rejects(pullPublishedEdits("https://tftnotes.com", { cookie: "fixture" },
    () => Response.json({ ...payload, content: {} })), /保留上次备份/);
});
