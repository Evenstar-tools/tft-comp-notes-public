import assert from "node:assert/strict";
import test from "node:test";
import { candidateData, verifyAutomaticDataLive } from "../scripts/verify-automatic-data-live.mjs";

const current = { build: "6059170", seasonId: "s19-pbe", effectiveAt: "2026-12-01T19:46:31Z", metaTftPatch: { patch: "19.2" } };
const family = { build: "6059170", seasonId: "s19-pbe-19.2.0.6059170", patch: "19.2", updatedAt: "2026-12-02T02:15:32.909Z" };
const expected = candidateData(current, family);
const catalog = { build: current.build, seasonId: family.seasonId, boards: [{ teamId: "nine" }] };
const badge = (title = current.build) => `<a class="season-patch-link" href="/updates" title="${title}">${expected.badge}</a>`;
const sample = (date = family.updatedAt, label = "12/02 10:15", prefix = "数据更新 ") =>
  `<p class="home-patch-sample">${prefix}<time dateTime="${date}">${label}</time></p>`;
const streamed = (data, commit = `<script>$RC("B:0","S:0")</script>`) =>
  `<template id="B:0"></template>${badge("6056524")}<div hidden id="S:0">${data}</div>${commit}`;

async function verify(responses, candidate = expected) {
  let tick = 0;
  const observed = await verifyAutomaticDataLive(candidate, {
    timeoutMs: 50, intervalMs: 10, clock: () => tick, sleep: async delay => { tick += delay; },
    fetcher: async (url, options) => {
      assert.equal(url.origin, "https://tftnotes.com");
      assert.equal(url.searchParams.get("rum_ignore"), "1");
      assert.equal(options.cache, "no-store");
      assert.equal(options.method, undefined); // Fetch's read-only GET default.
      const response = responses[Math.min(tick / 10, responses.length - 1)];
      if (url.pathname === "/api/health/data") return Response.json({ modules: response.modules }, { status: 503 });
      if (response.unavailable) return new Response("unavailable", { status: 503 });
      return url.pathname === "/api/guides/catalog" ? Response.json(response.catalog ?? catalog) : new Response(response.home);
    },
  });
  return observed;
}

test("candidate release identity and published patch badge must align with the sample", () => {
  assert.equal(expected.badge, "PBE 19.2 · 12/02");
  assert.throws(() => candidateData(current, { ...family, build: "6056524" }), /未对齐/);
  assert.throws(() => candidateData(current, { ...family, updatedAt: "2026-12-01T11:00:00Z" }), /未对齐/);
});

test("a committed React home segment can verify the exact data batch", async () => {
  const result = await verify([{ home: streamed(badge() + sample()) }]);
  assert.equal(result.ok, true);
  assert.equal(result.state, "exact");
  assert.equal(result.attempts, 1);
  assert.equal(result.observed.sample.text, "12/02 10:15");
});

test("readback checks actual sample scope even when build and timestamp match", async () => {
  const currentScope = { ...current, tierFilter: ["EMERALD"], patchWindowDays: 30 };
  const invalid = { ...family, statsUrl: "https://example.test/stats?rank=EMERALD", days: 3 };
  assert.throws(() => candidateData(currentScope, invalid), /范围|段位|窗口/);
  const candidate = candidateData(currentScope, { ...invalid, days: 30 });
  const withScope = (rank, days) => sample().replace("<time ", `<time data-sample-rank="${rank}" data-sample-days="${days}" `);
  assert.equal((await verify([{ home: badge() + withScope("EMERALD", 3) }], candidate)).state, "different-scope");
  assert.equal((await verify([{ home: badge() + withScope("", 30) }], candidate)).state, "different-scope");
  assert.equal((await verify([{ home: badge() + withScope("EMERALD", 30) }], candidate)).state, "exact");
});

test("waits through the old build, an HTTP failure and stale cached sample, then identifies a newer same-build sample", async () => {
  const result = await verify([
    { catalog: { ...catalog, build: "6056524" }, home: badge() + sample() },
    { unavailable: true },
    { home: badge() + sample("2026-12-02T02:05:00Z", "12/02 10:05") },
    { home: badge() + sample("2026-12-02T02:55:25.153Z", "12/02 10:55") },
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.state, "superseded");
  assert.equal(result.attempts, 4);
});

test("does not use a previous-batch timestamp or data that exists only in hidden, inert or uncommitted HTML", async () => {
  for (const home of [
    badge() + `<script type="application/json">${JSON.stringify(sample())}</script>`,
    badge() + `<div aria-hidden="true">${sample()}</div>`,
    streamed(badge() + sample(), ""),
    streamed(badge() + sample(), `<script type="application/json">$RC("B:0","S:0")</script>`),
    streamed(badge("6056524") + sample()),
  ]) {
    const result = await verify([{ home }]);
    assert.equal(result.ok, false);
    assert.equal(result.timedOut, true);
  }
  const previous = await verify([{ home: badge() + sample(family.updatedAt, "12/02 10:15", "上一版参考 · PBE 19.1c · ") }]);
  assert.equal(previous.state, "previous-batch");
});

test("keeps old, ambiguous and wrong-season evidence distinguishable at the readback deadline", async () => {
  const stale = await verify([{ home: badge() + sample("2026-12-02T02:05:00Z", "12/02 10:05") }]);
  assert.equal(stale.state, "stale-sample");
  assert.equal(stale.elapsedMs, 50);
  assert.equal(stale.attempts, 5);
  const conflicting = await verify([{ home: badge() + sample() + sample("2026-12-02T02:05:00Z", "12/02 10:05") }]);
  assert.equal(conflicting.state, "ambiguous-sample");
  const wrongEdition = await verify([{ catalog: { ...catalog, seasonId: "s19-live-19.2.0.6059170" }, home: badge() + sample() }]);
  assert.equal(wrongEdition.state, "different-build");
});

test("a fresh homepage cannot hide old gear, but fast refreshes only check their own receipts", async () => {
  const receipt = { sampledAt: family.updatedAt, records: 1, games: 120, example: { key: "cloak", games: 120 } };
  const row = { id: "item-wearers", ok: true, sampledAt: receipt.sampledAt, receipt };
  const matched = { ...row, id: "guide-family-stats" };
  const response = { home: badge() + sample(), modules: [matched, { ...row, receipt: { ...receipt, games: 99 } }] };
  const modules = { [matched.id]: receipt, [row.id]: receipt };
  const mismatch = await verify([response], { ...expected, modules });
  assert.equal(mismatch.state, "partial");
  assert.deepEqual(mismatch.failedModules, [row.id]);
  assert.equal((await verify([response], { ...expected, modules: { [matched.id]: receipt } })).state, "exact");
  const later = "2026-12-02T02:55:25.153Z";
  response.modules[1] = { ...row, sampledAt: later, receipt: { ...receipt, sampledAt: later } };
  assert.equal((await verify([response], { ...expected, modules })).state, "superseded");
});
