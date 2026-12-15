import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import trends from "../data/comp-trends.json" with { type: "json" };
import { bundledFamily, fastGuideFamily, fastPaths, onlyFastChanges, verifyFastRelease } from "../domain/fast-release.ts";
import { deploymentMode, promoteRuntime } from "../scripts/promote-runtime.mjs";
import { activeFast, activateFast, readFastTrends } from "../server/fast-release.ts";
import { deliverFast } from "../server/fast-delivery.ts";
import { GET as health } from "../app/api/health/data/route.ts";
import { getDatabaseClient } from "../server/runtime-db.ts";
import { unpackPublicPagePayload } from "../lib/public-page-payload.ts";
import { checkDataFreshness, moduleReceipt } from "../domain/data-freshness.ts";

function nextBatch(minutes) {
  const batch = structuredClone({ family: bundledFamily, trends });
  const at = Date.parse(bundledFamily.updatedAt) + minutes * 60_000;
  const latest = batch.trends.batches.at(-1);
  const before = latest.id;
  latest.familyUpdatedAt = batch.family.updatedAt = new Date(at).toISOString();
  latest.capturedAt = new Date(at - 1000).toISOString();
  latest.id = "sample-" + at;
  for (const series of batch.trends.series) {
    for (const point of series.points) if (point.batchId === before) point.batchId = latest.id;
  }
  return batch;
}

test("only paired fast changes can skip the whole site deployment", () => {
  assert.ok(onlyFastChanges([...fastPaths].reverse()));
  assert.ok(!onlyFastChanges(fastPaths.slice(0, 1)));
  for (const other of ["site/data/guide-placement.json", "site/data/current-patch.json", "site/app/page.tsx"]) {
    assert.ok(!onlyFastChanges([...fastPaths, other]));
  }
});

test("only the current main can deliver a pair and the credentials have separate destinations", async () => {
  const env = {
    GITHUB_REPOSITORY: "Evenstar-tools/tft-comp-notes-public", GITHUB_EVENT_NAME: "push",
    GITHUB_REF: "refs/heads/main", GITHUB_SHA: "a".repeat(40), TFT_RUNTIME_BRANCH: "edge-runtime",
    TFT_RUNTIME_PUSH_TOKEN: randomUUID(), TFT_FAST_RELEASE_TOKEN: randomUUID(),
    MAIN_TITLE: "chore(data): 刷新 fast 战绩（2026-12-15） (#528)",
  };
  const comparison = { status: "ahead", behind_by: 0, files: fastPaths.map(filename => ({ filename, status: "modified" })) };
  const writes = [];
  const fake = async (address, options) => {
    const { pathname, host } = new URL(address);
    assert.equal(options.redirect, "error");
    if (host === "api.github.com") {
      assert.equal(options.headers.Authorization, "Bearer " + env.TFT_RUNTIME_PUSH_TOKEN);
      if (pathname.includes("/compare/")) return Response.json(comparison);
      if (options.method === "PATCH") {
        assert.ok(pathname.endsWith("/git/refs/heads/edge-runtime"));
        writes.push(JSON.parse(options.body));
      } else assert.ok(pathname.endsWith("/git/ref/heads/main"));
      return Response.json({ object: { sha: env.GITHUB_SHA } });
    }
    assert.equal(address, "https://tftnotes.com/api/fast-release");
    assert.equal(options.headers.Authorization, "Bearer " + env.TFT_FAST_RELEASE_TOKEN);
    assert.equal(options.method, "POST");
    assert.deepEqual(Object.keys(JSON.parse(options.body)), ["family", "trends"]);
    writes.push("pair");
    return Response.json({ updatedAt: bundledFamily.updatedAt });
  };
  const readback = async expected => {
    assert.deepEqual(Object.keys(expected.modules), ["guide-family-stats", "comp-trends"]);
    return { ok: true, state: "exact" };
  };
  await assert.rejects(promoteRuntime({ ...env, GITHUB_EVENT_NAME: "pull_request" }, fake, readback));
  assert.equal(await promoteRuntime({ ...env, GITHUB_SHA: "b".repeat(40) }, fake, readback), "superseded");
  assert.deepEqual(writes, []);
  assert.equal(await promoteRuntime(env, fake, readback), "fast");
  assert.equal(deploymentMode(comparison, "手工修改"), "build");
  assert.throws(() => deploymentMode({ status: "diverged" }, env.MAIN_TITLE));
  comparison.files.push({ filename: "site/data/guide-placement.json", status: "modified" });
  assert.equal(await promoteRuntime(env, fake, readback), "build");
  assert.deepEqual(writes, ["pair", { sha: env.GITHUB_SHA, force: false }]);
});

