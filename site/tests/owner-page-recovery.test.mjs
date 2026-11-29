import assert from "node:assert/strict";
import test from "node:test";
import { reconcilePage } from "../components/owner-page-recovery.ts";

test("刷新或旧修订号重试时保留两侧各自编辑的字段", () => {
  const base = { introTitle: "标题", intro: "说明" };
  const local = { revision: 1, base, working: { ...base, intro: "本机说明" } };
  const result = reconcilePage(local, { revision: 2, published: base, draft: { ...base, introTitle: "云端标题" } });
  assert.deepEqual(result.working, { introTitle: "云端标题", intro: "本机说明" });
  assert.deepEqual(result.conflicts, []);
});

test("同一处改成不同值时同时交出两份文字，由站主决定", () => {
  const base = { introTitle: "标题", intro: "说明" };
  const local = { revision: 1, base, working: { ...base, intro: "" } };
  const result = reconcilePage(local, { revision: 3, published: { ...base, intro: "已发布" } });
  assert.deepEqual(result.conflicts, [{ name: "intro", local: "", cloud: "已发布" }]);
  assert.equal(result.working.intro, "");
});
