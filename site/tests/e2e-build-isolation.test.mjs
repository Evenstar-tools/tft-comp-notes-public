import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { isolateBuild } from "../scripts/isolate-build.mjs";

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
  // Exercise the config path without listening on a port or creating a test site.
  const launcher = new URL("../scripts/isolate-build.mjs", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { access } from "node:fs/promises";
    import { previewDistDir } from ${JSON.stringify(launcher)};
    process.argv = [process.execPath, "node_modules/next/dist/bin/next", "start"];
    delete process.env.TFT_E2E_BUILD;
    process.env.SITE_ORIGIN = "https://tftnotes.com";
    process.env.DATABASE_URL = "libsql://example.invalid";
    assert.equal(await previewDistDir(), undefined);
    process.env.SITE_ORIGIN = "http://127.0.0.1:5186";
    const dir = await previewDistDir();
    assert.match(dir, /^out[/]runtime-[a-zA-Z0-9]{6}$/);
    assert.equal(await previewDistDir(), dir);
    await access(dir + "/server/app/items.html");
    await assert.rejects(access(dir + "/server/app/read/home/home.html"));
    process.stdout.write(dir);
  `], { cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(child.status, 0, child.stderr);
  await assert.rejects(access(join(root, child.stdout)), { code: "ENOENT" });
  for (const file of built) assert.equal(await readFile(join(a, file), "utf8"), "compiled");
  for (const file of cached) {
    await assert.rejects(access(join(a, file)), { code: "ENOENT" });
    await put(a, file, "first database");
    await assert.rejects(access(join(b, file)), { code: "ENOENT" });
    assert.equal(await readFile(join(source, file), "utf8"), "old database");
  }
});
