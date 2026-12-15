import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { isolateBuild } from "./e2e/support/isolate-build.mjs";

test("并行验收共享编译结果，不读旧页面、接口或彼此的增量缓存", async t => {
  const root = await mkdtemp(join(tmpdir(), "tft-isolate-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const source = join(root, ".next");
  const put = async (dir, path, text) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text, "utf8");
  };
  await put(source, "prerender-manifest.json", JSON.stringify({ routes: { "/items": {} } }));
  const built = ["server/app/items.html", "server/app/items.segments/_tree.segment.rsc", "server/app/read/home/[view]/page.js"];
  const cached = ["server/app/read/home/home.html", "server/app/read/home/home.rsc", "server/app/read/home/home.meta",
    "server/app/read/home/home.segments/_tree.segment.rsc", "server/app/api/item-guide-uses/a.body", "cache/fetch-cache/sample"];
  for (const file of built) await put(source, file, "compiled");
  for (const file of cached) await put(source, file, "old database");
  const [a, b] = await Promise.all([isolateBuild(source, root), isolateBuild(source, root)]);
  assert.notEqual(a, b);
  for (const file of built) assert.equal(await readFile(join(a, file), "utf8"), "compiled");
  for (const file of cached) {
    await assert.rejects(access(join(a, file)), { code: "ENOENT" });
    await put(a, file, "first database");
    await assert.rejects(access(join(b, file)), { code: "ENOENT" });
    assert.equal(await readFile(join(source, file), "utf8"), "old database");
  }
});
