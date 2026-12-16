import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { checkDataFreshness, readDataSample } from "../domain/data-freshness.ts";

const now = Date.parse("2026-12-06T12:00:00Z");
const ago = hours => new Date(now - hours * 3_600_000).toISOString();
const samples = [
  "guide-family-stats", "comp-trends", "hero-stats", "item-wearers", "special-item-wearers",
  "emblem-stats", "trait-stats", "guide-carry-stats", "guide-placement",
].map((id, index) => ({ id, sampledAt: ago(index < 2 ? 14 : 32), pending: false }));

test("bundled samples agree with data:status for all automatic snapshots", () => {
  const report = JSON.parse(execFileSync(process.execPath, ["scripts/run-data-refresh.mjs", "--status", "--json"], {
    cwd: new URL("../", import.meta.url), encoding: "utf8",
  }));
  for (const { id } of samples) {
    const expected = report.modules.find(module => module.id === id);
    assert.ok(expected, id);
    const sample = readDataSample(id);
    assert.equal(sample.pending, expected.alignment === "pending");
    assert.equal(id === "guide-placement" ? sample.sampledAt?.slice(0, 10) ?? null : sample.sampledAt, expected.sampledAt);
  }
});

test("trends select the latest batch by UTC instant and preserve the original timestamp", () => {
  const capturedAt = "2026-12-06T08:00:00.000002+01:00";
  const batches = [{ capturedAt }, { capturedAt: "2026-12-06T07:00:00.000001Z" }];
  assert.equal(readDataSample("comp-trends", { capturedAt: ago(1), batches }).sampledAt, capturedAt);
  assert.equal(readDataSample("comp-trends", { batches: [...batches, { capturedAt: "2026-02-30T00:00:00Z" }] }).sampledAt, null);
});

test("samples at the exact fast and daily limits are fresh", () => {
  const result = checkDataFreshness(samples, now);
  assert.equal(result.ok, true);
  assert.equal(result.checkedAt, new Date(now).toISOString());
  assert.deepEqual(result.modules.map(({ ageHours, limitHours, ok }) => [ageHours, limitHours, ok]),
    [[14, 14, true], [14, 14, true], ...Array.from({ length: 7 }, () => [32, 32, true])]);
});

test("a stale trend sample fails even when the other fast module is fresh", () => {
  const result = checkDataFreshness(samples.map(sample => sample.id === "comp-trends"
    ? { ...sample, sampledAt: ago(15) } : sample), now);
  assert.equal(result.ok, false);
  assert.deepEqual(result.modules.filter(module => !module.ok).map(module => module.id), ["comp-trends"]);
  assert.match(result.reason, /comp-trends.*15.*14/);
});

test("a stale daily sample fails even when both fast modules are fresh", () => {
  const result = checkDataFreshness(samples.map(sample => sample.id === "hero-stats"
    ? { ...sample, sampledAt: ago(33) } : sample), now);
  assert.equal(result.ok, false);
  assert.deepEqual(result.modules.filter(module => !module.ok).map(module => module.id), ["hero-stats"]);
  assert.match(result.reason, /hero-stats.*33.*32/);
});

