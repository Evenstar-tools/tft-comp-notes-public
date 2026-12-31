import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const site = fileURLToPath(new URL("../", import.meta.url));
const patch = {
  seasonId: "s19-live", build: "6072346", effectiveAt: "2026-12-03T03:54:11Z",
  metaTftPatch: { patch: "19.1", bPatch: "b" },
};
const updatedAt = "2026-12-03T09:00:00.000Z";
const scope = { set: "TFTSet19", queue: "RANKED" };
const apiId = name => `DA_${name}19`;
const graves = ["Annie", "Aurora", "Ezreal", "Graves", "Renekton", "Shyvana", "Taliyah", "Zac", "Zoe"];
const vayne = ["Camille", "Gnar", "Locke", "Olaf", "Pyke", "Swain", "Varus", "Vayne", "Yorick"];
const binding = (clusterId, name, sectionId, roster, carry) => ({
  clusterId, name, sectionId, teamId: sectionId + "-board", carryIds: [carry], representativeUnits: roster.map(apiId),
});
const bindings = [binding("430029", "五海洋三离子男枪", "graves", graves, "graves"),
  binding("430014", "五摇滚薇恩", "vayne", vayne, "vayne")];
const build = name => ({ unit: apiId(name), num_items: 3, count: 100,
  buildName: ["DA_RabadonsDeathcap", "DA_JeweledGauntlet", "DA_ArchangelsStaff"] });
const counts = [15, 15, 15, 15, 10, 10, 10, 10];

function collect(t, { model = 430, missingGroup = false, mainBoardChanged = false, roleOnly = false,
  ownerRosterChanged = false, incompatibleVariants = false, widespread = false, reviewHold = false, isolated = 0, recovering = false } = {}) {
  const cwd = mkdtempSync(join(site, ".family-refresh-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ["data", "scripts", "domain"]) mkdirSync(join(cwd, dir));
  for (const name of ["refresh-guide-families", "family-review", "family-evidence", "refresh-comp-trends", "refresh-cohort", "native-guide-conditions"]) {
    cpSync(join(site, "scripts", name + ".mjs"), join(cwd, "scripts", name + ".mjs"));
  }
  for (const name of ["trend-roster.ts", "team.ts", "id.ts", "smeech-links.ts", "unlocks.ts", "trait-activation.mjs", "rank-scope.mjs"]) {
    cpSync(join(site, "domain", name), join(cwd, "domain", name));
  }
  const write = (name, value) => writeFileSync(join(cwd, name), JSON.stringify(value));
  const read = name => JSON.parse(readFileSync(join(cwd, name), "utf8"));
  const names = [...graves, ...vayne, "Ahri"];
  const seasonId = "s19-live-19.1.0.6072346";
  const mapped = [...bindings];
  if (isolated) for (let index = 0; index < 13; index++) {
    const row = binding(String(430100 + index), "测试路线" + index, "extra-" + index, vayne, "vayne");
    if (index < 2) row.reviewHold = true;
    mapped.push(row);
  }
  if (reviewHold) mapped[0] = { ...mapped[0], reviewHold: true };
  if (widespread) mapped.push(binding("430036", "另一路线", "third", vayne, "vayne"));
  if (incompatibleVariants) mapped[0] = { ...mapped[0], landingTeamId: "landing",
    sharedTeamIds: ["shared-good", "shared-removed"] };
  write("data/season.json", { id: seasonId, units: names.map(name => ({
    nameEn: name, id: name.toLowerCase(), name: { Aurora: "阿萝拉", Taliyah: "塔莉垭" }[name] ?? name,
  })) });
  write("data/current-patch.json", patch);
  write("data/guide-family-map.json", { ...scope, model: 430, rows: mapped });
  write("data/native-guide-condition-queries.json", []);
  const oldRows = mapped.map(row => ({ ...row, games: 100, mean: 4.1, topFourRate: 0.6, winRate: 0.15 }));
  const previous = { ...scope, seasonId, model: 430, patch: "19.1", build: "6070000", days: 3,
    source: "MetaTFT", sourceUrl: "https://www.metatft.com/comps", rankedScope: "international",
    updatedAt: "2026-12-03T00:00:00.000Z", totalFinishes: mapped.length * 100, rows: oldRows };
  if (recovering) {
    previous.rows = previous.rows.slice(1);
    previous.isolatedBindings = [{ clusterId: "430029" }];
  }
  write("data/guide-family-stats.json", previous);
  const board = (sectionId, teamId, carryId) => ({ edition: seasonId, sectionId, teamId,
    units: [carryId], roles: [{ label: "主C", units: [carryId] }] });
  const boards = mapped.filter(row => !mainBoardChanged || row.sectionId !== "graves")
    .map(row => board(row.sectionId, row.teamId, row.carryIds[0]));
  if (ownerRosterChanged) Object.assign(boards[0], {
    publishedRosterChanged: true, familyQueryEligible: true, querySignature: JSON.stringify([1, ["graves"]]),
  });
  if (incompatibleVariants) boards.push(board("graves", "landing", incompatibleVariants === "landing" ? "aurora" : "graves"),
    board("graves", "shared-good", "graves"));
  if (incompatibleVariants === "landing") boards.push(board("graves", "shared-removed", "graves"));
  write("catalog.json", { seasonId, boards });
  const groups = { "430014": { units_string: vayne.map(apiId).join(", "), builds: [build("Vayne")] } };
  if (isolated) for (const row of mapped.slice(2)) {
    if (Number(row.clusterId) >= 430102 && Number(row.clusterId) < 430100 + isolated - 1) continue;
    groups[row.clusterId] = groups["430014"];
  }
  const unchangedRoster = recovering || reviewHold || roleOnly || mainBoardChanged || ownerRosterChanged || incompatibleVariants;
  if (!missingGroup) groups["430029"] = {
    units_string: (unchangedRoster ? graves : graves.map(name => name === "Graves" ? "Ahri" : name)).map(apiId).join(", "),
    builds: unchangedRoster && !roleOnly ? [build("Graves")] : [build("Aurora"), build("Taliyah")],
  };
  const source = { tft_set: scope.set, queue_id: "1100", cluster_id: model };
  write("upstream.json", {
    model: { ...source, results: { data: { cluster_id: model, cluster_details: groups } } },
    stats: { ...source, updated: Date.parse(updatedAt), resolved_patch: { patch: "19.1", b_patch_version: "b" },
      results: [{ cluster: "", places: [mapped.length * 100] }, ...mapped.map(row => ({ cluster: row.clusterId, count: 100, places: [...counts, 100] }))] },
    lookup: { _metadata: { set: scope.set, release: "rls-19.1.0.6072346.0" }, units: names.map(name => ({ apiName: apiId(name), name })) },
  });
  const stub = `
    import { readFileSync } from 'node:fs';
    const { model, stats, lookup } = JSON.parse(readFileSync('upstream.json', 'utf8'));
    globalThis.fetch = async () => ({ ok: true, json: async () => lookup });
    export const chromium = { launch: async () => ({
      newPage: async () => ({ waitForResponse: async () => ({ url: () => 'https://api-hc.metatft.com/tft-comps-api/comps_data',
        json: async () => model }), goto: async () => {}, request: { get: async () => ({ok: () => true, json: async () => stats}) } }),
      close: async () => {},
    }) };
  `;
  const preload = `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      return next(specifier === 'playwright' ? ${JSON.stringify("data:text/javascript," + encodeURIComponent(stub))} : specifier, context);
    } });`;
  const trendScript = `import { saveCompTrendBatch } from './scripts/refresh-comp-trends.mjs';
    import { readFileSync } from 'node:fs';
    const previous = JSON.parse(readFileSync('data/guide-family-stats.json', 'utf8'));
    await saveCompTrendBatch('trends.json', previous);`;
  const seed = spawnSync(process.execPath, ["--input-type=module", "--eval", trendScript], { cwd, encoding: "utf8" });
  assert.equal(seed.status, 0, seed.stderr);
  const result = spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(preload),
    "scripts/refresh-guide-families.mjs", "--catalog", "catalog.json", "--output", "stats.json",
    "--review", "review.json", "--trends", "trends.json"], { cwd, encoding: "utf8", timeout: 15_000 });
  return { result, read, hasStats: existsSync(join(cwd, "stats.json")) };
}