test("a broken pair cannot replace the live batch or owner edits", async t => {
  const env = { DATABASE_URL: process.env.DATABASE_URL, TFT_FAST_RELEASE_TOKEN: process.env.TFT_FAST_RELEASE_TOKEN };
  // The transaction and its reader use different SQLite connections within this process.
  process.env.DATABASE_URL = "file::memory:?cache=shared";
  delete process.env.TFT_FAST_RELEASE_TOKEN;
  const db = await getDatabaseClient();
  t.after(async () => {
    db.close();
    for (const [key, old] of Object.entries(env)) {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    }
  });
  const a = nextBatch(15);
  const b = nextBatch(30);
  const now = Date.parse(b.family.updatedAt);
  t.mock.method(Date, "now", () => now);
  const token = randomUUID();
  let invalidations = 0;
  function post(value, auth = token) {
    return deliverFast(new Request("https://test.invalid/api/fast-release", {
      method: "POST", body: JSON.stringify(value),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + auth },
    }), () => { invalidations++; });
  }
  assert.equal((await post(a)).status, 404);
  process.env.TFT_FAST_RELEASE_TOKEN = token;
  assert.equal((await post(a, randomUUID())).status, 401);
  assert.equal((await post("a".repeat(2 * 1024 * 1024))).status, 413);
  assert.equal(invalidations, 0);
  assert.equal(await activeFast(), undefined);
  await db.execute("INSERT INTO settings (key, value) VALUES ('published_id','owner-version')");
  await db.execute("INSERT INTO owner_content VALUES('home', 'recommend', 2, 1, 'S', '草稿')");
  for (const mutate of [
    pack => { pack.family.build = "wrong"; },
    pack => { pack.family.statsUrl += "&rank=other"; },
    pack => { pack.trends.batches.at(-1).familyUpdatedAt = bundledFamily.updatedAt; },
    pack => { pack.family.rows.pop(); },
    pack => { pack.family.rows[0].teamId = "bad-board"; },
    pack => { pack.family.rows[0].games++; },
    pack => { pack.family.rows[0].mean = 1.12345; },
    pack => { pack.owner = {}; },
  ]) {
    const damaged = structuredClone(a);
    mutate(damaged);
    assert.throws(() => verifyFastRelease(damaged, now));
  }
  const { version } = await (await post(a)).json();
  assert.equal(version, String(Date.parse(a.family.updatedAt)));
  assert.equal((await post(a)).status, 200);
  assert.equal(invalidations, 2);
  const duplicate = structuredClone(a);
  duplicate.trends.scope += "-changed";
  assert.equal((await post(duplicate)).status, 409);
  assert.equal((await post({ ...b, trends: a.trends })).status, 409);
  assert.equal(invalidations, 2);
  assert.equal((await activeFast()).version, version);
  assert.deepEqual(unpackPublicPagePayload(await readFastTrends(version)), a.trends);
  const section = a.family.rows[0].sectionId;
  assert.deepEqual(fastGuideFamily(a.family, section).rows, a.family.rows.filter(row => row.sectionId === section));
  const original = checkDataFreshness(undefined, now);
  const { modules } = await (await health()).json();
  for (const module of modules) {
    if (module.id === "guide-family-stats") assert.deepEqual(module.receipt, moduleReceipt(module.id, a.family));
    else if (module.id === "comp-trends") assert.deepEqual(module.receipt, moduleReceipt(module.id, a.trends));
    else assert.deepEqual(module, original.modules.find(row => row.id === module.id));
  }
  await db.execute("CREATE TRIGGER rejectPointer BEFORE UPDATE ON settings WHEN NEW.key LIKE 'public-fast:%:active' BEGIN SELECT RAISE(ABORT,'offline fault'); END");
  await assert.rejects(activateFast(b), /offline fault/);
  assert.equal((await activeFast()).version, version);
  assert.equal(await readFastTrends(String(now)), undefined);
  await db.execute("DROP TRIGGER rejectPointer");
  const newer = await activateFast(b);
  assert.equal((await activeFast()).version, newer.version);
  assert.ok(await readFastTrends(version));
  await assert.rejects(activateFast(a), /回退/);
  await assert.rejects(activateFast({ rollback: version }), /目标/);
  assert.equal((await activateFast({ rollback: newer.version })).version, version);
  await assert.rejects(activateFast(b), /回退/);
  assert.equal((await activateFast({ rollback: version })).version, null);
  assert.deepEqual(await (await health()).json(), original);
  assert.equal((await db.execute("SELECT value FROM settings WHERE key='published_id'")).rows[0].value, "owner-version");
  const owner = (await db.execute("SELECT published, drafts FROM owner_content")).rows[0];
  assert.deepEqual([owner.published, owner.drafts], ["S", "草稿"]);
});