test("verified launch modules warn at +4/+8 and expire at +12", () => {
  const opening = { seasonId: "s19-live", build: "6072346", label: "19.1", queue: "1100",
    effectiveAt: ago(8), metaTftPatch: { patch: "19.1" }, launchTransition: true };
  const base = { sampleStatus: "pending", seasonId: opening.seasonId, queue: opening.queue,
    patch: "19.1", build: opening.build };
  const rankedVersion = { version: "S19 Ranked 19.1" };
  const pending = [
    readDataSample("guide-family-stats", { ...base, rows: [], previous: {}, smallSamples: [], totalFinishes: 0 }, opening),
    readDataSample("comp-trends", { ...base, series: [], batches: [], discoveries: [], families: [] }, opening),
    readDataSample("hero-stats", { ...base, ...rankedVersion, rows: {} }, opening),
    readDataSample("item-wearers", { ...base, ...rankedVersion, items: {} }, opening),
    readDataSample("special-item-wearers", { ...base, ...rankedVersion, items: {} }, opening),
    readDataSample("emblem-stats", { ...base, set: "S19", mode: "RANKED", emblems: {} }, opening),
    readDataSample("trait-stats", { ...base, season: 19, sourcePatch: "19.1", rows: {}, scopes: {} }, opening),
    readDataSample("guide-carry-stats", { ...base, rows: [] }, opening),
    readDataSample("guide-placement", { ...base, patch: "Ranked 19.1", records: [{ games: 0 }] }, opening),
  ];
  const result = checkDataFreshness(pending, now);
  assert.equal(result.ok, true);
  assert.deepEqual(result.modules.find(module => module.id === "guide-carry-stats"),
    { id: "guide-carry-stats", sampledAt: null, ageHours: null, limitHours: 32, ok: true });
  assert.match(result.reason, /guide-carry-stats.*待采集/);
  assert.match(result.warnings[0], /\+8/);
  assert.match(checkDataFreshness(pending, now - 4 * 3600000).warnings[0], /\+4/);
  for (const offset of [4, 64]) assert.equal(checkDataFreshness(pending, now + offset * 3600000).ok, false);

  for (const override of [{ build: "123" }, { queue: "PBE" }, { updatedAt: ago(1) }, { smallSamples: [{}] }, { rows: {} }]) {
    assert.equal(readDataSample("guide-family-stats", { ...base, rows: [], ...override }, opening).pending, false);
  }
  assert.equal(readDataSample("guide-family-stats", { ...base, rows: [] }, { ...opening, launchTransition: false }).pending, false);
  assert.equal(readDataSample("trait-stats", { ...base, season: 19, sourcePatch: "19.2", rows: {} }, opening).pending, false);
});

test("GET bypasses caches and reevaluates the same build on every request", async t => {
  const { GET, dynamic } = await import("../app/api/health/data/route.ts");
  assert.equal(dynamic, "force-dynamic");
  const clock = t.mock.method(Date, "now", () => 0);
  for (const checkedAt of [0, Date.parse("2100-01-01T00:00:00Z")]) {
    clock.mock.mockImplementation(() => checkedAt);
    const response = await GET();
    const expected = checkDataFreshness(undefined, checkedAt);
    assert.equal(response.status, expected.ok ? 200 : 503);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), expected);
  }
});

test("a future sample, old full refresh and uncovered active cores fail independently", () => {
  const health = sample => checkDataFreshness([...samples, sample], now);
  assert.equal(health({ ...samples[0], sampledAt: ago(-24) }).ok, false);
  assert.equal(health({ ...samples[0], sampledAt: ago(-1 / 60) }).ok, true);
  const core = { sectionId: "ziggs", systemSample: true, observedOn: "2026-12-06", games: 120, mean: 4.2 };
  const batch = (records, fields = {}) => readDataSample("guide-placement", { date: "2026-12-06", records, ...fields });
  assert.equal(health(batch([core], { fullUpdatedAt: ago(33) })).ok, false);
  assert.equal(health(batch([core], { date: "2026-12-04" })).ok, false);
  const mixed = checkDataFreshness([...samples, { ...samples[0], sampledAt: ago(1) },
    batch([{ ...core, observedOn: "2026-12-05" }], { date: "2026-12-05" })], now);
  assert.equal(mixed.ok, true);
  assert.match(mixed.warnings.join(" "), /2026-12-05/);
  const old = { ...core, observedOn: "2026-12-05" };
  assert.equal(health(batch([old])).ok, false);
  const result = health(batch([{ ...old, retainedReason: "零场" }, { ...old, sourcePeriod: "旧版本" }]));
  assert.equal(result.ok, true);
  assert.equal(result.modules.find(row => row.id === "guide-placement").coreCoverage.retained[0].reason, "零场");
});