test("the collector isolates a drifting binding and keeps verified data and history", t => {
  const { result, read } = collect(t);
  assert.equal(result.status, 0, result.stderr);
  const stats = read("stats.json");
  assert.deepEqual(stats.rows.map(row => row.clusterId), ["430014"]);
  assert.equal(stats.updatedAt, updatedAt);
  assert.equal(stats.totalFinishes, 200);
  assert.deepEqual(stats.previous.rows.map(row => row.clusterId), ["430014"]);
  const [isolated] = stats.isolatedBindings;
  assert.equal(isolated.clusterId, "430029");
  assert.equal(isolated.guide, "五海洋三离子男枪");
  assert.equal(isolated.reason, "代表棋盘有变");
  assert.ok(isolated.roster.includes("DA_Ahri19"));
  assert.deepEqual(isolated.sourceCarries, ["阿萝拉", "塔莉垭"]);
  assert.deepEqual(read("review.json").isolatedBindings, [isolated]);
  assert.ok(read("review.json").review.some(row => row.id === "430029" && row.status === "待复核"));
  const trend = read("trends.json");
  const series = trend.series.find(row => row.sectionId === "graves");
  assert.equal(series.points.length, 1);
  assert.equal(trend.batches.find(row => row.id === series.points[0].batchId).capturedAt, "2026-12-03T00:00:00.000Z");
});

