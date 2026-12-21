import test from "node:test";
import assert from "node:assert/strict";
import { libraryRead, searchRead } from "../domain/cloudflare-reads.mjs";

test("public Worker snapshots serve the hero list and plain searches without swallowing filters", () => {
  const url = path => new URL(path, "https://example.test");
  const term = "/api/search/common/" + encodeURIComponent("金克丝");
  const searches = new Map([[term, 0]]);
  assert.equal(libraryRead(url("/?view=hero-augments&rum_ignore=1")), "hero-augments");
  assert.equal(libraryRead(url("/?view=hero-augments&stage=2")), undefined);
  assert.equal(libraryRead(url("/items?item=tear")), undefined);
  assert.equal(searchRead(url(term), searches), 0);
  assert.equal(searchRead(url("/api/search?q=金克丝&rum_ignore=1"), searches), 0);
  assert.equal(searchRead(url("/api/search?q=金克丝&exclude=jinx"), searches), undefined);
  assert.equal(searchRead(url("/api/search?q=金克丝&q=其他"), searches), undefined);
});