test("an owner-held binding stays isolated when its source roster matches again", t => {
  const { result, read } = collect(t, { reviewHold: true });
  assert.equal(result.status, 0, result.stderr);
  const stats = read("stats.json");
  assert.deepEqual(stats.rows.map(row => row.clusterId), ["430014"]);
  const [isolated] = stats.isolatedBindings;
  assert.equal(isolated.clusterId, "430029");
  assert.equal(isolated.reason, "站主暂缓恢复体系，待复核");
  assert.deepEqual(isolated.roster, graves.map(apiId).sort());
  const trend = read("trends.json");
  const series = trend.series.find(row => row.sectionId === "graves");
  assert.equal(series.points.length, 1);
  assert.equal(trend.batches.find(row => row.id === series.points[0].batchId).capturedAt, "2026-12-03T00:00:00.000Z");
});

test("the collector isolates a missing group or a missing anchor", async t => {
  for (const [option, expected] of Object.entries({
    missingGroup: "本批没有原分组", mainBoardChanged: "主盘已变或应独立检索",
  })) {
    await t.test(option, sub => {
      const { result, read } = collect(sub, { [option]: true });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(read("stats.json").isolatedBindings[0].reason, expected);
    });
  }
});

test("the collector keeps the main row for review-only changes", async t => {
  for (const option of ["ownerRosterChanged", "roleOnly"]) {
    await t.test(option, sub => {
      const { result, read } = collect(sub, { [option]: true });
      assert.equal(result.status, 0, result.stderr);
      const stats = read("stats.json");
      const row = stats.rows.find(item => item.clusterId === "430029");
      assert.equal(row?.teamId, "graves-board");
      assert.equal(stats.isolatedBindings, undefined);
      const review = read("review.json").review;
      if (option === "ownerRosterChanged") {
        assert.equal(row.boardSignatures?.[row.teamId], undefined);
        assert.ok(review.some(item => item.id === row.clusterId && item.teamIds?.includes(row.teamId) &&
          item.reason.includes("站主换人后")));
      }
    });
  }
});

test("invalid variants isolate the whole family without false recovery or lost history", async t => {
  for (const [variant, id] of [["landing", "landing"], ["removed", "shared-removed"]]) {
    await t.test(variant, sub => {
      const recovering = variant === "landing";
      const { result, read } = collect(sub, { incompatibleVariants: variant, recovering });
      assert.equal(result.status, 0, result.stderr);
      const stats = read("stats.json");
      assert.deepEqual(stats.rows.map(row => row.clusterId), ["430014"]);
      assert.deepEqual(stats.previous.rows.map(row => row.clusterId), ["430014"]);
      assert.equal(stats.isolatedBindings[0].clusterId, "430029");
      const { review } = read("review.json");
      assert.deepEqual(review.find(row => row.id === "430029" && row.status === "待复核").teamIds, [id]);
      assert.deepEqual(read("diagnostics/review.json").review[0].teamIds, [id]);
      assert.ok(!review.some(row => row.id === "430029" && row.match === "exact"));
      const old = read("trends.json").series.find(row => row.sectionId === "graves");
      assert.equal(old?.points.length ?? 0, recovering ? 0 : 1);
    });
  }
});

test("the collector rejects widespread drift even with a verified binding left", t => {
  const { result, read, hasStats } = collect(t, { widespread: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /待复核体系 2 项超过本批隔离上限 1/);
  assert.equal(hasStats, false);
  assert.equal(read("review.json").isolatedBindings.length, 2);
  const diagnostic = read("diagnostics/review.json");
  assert.equal(diagnostic.review.length, 2);
  assert.match(diagnostic.capacity, /剩余 0.*停止发布/);
  assert.equal("catalogPublishedAt" in diagnostic || "statsUrl" in diagnostic || "queue" in diagnostic, false);
});

test("the collector still fails the batch on a new model", t => {
  const { result, read, hasStats } = collect(t, { model: 431 });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /没有可沿用的体系映射/);
  assert.equal(hasStats, false);
  assert.equal(read("review.json").model, 431);
  assert.equal(read("trends.json").batches.length, 1);
});

test("two owner holds do not block two drifts, but a fourth drift still stops publication", async t => {
  for (const isolated of [4, 5, 6]) await t.test(String(isolated), sub => {
    const { read, hasStats, result } = collect(sub, { isolated });
    const report = read("diagnostics/review.json");
    assert.equal(report.review.length, isolated);
    assert.equal(report.review.filter(row => row.reviewHold).length, 2);
    assert.ok(report.capacity.includes(`站主暂缓 2 项，漂移隔离 ${isolated - 2}/3，剩余 ${Math.max(0, 5 - isolated)}`));
    assert.equal(result.status, isolated <= 5 ? 0 : 1, result.stderr);
    assert.equal(hasStats, isolated <= 5);
    if (isolated === 6) assert.equal(read("trends.json").batches.length, 1);
  });
});

test("a formerly isolated representative must match the live anchor and leave restoration evidence", t => {
  const { result, read } = collect(t, { recovering: true });
  assert.equal(result.status, 0, result.stderr);
  const evidence = read("review.json").review.find(entry => entry.id === "430029" && entry.match === "exact");
  assert.equal(evidence.teamId, "graves-board");
  assert.deepEqual(evidence.roster, graves.map(apiId).sort());
});
