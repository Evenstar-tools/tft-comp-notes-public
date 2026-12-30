import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolationCapacity } from "../scripts/refresh-cohort.mjs";
import { homeRecommendationEligible } from "../domain/guide-family-stats.ts";

const site = fileURLToPath(new URL("../", import.meta.url));
const archivedFiles = ["hero-stats.json", "item-wearers.json", "special-item-wearers.json"];
const pbeFixturePatch = {
  seasonId: "s19-pbe", build: "6045507", label: "PBE 19.1c", metaTftPatch: { patch: "19.1", bPatch: "c" },
  effectiveAt: "2026-11-28T00:00:00Z",
};

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, ["scripts/run-data-refresh.mjs", ...args], {
    cwd, encoding: "utf8", timeout: 20000,
  });
  if (result.error) throw result.error;
  return result;
}

function fixture(t, { gitRepository = false } = {}) {
  const root = mkdtempSync(join(site, ".data-refresh-test-"));
  t.after(() => rmSync(root, { recursive: true }));
  const cwd = gitRepository ? join(root, "site") : root;
  if (gitRepository) mkdirSync(cwd);
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "public"));
  for (const name of ["run-data-refresh.mjs", "position-stats.mjs", "verify-data-integrity.py", "guide_stats_window.py", "archive-stat-period.mjs", "refresh-cohort.mjs"]) {
    cpSync(join(site, "scripts", name), join(cwd, "scripts", name));
  }
  mkdirSync(join(cwd, "domain"));
  cpSync(join(site, "domain", "rank-scope.mjs"), join(cwd, "domain", "rank-scope.mjs"));
  for (const name of ["data", "public/stats-history"]) {
    // Keep the JS copy path for Windows workspaces with non-ASCII directory names.
    // A real refresh may hold its lock while this isolated fixture runs.
    cpSync(join(site, name), join(cwd, name), {
      recursive: true,
      filter: path => basename(path) !== ".data-refresh.lock",
    });
  }
  return cwd;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

// These cases create their own isolation. Give them a slot even when a live
// refresh fixture already used the full allowance.
function reserveFixtureIsolationSlot(cwd) {
  const file = join(cwd, "data", "guide-family-stats.json");
  const family = readJson(file);
  const { rows: bindings } = readJson(join(cwd, "data", "guide-family-map.json"));
  const { count, limit, held } = isolationCapacity(family.isolatedBindings ?? [], bindings);
  if (count < limit) return;
  const index = family.isolatedBindings.findIndex(row => !held.has(row.clusterId));
  const [{ clusterId }] = family.isolatedBindings.splice(index, 1);
  const binding = bindings.find(row => row.clusterId === clusterId);
  assert.ok(binding, "The isolated fixture must reference a real binding");
  const sample = { ...binding, places: Array(8).fill(0), games: 0, mean: null, winRate: null, topFourRate: null };
  family.smallSamples = [...(family.smallSamples ?? []), sample];
  writeFileSync(file, JSON.stringify(family));
}

function runIntegrityProbe(script, input) {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const result = spawnSync(python, [...flags, "-B", "-c", `
import importlib, json, sys
sys.path.insert(0, 'scripts')
verify = importlib.import_module('verify-data-integrity')
${script}
`], { cwd: site, input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

function withCurrentQueryScope(url, current, days = current.patchWindowDays) {
  const source = new URL(url);
  const { patch, bPatch } = current.metaTftPatch;
  source.searchParams.set("patch", patch);
  source.searchParams.set("b_patch", bPatch ?? "");
  if (current.queue) source.searchParams.set("queue", current.queue);
  if (days !== undefined) source.searchParams.set("days", days);
  if (current.tierFilter) source.searchParams.set("rank", String(current.tierFilter));
  else source.searchParams.delete("rank");
  return source.href;
}

function applyCurrentScopeToCoreFixture(row, current) {
  row.url = withCurrentQueryScope(row.url, current);
  for (const part of row.queryParts) {
    part.url = withCurrentQueryScope(part.url, current);
    if (part.excludeUrl) part.excludeUrl = withCurrentQueryScope(part.excludeUrl, current);
  }
}

function snapshot(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true }).map(entry => {
    const file = join(entry.parentPath, entry.name);
    return entry.isDirectory() ? [file] : [file, statSync(file).mtimeMs, readFileSync(file)];
  }).sort(([a], [b]) => a.localeCompare(b));
}

test("the committed data passes the gate and status reports all 11 modules", () => {
  const verified = run(site, "--verify");
  assert.equal(verified.status, 0, verified.stderr || verified.stdout);
  const summary = JSON.parse(verified.stdout);
  assert.equal(summary.ok, true);
  assert.ok(summary.historyBatches > 0 && summary.checkedDistributions > 0);

  const result = run(site, "--status", "--json");
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const state = JSON.parse(result.stdout);
  assert.deepEqual(state.currentPatch, summary.currentPatch);
  assert.deepEqual(state.modules.map(({ id }) => id).sort(), [
    "hero-stats", "item-wearers", "special-item-wearers", "emblem-stats", "trait-stats",
    "guide-family-stats", "guide-placement", "guide-carry-stats", "comp-trends",
    "patch-recommendations", "patch-recommendation-stats",
  ].sort());
  for (const entry of state.modules) {
    assert.equal(entry.file, `data/${entry.id}.json`);
    if (entry.alignment === "pending") {
      assert.match(state.currentPatch.seasonId, /^s\d+-live$/);
      assert.equal(state.currentPatch.launchTransition, true);
      assert.equal(readJson(join(site, entry.file)).sampleStatus, "pending");
      assert.equal(entry.records, 0);
      assert.equal(entry.sampledAt, null);
    } else {
      assert.ok(entry.records > 0 && entry.sampledAt);
      assert.ok(["aligned", "lagging"].includes(entry.alignment));
    }
    assert.ok(entry.script?.startsWith("scripts/") || entry.id.startsWith("patch-recommendation"));
    if (entry.updatedAtUtc8) assert.match(entry.updatedAtUtc8, /\+08:00$/);
  }
});

test("the gate rejects an existing but wrong board and a mismatched fixed query", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "guide-placement.json");
  const batch = readJson(file);
  const exact = batch.records.find(row => row.conditions?.teamId && new URL(row.url).searchParams.get("tab") === "comps");
  const other = batch.records.find(row => row.conditions?.teamId && row.roster.every(unit => !exact.roster.includes(unit)));
  assert.ok(exact && other);
  exact.conditions.teamId = other.conditions.teamId;
  const source = new URL(exact.url);
  source.searchParams.set("level", String(exact.population + 1));
  exact.url = source.href;
  writeFileSync(file, JSON.stringify(batch));

  const result = run(cwd, "--verify");
  assert.equal(result.status, 1, result.stderr);
  const { errors } = JSON.parse(result.stdout);
  assert.ok(errors.some(error => error.includes("固定终盘样本的人口或名单与公开棋盘不一致")));
  assert.ok(errors.some(error => error.includes("来源查询的结算等级与固定终盘样本不一致")));
});

test("core evidence verifies the actual queries before accepting their declared roster and scope", t => {
  const cwd = fixture(t);
  const current = readJson(join(cwd, "data", "current-patch.json"));
  const file = join(cwd, "data", "guide-placement.json");
  const batch = readJson(file);
  const vlad = batch.records.find(row => row.sectionId === "jazz-vladimir-zeri" && row.conditions?.kind === "core");
  const draven = batch.records.find(row => row.conditions?.kind === "core" &&
    row.queryParts?.[0]?.excludeUrl?.includes("DA_Trickshot19_1"));
  const senna = batch.records.find(row => row.sectionId === "true-damage-senna" &&
    row.conditions?.trait?.id === "true-damage" && row.conditions?.units?.some(unit => unit.items === 3));
  assert.ok(vlad && draven && senna);
  vlad.url = vlad.url.replace("DA_Vladimir19-1", "DA_Jinx19-1");
  delete draven.sourcePeriod;
  applyCurrentScopeToCoreFixture(draven, current);
  draven.queryParts[0].excludeUrl = draven.queryParts[0].excludeUrl.replace("DA_Trickshot19_1", "DA_Trickshot19_2");
  senna.url = senna.url.replace("DA_TrueDamage19_2", "DA_TrueDamage19_4").replace("DA_Senna19-1_.%2A_3", "DA_Senna19-1_.%2A_2");
  const originalSenna = senna.url;
  writeFileSync(file, JSON.stringify(batch));

  const outcome = run(cwd, "--verify");
  assert.equal(outcome.status, 1, outcome.stdout || outcome.stderr);
  const { errors } = JSON.parse(outcome.stdout);
  assert.ok(errors.some(error => error.includes(vlad.conditions.teamId) && error.includes("棋子名单与核心样本不一致")));
  assert.ok(errors.some(error => error.includes(draven.conditions.teamId) && error.includes("扣除查询必须只在对应入选范围内")));
  assert.ok(errors.some(error => error.includes(senna.conditions.teamId) && error.includes("棋子星级或装数与核心样本不一致")));
  senna.url = originalSenna.replace("DA_Senna19-1_.%2A_2", "DA_Senna19-1_.%2A_3");
  writeFileSync(file, JSON.stringify(batch));
  const updated = run(cwd, "--verify");
  assert.equal(updated.status, 1, updated.stdout || updated.stderr);
  assert.ok(JSON.parse(updated.stdout).errors.some(error => error.includes(senna.conditions.teamId) &&
    error.includes("羁绊档位与核心样本不一致")));
});

test("Aurora and Ashe tier samples include boards without their optional unit", () => {
  const { records } = readJson(join(site, "data", "guide-placement.json"));
  const scopes = [
    { section: "sample-block-1090", core: ["alistar", "aurora"], traits: { jazz: 2, rock: 3 } },
    { section: "sample-block-0327", core: ["ashe", "renekton"], traits: { "beach-pop": 3 } },
  ];
  for (const { section, core, traits } of scopes) {
    const active = records.filter(row => row.sectionId === section && row.systemSample && !row.sourcePeriod);
    assert.equal(active.length, 1, section);
    assert.deepEqual(active[0].conditions.coreRoster.toSorted(), core, section);
    assert.deepEqual(active[0].conditions.traits, traits, section);
  }
});

test("ordinary Ashe and carry Renekton use opposite sides of the same named-item filter", () => {
  const { records } = readJson(join(site, "data", "guide-placement.json"));
  const active = records.filter(row => !row.sourcePeriod && row.sectionId === "sample-block-0327");
  const sample = active.find(row => row.systemSample);
  const { unitId, mode, itemIds } = sample.conditions.roleItemFilter;
  assert.equal(unitId, "renekton");
  assert.equal(mode, "exclude");
  assert.ok(itemIds.length > 0);
  const group = (row, op) => [...new URL(row.url).searchParams]
    .filter(([key]) => key.includes("[" + op + "]")).map(([, value]) => value).sort();
  const expected = itemIds.map(item => "DA_Renekton19-1&" + item + "-1").sort();
  for (const row of active.filter(row => row.systemSample || row.conditions?.kind === "full"))
    assert.deepEqual(group(row, "!or"), expected);
  assert.ok(records.some(row => !row.sourcePeriod && row.sectionId !== sample.sectionId &&
    JSON.stringify(group(row, "or")) === JSON.stringify(expected)));
});

test("reroll averages keep failed rolls while three-star results stay available as detail", () => {
  const { records } = readJson(join(site, "data", "guide-placement.json"));
  const cases = [
    ["renegade-qiyana-samira", ["nasus", "qiyana", "samira"]],
    ["sample-block-0122", ["jax", "nasus", "renata-glasc", "seraphine"]],
    ["sample-block-1004", ["zoe"]],
  ];
  const samples = cases.map(([section, roster]) => {
    const rows = records.filter(r => r.sectionId === section && !r.sourcePeriod &&
      r.conditions?.kind === "core" && r.conditions.population === undefined);
    const detail = rows.find(r => r.detailOnly && r.conditions.units?.some(u => u.stars === 3));
    assert.ok(detail?.sampleLabel, section);
    const main = rows.find(r => !r.detailOnly && r.conditions.teamId === detail.conditions.teamId);
    assert.deepEqual(main?.conditions.coreRoster.toSorted(), roster, section);
    assert.equal(main.url, detail.url.replaceAll(/-1_3(?=&|$)/g, "-1"), section);
    return detail;
  });
  const blocked = runIntegrityProbe(`
def blocked(row):
    errors = []
    verify.check_overview_stars(row, "test", errors)
    return bool(errors)
print(json.dumps([blocked(r) for r in json.load(sys.stdin)]))
`, [
    ...samples,
    ...samples.map(row => ({ ...row, detailOnly: false })),
    { queryUrl: "?unit_tier_numitems_unique=DA_Zoe19-1_3_.*" },
    { url: "?unit=DA_Bard19-1_.%2A_3" },
    { queryParts: [{ url: "?unit=DA_Draven19-1", excludeUrl: "?unit=DA_Draven19-1_3" }] },
    { queryParts: [{ url: "?unit=DA_Zoe19-1_2" }, { url: "?unit=DA_Zoe19-1_3" }] },
  ]);
  assert.deepEqual(blocked, [false, false, false, true, true, true, true, false, false, false]);
});

test("the Jazz core query must match all registered trait tiers and no others", () => {
  const placement = readJson(join(site, "data", "guide-placement.json"));
  const row = placement.records.find(row => row.sectionId === "sample-block-0275" && row.systemSample && !row.sourcePeriod);
  assert.ok(row);
  const jazz = "DA_Jazz19_1%2CDA_Jazz19_2%2CDA_Jazz19_3";
  assert.ok(row.url.includes(jazz));
  const results = runIntegrityProbe(`
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit
read = lambda name: json.loads(Path('data', name + '.json').read_bytes())
units = {source: uid for uid, source in read('conditional-gear-unit-ids')['units'].items()}
tiers = {source: (trait, level) for trait, levels in read('trait-stats')['sources'].items()
         for level, sources in levels.items() for source in sources}
placement = read('guide-placement')
window = verify.module_scope('guide-placement', placement, placement)
results = []
rows = json.load(sys.stdin)
for row in rows:
    errors = []
    verify.check_core_query(row, row['conditions'], window, units, tiers, 'Jazz core', errors)
    results.append(errors)
refresh = importlib.import_module('refresh-guide-distributions')
original = rows[0]
filters = {key: value for key, value in parse_qsl(urlsplit(original['url']).query, keep_blank_values=True)
           if key in refresh.WINDOW_KEYS}
filters['days'] = str(int(filters['days']) + 1)
scoped = refresh.scoped_url(original['url'], filters)
assert scoped != original['url']
registered = json.dumps(original['conditions']['traitTiers'])
refresh.apply_refreshed_counts([original], {scoped: [20] * 8}, '2026-12-10', window=filters)
assert original['url'] == scoped and json.dumps(original['conditions']['traitTiers']) == registered
errors = []
verify.check_core_query(original, original['conditions'], window, units, tiers, 'Refreshed Jazz core', errors)
results.append(errors)
print(json.dumps(results))
`, [
    row,
    { ...row, url: row.url.replace(jazz, "DA_Jazz19_2") },
    { ...row, url: row.url + "&trait=DA_Bodyguard19_1" },
    { ...row, url: row.url.replace("DA_Pentakill19_1", "DA_Pentakill19_1%2CDA_Pentakill19_2") },
    { ...row, url: row.url + "&sf%5B0%5D%5Band%5D%5B0%5D%5Btrait%5D=DA_Bodyguard19_1" },
  ]);
  assert.deepEqual(results[0], []);
  for (const errors of results.slice(1, 4)) assert.match(errors.join("\n"), /羁绊档位与核心样本不一致/);
  assert.match(results[4].join("\n"), /羁绊档位与核心样本不一致|Invalid Explorer item group/);
  assert.deepEqual(results[5], []);
});

test("trait partitions reject overlapping tiers, incomplete queries, and a mismatched union link", t => {
  const cwd = fixture(t);
  const current = readJson(join(cwd, "data", "current-patch.json"));
  const file = join(cwd, "data", "guide-placement.json");
  const batch = readJson(file);
  // Live data may stop using trait partitions; keep a recorded partitioned sample to exercise the validator.
  const original = readJson(join(site, "tests", "fixtures", "trait-partition-core-sample.json"));
  applyCurrentScopeToCoreFixture(original, current);
  const index = batch.records.findIndex(row => row.systemSample && row.conditions?.kind === "core" &&
    row.conditions.teamId === original.conditions.teamId);
  assert.ok(index >= 0);
  const cases = [
    [row => { row.queryParts[1].url = row.queryParts[0].url; }, /羁绊档位与核心样本不一致|保持各档互斥/],
    [row => { row.queryParts.pop(); }, /完整覆盖声明的互斥档位/],
    [row => { delete row.queryParts[0].excludeUrl; }, /扣除条件与声明不一致/],
    [row => { row.url = row.url.replace("%21", ""); }, /合并查询链接与分羁绊档筛选不一致/],
  ];
  for (const [mutate, expected] of cases) {
    const row = structuredClone(original);
    mutate(row);
    batch.records[index] = row;
    writeFileSync(file, JSON.stringify(batch));
    const result = run(cwd, "--verify");
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.ok(JSON.parse(result.stdout).errors.some(error =>
      error.includes(row.conditions.teamId) && expected.test(error)), result.stdout);
  }
});

test("Tango Twisted Fate requires Vladimir and one to three items, with separate matching settlement samples", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "guide-placement.json");
  const batch = readJson(file);
  const row = batch.records.find(r => r.systemSample && !r.sourcePeriod && r.conditions?.equippedCarry === "twisted-fate");
  const url = new URL(row.url);
  const units = [1, 2, 3].map(n => "DA_TwistedFate19-1_.*_" + n);
  assert.deepEqual(url.searchParams.getAll("unit"), [units.join(","), "DA_Vladimir19-1"]);
  assert.deepEqual(url.searchParams.getAll("trait"), ["DA_Jazz19_1,DA_Jazz19_2,DA_Jazz19_3"]);
  assert.equal(url.searchParams.has("level"), false);
  assert.equal(url.searchParams.get("duplicate_unit_count"), "0");
  assert.deepEqual(row.conditions.coreRoster, ["twisted-fate", "vladimir"]);
  const splits = batch.records.filter(r => r.sectionId === row.sectionId && r.promotionCore && !r.sourcePeriod);
  assert.deepEqual(splits.map(r => r.conditions.population).sort((a, b) => a - b), [9, 10]);
  for (const split of splits) {
    const query = new URL(split.url);
    assert.equal(split.detailOnly, true);
    assert.ok(!split.systemSample);
    assert.equal(query.searchParams.get("level"), String(split.conditions.population));
    query.searchParams.delete("level");
    assert.deepEqual([...query.searchParams], [...url.searchParams]);
  }
  const split = splits[0], original = split.url;
  split.url = original.replace("duplicate_unit_count=0&", "");
  writeFileSync(file, JSON.stringify(batch));
  const drift = run(cwd, "--verify");
  assert.equal(drift.status, 1, drift.stdout);
  assert.ok(JSON.parse(drift.stdout).errors.some(error => error.includes(split.conditions.teamId) &&
    error.includes("分级对照仅能增加结算等级")), drift.stdout);
  split.url = original;
  for (const changed of [units.slice(1), [...units, "DA_TwistedFate19-1_.*_0"], [units[0], units[1], "DA_Vladimir19-1_.*_3"]]) {
    url.searchParams.set("unit", changed.join(","));
    url.searchParams.append("unit", "DA_Vladimir19-1");
    row.url = url.href;
    writeFileSync(file, JSON.stringify(batch));
    const result = run(cwd, "--verify");
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.ok(JSON.parse(result.stdout).errors.some(error => error.includes(row.conditions.teamId) &&
      error.includes("须放开装备件数")), result.stdout);
  }
});

test("both dancer variants require equipped Yasuo and Yone plus an unequipped Viego in a single core query", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "guide-placement.json");
  const batch = readJson(file);
  const rows = batch.records.filter(r => r.sectionId === "mosher-yasuo-yone" && r.systemSample && !r.sourcePeriod);
  assert.deepEqual(rows.map(r => r.conditions.traits.slayer).sort(), [4, 6]);
  const equipped = id => [1, 2, 3].map(n => id + "-1_.*_" + n).join(",");
  for (const row of rows) {
    const { conditions, url, queryParts } = row;
    assert.deepEqual(conditions.equippedCarry, ["yasuo", "yone"]);
    assert.deepEqual(conditions.units, [{ unitId: "viego", items: 0 }]);
    assert.equal(queryParts, undefined);
    const q = new URL(url).searchParams;
    assert.deepEqual(q.getAll("unit").sort(), [equipped("DA_Yasuo19"), equipped("DA_Yone19"), "DA_Viego19-1_.*_0"].sort());
    assert.deepEqual(q.getAll("trait").sort(), ["DA_Heartsteel19_2,DA_Heartsteel19_3,DA_Heartsteel19_4",
      "DA_Mosher19_" + (conditions.traits.slayer === 4 ? 2 : 3)]);
    assert.equal(q.get("duplicate_unit_count"), "0");
    assert.equal(q.has("level"), false);
  }
  // A lost carry filter or a Viego star filter would change the meaning of the sample.
  rows[0].url = rows[0].url.replace(/unit=DA_Yone19[^&]*/, "unit=DA_Yone19-1");
  rows[1].url = rows[1].url.replace(/unit=DA_Viego19[^&]*/, "unit=DA_Viego19-1_3_0");
  writeFileSync(file, JSON.stringify(batch));
  const result = run(cwd, "--verify");
  assert.equal(result.status, 1, result.stderr || result.stdout);
  const { errors } = JSON.parse(result.stdout);
  for (const row of rows) assert.ok(errors.some(error => error.includes(row.conditions.teamId)), result.stdout);
});

test("an approved carry loadout uses the complete role lists and keeps other system queries equipment-free", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "guide-placement.json");
  const batch = readJson(file);
  const index = batch.records.findIndex(row => row.conditions?.carryLoadout);
  assert.ok(index >= 0);
  const original = batch.records[index];
  const exclusion = "sf[1][!or][0][unit_item_unique]";
  const cases = [
    [row => {
      const source = new URL(row.url);
      source.searchParams.set(exclusion, source.searchParams.get(exclusion).split(",").slice(1).join(","));
      row.url = source.href;
    }, /声明装备名单完全一致/],
    [row => { delete row.conditions.carryLoadout; }, /体系均名须放开装备条件/],
  ];
  for (const [mutate, expected] of cases) {
    const row = structuredClone(original);
    mutate(row);
    batch.records[index] = row;
    writeFileSync(file, JSON.stringify(batch));
    const result = run(cwd, "--verify");
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.ok(JSON.parse(result.stdout).errors.some(error =>
      error.includes(row.conditions.teamId) && expected.test(error)), result.stdout);
  }
});

test("new regular routes require their own refreshable sample or an explicit review note", t => {
  const cwd = fixture(t, { gitRepository: true });
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const sectionId = "jazz-vladimir-zeri";
  const previewFile = join(cwd, "data", "public-preview.json");
  const placementFile = join(cwd, "data", "guide-placement.json");
  const preview = readJson(previewFile);
  const batch = readJson(placementFile);
  const section = preview.sections.find(entry => entry.id === sectionId);
  const active = batch.records.filter(row => row.sectionId === sectionId && !row.sourcePeriod && !row.boardObservation);
  assert.ok(section.primaryTeamId && active.some(row => row.conditions?.kind === "core") &&
    active.some(row => row.conditions?.kind === "full"));
  const core = `sample:${sectionId}/${section.primaryTeamId}`;
  const variantId = "1177da18-e7a5-4a8d-907c-69ac311530e7";
  const variant = `sample:${sectionId}/${variantId}`;
  writeFileSync(previewFile, JSON.stringify({ ...preview, sections: preview.sections.filter(entry => entry.id !== sectionId) }));
  writeFileSync(placementFile, JSON.stringify({ ...batch, records: batch.records.filter(row => row.sectionId !== sectionId) }));
  git("init", "--quiet", "..");
  git("add", "--", "data");
  git("-c", "user.name=Release fixture", "-c", "user.email=fixture@example.test",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.git/hooks", "commit", "--quiet", "-m", "Before Jazz Vladimir");
  const baseline = git("rev-parse", "HEAD");
  const [python, ...prefix] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const verify = prBody => {
    const result = spawnSync(python, [...prefix, "scripts/verify-data-integrity.py", "--base", baseline], {
      cwd, encoding: "utf8", timeout: 20000, env: { ...process.env, RELEASE_PR_BODY: prBody },
    });
    assert.ok(result.stdout, result.stderr);
    return JSON.parse(result.stdout);
  };
  writeFileSync(previewFile, JSON.stringify(preview));
  assert.ok(verify("").errors.some(error => error.includes(core) &&
    error.includes("原生体系或不限结算人口的核心、固定名单或指定结算人口的核心")));
  writeFileSync(placementFile, JSON.stringify(batch));
  const accepted = verify("");
  assert.equal(accepted.ok, true, accepted.errors.join("\n"));

  section.teams.push({ ...section.team, id: variantId, boardRole: "variant" });
  writeFileSync(previewFile, JSON.stringify(preview));
  assert.ok(verify("").errors.some(error => error.includes(variant) &&
    error.includes("固定名单或指定结算人口的核心")));
  const deferred = verify(`查询复核\r\n\r\n- defer \`${variant}\` — 上游缺少该变阵样本\r\n\r\n采样说明`);
  assert.equal(deferred.ok, true, deferred.errors.join("\n"));
});

test("ranked launch accepts pending snapshots without dropping published guides or boards", t => {
  const cwd = fixture(t, { gitRepository: true });
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const path = name => join(cwd, "data", name + ".json");
  const write = (name, data) => writeFileSync(path(name), JSON.stringify(data));
  const preview = readJson(path("public-preview"));
  preview.season.id = `${pbeFixturePatch.seasonId}-19.1.0.${pbeFixturePatch.build}`;
  write("current-patch", pbeFixturePatch);
  write("public-preview", preview);
  git("init", "--quiet", "..");
  git("add", "--", "data");
  git("-c", "user.name=Release fixture", "-c", "user.email=fixture@example.test",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.git/hooks", "commit", "--quiet", "-m", "Capture PBE baseline");
  const baseline = git("rev-parse", "HEAD");
  const [python, ...prefix] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const verify = (prBody = "") => {
    const result = spawnSync(python, [...prefix, "scripts/verify-data-integrity.py", "--base", baseline], {
      cwd, encoding: "utf8", timeout: 20000, env: { ...process.env, RELEASE_PR_BODY: prBody },
    });
    assert.ok(result.stdout, result.stderr);
    return JSON.parse(result.stdout);
  };

  const build = "6050000";
  const ranked = { sampleStatus: "pending", seasonId: "s19-live", queue: "RANKED", patch: "19.1", build };
  write("current-patch", { seasonId: ranked.seasonId, build, launchTransition: true, label: "S19 正式服 19.1",
    metaTftPatch: { patch: "19.1" }, effectiveAt: "2026-12-02T19:00:00Z" });
  preview.season.id = "s19-live-19.1.0." + build;
  write("public-preview", preview);
  const source = "https://www.metatft.com/explorer?tab=units&set=TFTSet19&queue=1100&patch=19.1&b_patch=&days=3";
  const oldPlacement = readJson(path("guide-placement"));
  const { population, roster, conditions } = oldPlacement.records.find(row => row.conditions?.kind === "full" && row.sectionId);
  const comparison = { sectionId: "sample-block-0420", coreRoster: ["ziggs", "kobuko"],
    samples: [{ label: "高能流行追三", scope: "双三星", url: source, placementCounts: Array(8).fill(0) }] };
  const placement = { ...ranked, edition: "s19-live-19.1", patch: "Ranked 19.1", date: null,
    records: [{ population, roster, conditions, url: source, games: 0, promotionCore: true }],
    renataNasusReference: { url: source }, boardComparisons: [comparison] };
  for (const [name, fields] of Object.entries({
    "hero-stats": { version: "S19 Ranked 19.1", rows: {} },
    "item-wearers": { version: "S19 Ranked 19.1", items: {} },
    "special-item-wearers": { version: "S19 Ranked 19.1", items: {} },
    "emblem-stats": { set: "S19", mode: "RANKED", emblems: {} },
    "trait-stats": { season: 19, sourcePatch: "19.1", rows: {} },
    "guide-family-stats": { set: "TFTSet19", model: null, totalFinishes: 0, rows: [], smallSamples: [] },
    "guide-family-map": { set: "TFTSet19", model: null, rows: [] },
    "guide-placement": placement,
    "guide-carry-stats": { rows: [] },
    "comp-trends": { scope: "international", batches: [], series: [], discoveries: [] },
    "patch-recommendations": { entries: [] },
    "patch-recommendation-stats": { rows: [] },
  })) write(name, { ...ranked, ...fields });

  const accepted = verify();
  assert.equal(accepted.ok, true, accepted.errors.join("\n"));
  assert.ok(accepted.modules.every(entry => entry.alignment === "pending" && entry.sampledAt === null && entry.records === 0));

  const openingCard = { sectionId: "sample-block-1110", teamId: "00000000-0000-4000-8000-000000001252",
    group: "fast8", status: "recommended", override: "include", note: "八级成型" };
  const opening = { seasonId: ranked.seasonId, build, reviewedAt: "2026-12-02T19:00:00Z" };
  write("patch-recommendations", { ...opening, entries: [{ ...openingCard, launchEntry: true }] });
  assert.equal(verify().ok, true);
  write("patch-recommendations", { ...opening, entries: [openingCard] });
  assert.ok(verify().errors.some(error => error.includes("过渡盘不能置顶或手动入榜")));
  write("patch-recommendations", { ...opening, entries: [{ ...openingCard, launchEntry: true }] });

  for (const badSample of [
    { ...comparison.samples[0], placementCounts: [1, ...Array(7).fill(0)] },
    { ...comparison.samples[0], url: source.replace("queue=1100", "queue=PBE") },
    { ...comparison.samples[0], observedOn: "2026-11-30" },
  ]) {
    write("guide-placement", { ...placement, boardComparisons: [{ ...comparison, samples: [badSample] }] });
    assert.ok(verify().errors.some(error => error.includes("guide-placement.json") &&
      error.includes("无战绩查询模板")));
  }
  write("guide-placement", { ...placement, records: [{ ...placement.records[0], games: 12,
    url: source.replace("queue=1100", "queue=PBE") }] });
  const rejected = verify();
  assert.ok(rejected.errors.some(error => error.includes("guide-placement.json") && error.includes("无战绩查询模板")));
  write("guide-placement", { ...placement, records: [] });
  preview.sections = preview.sections.filter(section => section.id !== "sample-block-0251");
  write("public-preview", preview);
  const missing = verify("- retire `guide:sample-block-0251` — fixture");
  assert.ok(missing.errors.some(error => error.includes("必须保留已发布攻略与棋盘 guide:sample-block-0251")));
  assert.ok(missing.errors.some(error => error.includes("发布目录遗漏 board:sample-block-0251/")));
});

test("release reconciliation rejects missing samples and stale data within the same published scope", t => {
  const cwd = fixture(t, { gitRepository: true });
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const path = join(cwd, "data", "guide-placement.json");
  const batch = readJson(path);
  const fixed = row => row.conditions?.teamId && !row.sourcePeriod && !row.boardObservation &&
    !row.referencesAugment && !row.conditions.augmentId && row.conditions.kind !== "core" &&
    new URL(row.url).searchParams.get("tab") === "comps";
  const target = batch.records.find(row => fixed(row) && row.observedOn === batch.date && row.games > 0);
  assert.ok(target);
  batch.records.push({ ...target, sampleScope: "同查询的另一处展示" });
  writeFileSync(path, JSON.stringify(batch));
  git("init", "--quiet", "..");
  git("add", "--", "data");
  git("-c", "user.name=Release fixture", "-c", "user.email=fixture@example.test",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.git/hooks", "commit", "--quiet", "-m", "Capture baseline");
  const baseline = git("rev-parse", "HEAD");
  const [python, ...prefix] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const verify = () => {
    const result = spawnSync(python, [...prefix, "scripts/verify-data-integrity.py", "--base", baseline],
      { cwd, encoding: "utf8", timeout: 20000 });
    assert.ok(result.stdout, result.stderr);
    return JSON.parse(result.stdout);
  };
  const staleDay = new Date(Date.parse(target.observedOn) - 86_400_000).toISOString().slice(0, 10);
  const changeSample = sample => writeFileSync(path, JSON.stringify({ ...batch,
    records: batch.records.map(row => row === target ? sample : row),
  }));
  const query = new URL(target.url);
  query.search = new URLSearchParams([...query.searchParams].reverse()).toString();
  changeSample({ ...target, url: query.href, observedOn: staleDay });
  assert.ok(verify().errors.some(error => error.includes(target.conditions.teamId) &&
    error.includes("同口径采样时间倒退")));

  query.searchParams.set("days", String(Number(query.searchParams.get("days")) + 1));
  changeSample({ ...target, url: query.href, observedOn: staleDay });
  const changedScope = verify();
  assert.ok(!changedScope.errors.some(error => error.includes("同口径采样时间倒退")));
  if (query.searchParams.has("rank")) {
    assert.ok(changedScope.errors.some(error => error.includes("来源链接须使用当前补丁、段位和窗口")));
  }

  const empty = { ...target, games: 0, placementCounts: Array(8).fill(0) };
  delete empty.mean;
  delete empty.topFourRate;
  delete empty.winRate;
  changeSample(empty);
  const mixedBatch = readJson(path);
  mixedBatch.records.push({ ...target, observedOn: staleDay,
    sourcePeriod: { patch: batch.patch, window: "历史对照" },
  });
  writeFileSync(path, JSON.stringify(mixedBatch));
  const emptySample = verify();
  assert.equal(emptySample.ok, true, emptySample.errors.join("\n"));

  const { teamId } = batch.records.find(fixed).conditions;
  batch.records = batch.records.filter(row => !fixed(row) || row.conditions.teamId !== teamId);
  writeFileSync(path, JSON.stringify(batch));
  const heroPath = join(cwd, "data", "hero-stats.json");
  const heroes = readJson(heroPath);
  heroes.updatedAt = new Date(Date.parse(heroes.updatedAt) - 1000).toISOString();
  writeFileSync(heroPath, JSON.stringify(heroes));

  const { ok, errors } = verify();
  assert.equal(ok, false);
  assert.ok(errors.some(error => error.includes(`发布目录遗漏 sample:fixed/${teamId}`)));
  assert.ok(errors.some(error => error.includes("data/hero-stats.json：采样时间倒退")));
});

// Early in a patch a mapped comp may still be below the display threshold.
// Use its real board and cluster identity with a deterministic distribution.
function ratedNative(family, matches, games = 200) {
  const row = [...family.rows, ...(family.smallSamples ?? [])].find(matches);
  assert.ok(row, "Expected a reviewed native binding");
  return { ...row, places: [0, 0, 0, games, 0, 0, 0, 0], games, mean: 4, topFourRate: 1, winRate: 0 };
}

test("native conditional equipment is checked against the current family and its holder baseline", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "guide-family-stats.json");
  const family = readJson(file);
  const ezreal = ratedNative(family, row => row.carryIds.includes("ezreal") && row.sectionId === "sample-block-0254");
  const { sectionId, teamId, clusterId } = ezreal;
  family.rows = [...family.rows.filter(row => row.clusterId !== clusterId), ezreal];
  family.smallSamples = (family.smallSamples ?? []).filter(row => row.clusterId !== clusterId);
  const sourceUrl = `https://api-hc.metatft.com/tft-comps-api/comp_details?comp=${clusterId}&cluster_id=${family.model}`;
  const item = { itemId: "DA_Artifact_LudensTempest", unitId: "ezreal", games: 177, mean: 4.0847 };
  const sample = { sectionId, teamId, clusterId, observedAt: family.updatedAt, sourceUrl,
    baseline: { games: 8178, mean: 5.139 }, items: [item] };
  const verify = rows => {
    writeFileSync(file, JSON.stringify({ ...family, conditionStats: rows }));
    return JSON.parse(run(cwd, "--verify").stdout);
  };
  const accepted = verify([sample]);
  assert.equal(accepted.ok, true, accepted.errors.join("\n"));

  const malformed = verify([{
    ...sample, sourceUrl: sourceUrl + "&cluster_id=1",
    observedAt: new Date(Date.parse(family.updatedAt) - 25 * 60 * 60 * 1000).toISOString(),
    items: [item, item, { ...item, itemId: "DA_BlueBuffRadiant", games: 8179 },
      { ...item, itemId: "blue-buff", unitId: "lucian", mean: 8.1 }],
  }, sample, { ...sample, teamId: "different-board" }]);
  assert.equal(malformed.ok, false);
  const conditionErrors = malformed.errors.filter(error => error.includes(".conditionStats"));
  for (const expected of [
    "MetaTFT 详情来源", "距体系批次不超过 24 小时", "同件装备重复", "超过持有者基准",
    "棋盘内同一持有者", "1–8 范围的均名", "条件统计重复", "同批唯一的原生体系及其公开棋盘",
  ]) assert.ok(conditionErrors.some(error => error.includes(expected)), conditionErrors.join("\n"));
});

test("ranked snapshots reject a missing rank in every active collection path", t => {
  const current = readJson(join(site, "data", "current-patch.json"));
  if (!current.tierFilter) return t.skip("This edition does not configure a rank filter");
  const cwd = fixture(t);
  const withoutRank = url => {
    const query = new URL(url);
    query.searchParams.delete("rank");
    return query.href;
  };
  const invalidate = (name, alter) => {
    const path = join(cwd, "data", name + ".json");
    const data = readJson(path);
    alter(data);
    writeFileSync(path, JSON.stringify(data));
  };
  invalidate("hero-stats", data => { data.sourceUrl = withoutRank(data.sourceUrl); });
  for (const name of ["item-wearers", "special-item-wearers"]) invalidate(name, data => {
    const item = Object.values(data.items)[0];
    item.url = withoutRank(item.url);
  });
  invalidate("emblem-stats", data => { delete data.rank; });
  invalidate("guide-family-stats", data => { data.statsUrl = withoutRank(data.statsUrl); });
  invalidate("comp-trends", data => { delete data.batches.at(-1).rank; });
  invalidate("trait-stats", data => { data.metaUrl = withoutRank(data.metaUrl); });
  invalidate("guide-carry-stats", data => { data.rows[0].url = withoutRank(data.rows[0].url); });
  invalidate("patch-recommendation-stats", data => {
    // Exercise the active gate even when the published short-window sample is historical.
    data.seasonId = readJson(join(cwd, "data", "season.json")).id;
    data.build = current.build;
    data.patch = current.metaTftPatch.patch + (current.metaTftPatch.bPatch ?? "");
    data.updatedAt = current.effectiveAt;
    for (const row of data.rows) row.queryUrl = withCurrentQueryScope(row.queryUrl, current, data.hours / 24);
    data.rows[0].queryUrl = withoutRank(data.rows[0].queryUrl);
  });
  invalidate("guide-placement", data => {
    const sample = data.records.find(row => row.queryParts && !row.sourcePeriod);
    sample.queryParts[0].url = withoutRank(sample.queryParts[0].url);
    data.boardComparisons[0].samples[0].url = withoutRank(data.boardComparisons[0].samples[0].url);
  });
  const result = run(cwd, "--verify");
  assert.equal(result.status, 1);
  const { errors } = JSON.parse(result.stdout);
  for (const name of ["hero-stats", "item-wearers", "special-item-wearers", "emblem-stats", "guide-family-stats",
    "comp-trends", "trait-stats", "guide-carry-stats", "patch-recommendation-stats", "guide-placement"]) {
    assert.ok(errors.some(error => error.startsWith(`data/${name}.json`) && error.includes("段位")), errors.join("\n"));
  }
  assert.ok(errors.some(error => error.includes("queryParts.url") && error.includes("段位")));
  assert.ok(errors.some(error => error.includes("boardComparisons") && error.includes("段位")));
});

test("the gate rejects a bad histogram and a missing history archive", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "guide-family-stats.json");
  const original = readFileSync(file);
  const family = readJson(file);
  family.rows[0].places[0] += family.rows[0].games;
  writeFileSync(file, JSON.stringify(family));
  const badDistribution = run(cwd, "--verify");
  assert.equal(badDistribution.status, 1);
  const { errors } = JSON.parse(badDistribution.stdout);
  assert.ok(errors.some(error => /guide-family-stats.*games 不符/.test(error)));
  assert.ok(errors.some(error => /guide-family-stats.*mean 与名次桶/.test(error)));

  writeFileSync(file, original);
  const [batch] = readJson(join(cwd, "data", "stats-history.json"));
  rmSync(join(cwd, "public", "stats-history", batch.id, "equipment.json"));
  const missingArchive = run(cwd, "--verify");
  assert.equal(missingArchive.status, 1);
  assert.deepEqual(JSON.parse(missingArchive.stdout).errors,
    [`public/stats-history/${batch.id}/equipment.json：文件缺失`]);
});

test("the gate validates active recommendation overrides and accepts ordinary advice beyond the homepage capacity", t => {
  const cwd = fixture(t);
  reserveFixtureIsolationSlot(cwd);
  const file = join(cwd, "data", "patch-recommendations.json");
  const sections = readJson(join(cwd, "data", "public-preview.json")).sections.filter(section => section.team?.id);
  const entry = (section, group) => ({
    sectionId: section.id, teamId: section.primaryTeamId ?? section.team.id, status: "recommended", note: "来牌顺再玩", group,
  });
  const regular = sections.filter(section => section.category !== "英雄强化阵容").slice(0, 16)
    .map((section, index) => entry(section, ["reroll", "fast8", "fast9"][index % 3]));
  const heroes = sections.filter(section => section.category === "英雄强化阵容").slice(0, 3)
    .map(section => entry(section, "heroAugment"));
  const { seasonId, build, effectiveAt, metaTftPatch: { patch, bPatch = "" } } =
    readJson(join(cwd, "data", "current-patch.json"));
  const batch = { seasonId, build, reviewedAt: effectiveAt, reviewedRollingPatch: patch + bPatch,
    entries: [...regular, ...heroes] };
  writeFileSync(file, JSON.stringify(batch));
  assert.equal(run(cwd, "--verify").status, 0);

  const original = structuredClone(batch);
  const twelve = [...regular.slice(0, 10), ...heroes.slice(0, 2)].map(row => ({ ...row, override: "include" }));
  writeFileSync(file, JSON.stringify({ ...batch, entries: twelve }));
  assert.equal(run(cwd, "--verify").status, 0);
  writeFileSync(file, JSON.stringify({ ...batch, entries: [...twelve, { ...regular[10], override: "pin" }] }));
  assert.equal(run(cwd, "--verify").status, 0);
  const landing = sections.find(section => section.id === "sample-block-1110");
  const landingPin = { ...entry(landing, "fast8"), teamId: landing.stageTeamIds[0], override: "pin" };
  writeFileSync(file, JSON.stringify({ ...batch, entries: [...batch.entries, landingPin] }));
  assert.equal(run(cwd, "--verify").status, 0);
  const familyFile = join(cwd, "data", "guide-family-stats.json");
  const family = readJson(familyFile);
  const familyLanding = family.rows.find(row => row.landingTeamId === landingPin.teamId);
  assert.ok(familyLanding);
  writeFileSync(familyFile, JSON.stringify({ ...family, rows: family.rows.filter(row => row !== familyLanding),
    isolatedBindings: [...(family.isolatedBindings ?? []), { clusterId: familyLanding.clusterId, guide: familyLanding.name,
      reason: "本批没有原分组", roster: [], sourceCarries: [] }],
  }));
  const isolated = run(cwd, "--verify");
  assert.equal(isolated.status, 0, JSON.parse(isolated.stdout).errors.join("\n"));
  writeFileSync(familyFile, JSON.stringify(family));

  for (const row of batch.entries) row.override = "include";
  regular[0].timing = ["来牌顺"];
  regular[0].upgrade = "八级稳血\n九级再补";
  regular[0].override = "unknown";
  regular[1].pinOrder = 0.5;
  regular[2].manualBadge = "\n";
  regular[3].status = "avoid";
  const followup = sections.find(section => section.id === "sample-block-1060");
  const transition = { ...entry(followup, "reroll"), teamId: followup.stageTeamIds[0], override: "pin" };
  batch.entries.push(transition);

  writeFileSync(file, JSON.stringify(batch));
  const invalid = run(cwd, "--verify");
  assert.equal(invalid.status, 1);
  const { errors } = JSON.parse(invalid.stdout);
  for (const expected of [/\.timing/, /\.upgrade/, /\.override.*须为/, /\.pinOrder/, /\.manualBadge/,
    /过渡盘/, /次选棋盘/]) {
    assert.ok(errors.some(error => expected.test(error)), expected);
  }

  heroes[0].group = "fast8";
  writeFileSync(file, JSON.stringify(batch));
  assert.ok(JSON.parse(run(cwd, "--verify").stdout).errors.some(error => /\.group.*分类不匹配/.test(error)));

  for (const entry of original.entries) delete entry.group;
  writeFileSync(file, JSON.stringify(original));
  assert.equal(run(cwd, "--verify").status, 0);

  writeFileSync(file, JSON.stringify({ ...original, entries: [] }));
  assert.equal(run(cwd, "--verify").status, 0);
});

test("homepage counting applies the 500-game and 4.40 cutoffs after choosing the approved Qiyana and Annie cores", () => {
  const sections = ["renegade-qiyana-evelynn", "sample-block-0466"];
  const family = readJson(join(site, "data", "guide-family-stats.json"));
  const placement = readJson(join(site, "data", "guide-placement.json"));
  // Pin the means across the 4.40 line so the case does not drift with each data refresh.
  const native = sections.map(id => ratedNative(family, row => row.sectionId === id, 500));
  const cores = sections.map(id => placement.records.find(row => row.sectionId === id && row.systemSample && !row.sourcePeriod));
  assert.ok(native.every(Boolean) && cores.every(Boolean));
  native.forEach((row, index) => { native[index] = { ...row, mean: 4.45 }; });
  cores.forEach((row, index) => { cores[index] = { ...row, games: 500, mean: 4.3, winRate: 0.1, topFourRate: 0.5 }; });
  assert.deepEqual(native.map(homeRecommendationEligible), [false, false]);
  assert.deepEqual(cores.map(homeRecommendationEligible), [true, true]);
  assert.equal(cores[0].conditions.teamId, native[0].landingTeamId);
  assert.equal(cores[1].conditions.teamId, native[1].teamId);

  const results = runIntegrityProbe(`
from pathlib import Path
current, effective, ready = verify.current_patch([])
preview = json.loads(Path('data/public-preview.json').read_bytes())
boards, primaries, sections = verify.collect_public_boards(preview['sections'], preview, [])
family, placement, cohorts = json.load(sys.stdin)
results = []
for rows, records in cohorts:
    warnings, errors = [], []
    verify.check_recommendation_entries({'entries': []}, {**family, 'rows': rows},
        {**placement, 'records': records}, boards, primaries, sections,
        current, effective, ready, True, set(), warnings, errors)
    assert not errors, errors
    results.append(warnings)
print(json.dumps(results))
`, [family, { ...placement, records: [] }, [
    [native, cores],
    [native, cores.map(row => ({ ...row, sourcePeriod: { patch: "previous" } }))],
    [[{ ...native[0], mean: 4.39 }, native[1]], [{ ...cores[0], mean: 4.41 }, cores[1]]],
    [[{ ...native[0], mean: 4.39 }, native[1]], [{ ...cores[0], games: 99 }, cores[1]]],
    [[{ ...native[0], mean: 4.39 }, native[1]], [{ ...cores[0], games: 499 }, cores[1]]],
    [[{ ...native[0], mean: 4.39, games: 499 }, { ...native[1], mean: 4.39 }], []],
  ]]);
  assert.deepEqual(results.map(warnings => Number(warnings[0]?.match(/仅 (\d+) 套/)?.[1])), [2, 0, 1, 2, 1, 1]);
});

test("the homepage counts approved system cores with the current native cohort and valid overrides", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "patch-recommendations.json");
  const familyFile = join(cwd, "data", "guide-family-stats.json");
  const mapFile = join(cwd, "data", "guide-family-map.json");
  const { build, effectiveAt } = readJson(join(cwd, "data", "current-patch.json"));
  const family = readJson(familyFile);
  const raw = { ...readJson(file), build, reviewedAt: effectiveAt, reviewedRollingPatch: family.patch };
  const familyMap = readJson(mapFile);
  const writeCohort = (rows, fields = {}) => {
    const ids = new Set(rows.map(row => String(row.clusterId)));
    writeFileSync(familyFile, JSON.stringify({
      ...family, ...fields, rows, smallSamples: [], isolatedBindings: [], conditionStats: [],
    }));
    writeFileSync(mapFile, JSON.stringify({
      ...familyMap,
      rows: familyMap.rows.filter(row => ids.has(String(row.clusterId))),
    }));
  };
  const boards = [
    ["sample-block-1110", "00000000-0000-4000-8000-000000001251"],
    ["sample-block-0051", "00000000-0000-4000-8000-000000000059"],
    ["sample-block-0219", "00000000-0000-4000-8000-000000000019"],
  ];
  const kept = boards.map(([sectionId, teamId], index) => {
    const row = family.rows.find(entry => entry.sectionId === sectionId && entry.teamId === teamId);
    assert.ok(row, `Missing native route for ${sectionId}/${teamId}`);
    return index === 2
      ? { ...row, places: [0, 0, 0, 250, 250, 0, 0, 0], games: 500, mean: 4.5, topFourRate: 0.5, winRate: 0 }
      : { ...row, places: [0, 0, 0, 500, 0, 0, 0, 0], games: 500, mean: 4, topFourRate: 1, winRate: 0 };
  });
  writeCohort(kept);
  const placementFile = join(cwd, "data", "guide-placement.json");
  const placement = readJson(placementFile);
  writeFileSync(placementFile, JSON.stringify({ ...placement,
    records: placement.records.filter(row => !row.featureOf?.clusterId),
  }));
  const check = (overrides, fields = {}) => {
    const overrideKeys = new Set(overrides.map(({ teamId }) => teamId));
    writeFileSync(file, JSON.stringify({ ...raw, ...fields,
      entries: [...raw.entries.filter(entry => !entry.override && !overrideKeys.has(entry.teamId)), ...overrides],
    }));
    const result = run(cwd, "--verify");
    assert.equal(result.status, 0, result.stdout || result.stderr);
    return JSON.parse(result.stdout).warnings;
  };
  const lowCount = warnings => warnings.find(warning => /本版推荐达线及手动入榜仅/.test(warning));
  assert.equal(lowCount(check([])), undefined);
  const checkedPlacement = readJson(placementFile);
  writeFileSync(placementFile, JSON.stringify({ ...checkedPlacement,
    // Remove dependent settlement splits together with their all-level source.
    records: checkedPlacement.records.filter(row => !row.systemSample && !row.featureOf &&
      !(row.promotionCore && row.conditions?.equippedCarry)),
  }));
  assert.match(lowCount(check([])), /仅 2 套/);

  const first = raw.entries.find(entry => entry.sectionId === "sample-block-0338");
  const second = raw.entries.find(entry => entry.sectionId === "choreo-ahri-alune");
  const manual = [{ ...first, override: "pin", pinOrder: 1 }, { ...second, override: "include", manualBadge: "站主推荐" }];
  assert.equal(lowCount(check(manual)), undefined);
  const jinxAdvice = raw.entries.find(entry => entry.sectionId === "sample-block-1110");
  const jinx = kept.find(row => row.sectionId === jinxAdvice.sectionId);
  for (const teamId of [jinx.teamId, jinx.landingTeamId]) {
    const excluded = { ...jinxAdvice, teamId, override: "exclude" };
    assert.match(lowCount(check([...manual, excluded])), /仅 3 套/);
  }
  const jhinAdvice = raw.entries.find(entry => entry.sectionId === "sample-block-0051");
  const jhin = kept.find(row => row.sectionId === jhinAdvice.sectionId);
  const excludedAlias = { ...jhinAdvice, teamId: jhin.sharedTeamIds[0], override: "exclude" };
  assert.equal(lowCount(check([...manual, excludedAlias])), undefined);

  const hero = ratedNative(family, row => row.heroAugment && !row.trendOnly && row.sectionId !== "sample-block-0466", 500);
  writeCohort([...kept, hero]);
  assert.match(lowCount(check([])), /仅 3 套/);
  assert.equal(lowCount(check(manual.slice(0, 1))), undefined);
  const older = new Date(Date.parse(effectiveAt) - 1000).toISOString();
  const staleReview = { build: String(Number(raw.build) - 1), reviewedAt: older };
  writeCohort(kept, { spansBuilds: false });
  assert.match(lowCount(check(manual, staleReview)), /仅 2 套/);
  writeCohort(kept, { spansBuilds: true });
  assert.match(lowCount(check(manual, staleReview)), /仅 0 套/);
});

test("the gate rejects dropped bound clusters and invalid family-map board references", t => {
  const cwd = fixture(t, { gitRepository: true });
  reserveFixtureIsolationSlot(cwd);
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git("init", "--quiet", "..");
  git("add", "--", "data");
  git("-c", "user.name=Release fixture", "-c", "user.email=fixture@example.test",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.git/hooks", "commit", "--quiet", "-m", "Capture baseline");
  const baseline = git("rev-parse", "HEAD");
  const [python, ...prefix] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const verifyRelease = (prBody = "") => {
    const result = spawnSync(python, [...prefix, "scripts/verify-data-integrity.py", "--base", baseline], {
      cwd, encoding: "utf8", timeout: 20000, env: { ...process.env, RELEASE_PR_BODY: prBody },
    });
    assert.ok(result.stdout, result.stderr);
    return JSON.parse(result.stdout);
  };
  const familyFile = join(cwd, "data", "guide-family-stats.json");
  const mapFile = join(cwd, "data", "guide-family-map.json");
  const family = readJson(familyFile);
  const familyMap = readJson(mapFile);
  const viego = family.rows.find(row => row.sectionId === "sample-block-0243" &&
    row.teamId === "3356f4a8-25be-44b1-a0bf-702e866cfa63");
  assert.ok(viego);
  const remaining = family.rows.filter(row => row.clusterId !== viego.clusterId);

  // Removing a result while its live route still has a binding must fail data:verify.
  writeFileSync(familyFile, JSON.stringify({
    ...family,
    rows: remaining,
  }));
  const dropped = run(cwd, "--verify");
  assert.equal(dropped.status, 1);
  assert.ok(JSON.parse(dropped.stdout).errors.some(error => error.includes(`缺少已绑定体系 ${viego.clusterId}`)));

  // Moving a bound cluster (<100 games) into smallSamples keeps it accounted for and passes
  const smallViego = { ...viego, places: [10, 10, 10, 10, 5, 5, 0, 0], games: 50, mean: 3.1 };
  writeFileSync(familyFile, JSON.stringify({
    ...family,
    rows: remaining,
    smallSamples: [...(family.smallSamples ?? []), smallViego],
  }));
  assert.equal(run(cwd, "--verify").status, 0);

  const isolated = { clusterId: viego.clusterId, guide: viego.name, reason: "代表棋盘有变",
    roster: ["DA_Aurora19"], sourceCarries: ["阿萝拉"] };
  writeFileSync(familyFile, JSON.stringify({ ...family, rows: remaining,
    isolatedBindings: [...(family.isolatedBindings ?? []), isolated],
  }));
  const isolatedRelease = verifyRelease();
  // Run the permanent-removal checks independently of the isolation outcome.
  writeFileSync(familyFile, JSON.stringify({ ...family, rows: remaining }));
  writeFileSync(mapFile, JSON.stringify({ ...familyMap, rows: familyMap.rows.filter(row => row.clusterId !== viego.clusterId) }));
  assert.ok(verifyRelease().errors.some(error => error.includes(`发布目录遗漏 family:${viego.clusterId}`)));
  const retired = verifyRelease(`退役说明\r\n\r\n- retire \`family:${viego.clusterId}\` — 人工解绑\r\n\r\n复核完成`);
  assert.equal(retired.ok, true, retired.errors.join("\n"));
  assert.equal(isolatedRelease.ok, true, isolatedRelease.errors.join("\n"));

  // Broken board ID in guide-family-map.json must fail data:verify
  writeFileSync(familyFile, JSON.stringify(family));
  const brokenMap = structuredClone(familyMap);
  brokenMap.rows[0].teamId = "00000000-0000-4000-8000-deadbeef0000";
  writeFileSync(mapFile, JSON.stringify(brokenMap));
  const invalidBoard = run(cwd, "--verify");
  assert.equal(invalidBoard.status, 1);
  assert.ok(JSON.parse(invalidBoard.stdout).errors.some(error => /guide-family-map\.json\.rows\[0\]\.teamId/.test(error)));
});

test("guide-placement refresh preserves existing stats on transient single-board zero counts and aborts on mass zeros", () => {
  const pyCandidates = process.platform === "win32" ? [["py", "-3"], ["python"], ["python3"]] : [["python3"], ["python"]];
  const py = pyCandidates.find(([cmd, ...flags]) =>
    spawnSync(cmd, [...flags, "-c", "import sys"], { stdio: "ignore" }).status === 0);
  assert.ok(py, "Python 3 required");
  const [cmd, ...flags] = py;
  const script = [
    "import importlib.util, pathlib, sys",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('rgd', pathlib.Path('scripts/refresh-guide-distributions.py'))",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "r1 = {'url': 'https://www.metatft.com/explorer?queue=PBE&patch=19.1&b_patch=c&days=3&unit=A', 'games': 915, 'mean': 3.97, 'topFourRate': 0.58, 'winRate': 0.14, 'placementCounts': [128,150,140,113,110,100,94,80], 'observedOn': '2026-11-26'}",
    "r2 = {'url': 'https://www.metatft.com/explorer?queue=PBE&patch=19.1&b_patch=c&days=3&unit=B', 'games': 11, 'mean': 4.1, 'placementCounts': [1,1,2,2,2,1,1,1], 'observedOn': '2026-11-26'}",
    "w_same = {'queue': 'PBE', 'patch': '19.1', 'b_patch': 'c', 'days': '3'}",
    "r1['build'] = r2['build'] = '6045507'",
    "fresh = {**r2, 'url': r2['url'].replace('unit=B', 'unit=C')}",
    "u1_scoped, u2_scoped = mod.scoped_url(r1['url'], w_same), mod.scoped_url(r2['url'], w_same)",
    "fresh_url = mod.scoped_url(fresh['url'], w_same)",
    "receipt = []",
    "preserved = mod.apply_refreshed_counts([r1, r2, fresh], {u1_scoped: [0]*8, u2_scoped: [0]*8, fresh_url: [15]*8}, '2026-11-27', window=w_same, build='6056524', coverage=receipt)",
    "assert preserved == [u1_scoped] and r1['games'] == 915 and r1['mean'] == 3.97 and r1['observedOn'] == '2026-11-26'",
    "assert r2['games'] == 0 and 'mean' not in r2 and r2['observedOn'] == '2026-11-27'",
    "assert (r1['build'], r2['build'], fresh['build']) == ('6045507', '6056524', '6056524')",
    "assert [(row['status'], row['observedOn'], row['games']) for row in receipt] == [('retained', '2026-11-26', 915), ('empty', '2026-11-27', 0), ('refreshed', '2026-11-27', 120)]",
    "# Cross-patch first refresh allows legitimate 0-game filters without deadlock or stale-patch pollution",
    "w_next = {'queue': 'PBE', 'patch': '19.1', 'b_patch': 'd', 'days': '3'}",
    "cross = [{'url': f'https://www.metatft.com/explorer?queue=PBE&patch=19.1&b_patch=c&days=3&unit=X{i}', 'games': 120, 'placementCounts': [15]*8, 'observedOn': '2026-11-26'} for i in range(4)]",
    "cross_snaps = {mod.scoped_url(row['url'], w_next): [0]*8 for row in cross}",
    "assert mod.apply_refreshed_counts(cross, cross_snaps, '2026-11-27', window=w_next) == []",
    "assert all(row['games'] == 0 and 'b_patch=d' in row['url'] for row in cross)",
    "# Same-patch mass unexpected zeros on >=20-game boards abort",
    "active = [{'url': f'https://www.metatft.com/explorer?queue=PBE&patch=19.1&b_patch=c&days=3&unit=M{i}', 'games': 120, 'placementCounts': [15]*8, 'observedOn': '2026-11-26'} for i in range(3)]",
    "try:",
    "    mod.apply_refreshed_counts(active, {mod.scoped_url(row['url'], w_same): [0]*8 for row in active}, '2026-11-27', window=w_same)",
    "    raise AssertionError('expected ValueError on mass unexpected zeros')",
    "except ValueError as exc:",
    "    assert 'unexpectedly returned 0 games' in str(exc)",
    "# formationComparisons preserves the whole group atomically when any active sample drops to 0",
    "fg = [{'checkedAt': '2026-11-26T12:00:00+00:00', 'boards': [{'sample': {'url': 'https://www.metatft.com/explorer?queue=PBE&patch=19.1&b_patch=c&days=3&unit=P', 'placementCounts': [10]*8}, 'subset': {'sample': {'url': 'https://www.metatft.com/explorer?queue=PBE&patch=19.1&b_patch=c&days=3&unit=S', 'placementCounts': [4]*8}}}]}]",
    "receipt = []",
    "mod.apply_auxiliary_counts([], fg, {mod.scoped_url(fg[0]['boards'][0]['sample']['url'], w_same): [5]*8, mod.scoped_url(fg[0]['boards'][0]['subset']['sample']['url'], w_same): [0]*8}, '2026-11-27', '2026-11-27T12:00:00+00:00', window=w_same, coverage=receipt)",
    "assert sum(fg[0]['boards'][0]['sample']['placementCounts']) == 80 and fg[0]['checkedAt'] == '2026-11-26T12:00:00+00:00'",
    "assert [(row['status'], row['games']) for row in receipt] == [('retained', 80), ('retained', 32)]",
  ].join("\n");
  const res = spawnSync(cmd, [...flags, "-X", "utf8", "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr || res.stdout);
});

test("the first ranked guide refresh can publish verified boards while its auxiliary anchor is empty", () => {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = [
    "import importlib.util, json, pathlib, sys, tempfile",
    "from urllib.parse import parse_qs, urlsplit",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('guide_refresh', 'scripts/refresh-guide-distributions.py')",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "def url(unit):",
    "    return f'https://www.metatft.com/explorer?tab=units&set=TFTSet19&queue=1100&patch=19.1&b_patch=&days=3&unit={unit}'",
    "with tempfile.TemporaryDirectory() as directory:",
    "    mod.DATA = pathlib.Path(directory)",
    "    mod.BATCH = mod.DATA / 'guide-placement.json'",
    "    cohort = {'seasonId': 's19-live', 'build': '6045507', 'effectiveAt': '2026-12-02T17:30:00Z',",
    "              'metaTftPatch': {'patch': '19.1'}, 'launchTransition': True}",
    "    patch = mod.DATA / 'current-patch.json'",
    "    patch.write_text(json.dumps(cohort), encoding='utf-8')",
    "    (mod.DATA / 'season.json').write_text(json.dumps({'id': 's19-live-19.1.0.6045507'}), encoding='utf-8')",
    "    receipt = mod.DATA / 'receipt.json'",
    "    batch = {'build': '6045507', 'edition': 's19-live-19.1', 'patch': 'Ranked 19.1', 'sampleStatus': 'pending',",
    "             'records': [{'url': url('DA_Viego19-1'), 'games': 0}],",
    "             'renataNasusReference': {'url': url('DA_Nasus19-1')}}",
    "    mod.BATCH.write_text(json.dumps(batch), encoding='utf-8')",
    "    sampled = {'DA_Viego19-1': [12, 0, 0, 0, 0, 0, 0, 0], 'DA_Nasus19-1': [0]*8}",
    "    def fetch(source, set_name):",
    "        filters = parse_qs(urlsplit(source).query, keep_blank_values=True)",
    "        assert set_name == 'TFTSet19' and filters['queue'] == ['1100'] and filters['b_patch'] == ['']",
    "        return sampled[filters['unit'][0]]",
    "    mod.fetch_counts = fetch",
    "    sys.argv = ['refresh-guide-distributions.py', '--query-receipt', str(receipt)]",
    "    mod.main()",
    "    saved = mod.BATCH.read_bytes()",
    "    result = json.loads(saved)",
    "    assert 'sampleStatus' not in result and result['records'][0]['games'] == 12",
    "    assert result['renataNasusReference']['placementCounts'] == [0]*8",
    "    outcomes = json.loads(receipt.read_text(encoding='utf-8'))['queries']",
    "    assert [(row['status'], row['games']) for row in outcomes] == [('refreshed', 12), ('empty', 0)]",
    "    receipt.unlink()",
    "    sampled['DA_Viego19-1'] = [0]*8",
    "    try:",
    "        mod.main()",
    "        raise AssertionError('an all-zero opening refresh should not replace the existing batch')",
    "    except ValueError as error:",
    "        assert 'launch guide samples are empty' in str(error)",
    "    assert mod.BATCH.read_bytes() == saved and not receipt.exists()",
    "    patch.write_text(json.dumps({**cohort, 'launchTransition': False}), encoding='utf-8')",
    "    sampled['DA_Viego19-1'] = [12, 0, 0, 0, 0, 0, 0, 0]",
    "    try:",
    "        mod.main()",
    "        raise AssertionError('a regular refresh must still require the anchor')",
    "    except ValueError as error:",
    "        assert 'anchor sample is empty' in str(error)",
    "    assert mod.BATCH.read_bytes() == saved and not receipt.exists()",
  ].join("\n");
  const result = spawnSync(python, [...flags, "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("opening carry collection requires an audited loadout and keeps the 100-game display floor", () => {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = [
    "import importlib.util, json, pathlib, sys, tempfile",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('carry_refresh', 'scripts/refresh-guide-carries.py')",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "plan = {'sectionId':'guide', 'teamId':'board', 'board':'八级', 'carryId':'viego', 'tankId':'briar',",
    "        'anchorIds':['briar'], 'carryItems':[], 'tankItems':[], 'traits':{}}",
    "units = [{'id':uid, 'name':name, 'nameEn':name, 'cost':3} for uid, name in [('viego','Viego'), ('briar','Briar')]]",
    "edition = {'id':'s19-live-19.1.0.6045507', 'units':units, 'traits':[]}",
    "gear = ['GearA','GearB','GearC']",
    "lookup = {'_metadata':{'set':'TFTSet19', 'patch':'19.1', 'release':'rls-19.1.0.6045507.Set19.Shipping.live'},",
    "          'units':[{'apiName':f'DA_{unit[\"name\"]}19', 'name':unit['name'], 'cost':unit['cost'], 'shopUnit':True} for unit in units],",
    "          'items':[{'apiName':item, 'tags':['Item.Equippable.Item.Craftable']} for item in gear], 'traits':[]}",
    "match = {'match_id':'NA1_1', 'placement':1, 'set':'TFTSet19', 'patch':'19.1', 'b_patch_version':'', 'queue':'1100',",
    "         'unit_tier_numitems':['DA_Viego19_3_3', 'DA_Briar19_2_0'], 'traits':[],",
    "         'unit_buildNames':['DA_Viego19&' + '|'.join(gear)]}",
    "schema = {'guide-carry-queries.json':[plan], 'season.json':edition, 'trait-reference.json':{},",
    "          'hero-augments.json':[], 'item-reference.json':{'items':{}}, 'guide-placement.json':{'records':[]}}",
    "mod.read = schema.__getitem__",
    "payloads = {'recent_matches': {'data':[match]}, 'total':{'data':[{'placement_count':[12,0,0,0,0,0,0,0]}]}}",
    "def fetch(url):",
    "    if '/lookups/' in url: return lookup",
    "    assert 'queue=1100' in url and 'patch=19.1' in url",
    "    return payloads[url.partition('?')[0].rsplit('/', 1)[-1]]",
    "mod.fetch = fetch",
    "with tempfile.TemporaryDirectory() as directory:",
    "    mod.DATA = pathlib.Path(directory)",
    "    patch = mod.DATA / 'current-patch.json'",
    "    active = {'seasonId':'s19-live', 'build':'6045507', 'effectiveAt':'2026-12-02T17:30:00Z', 'metaTftPatch':{'patch':'19.1'}}",
    "    patch.write_text(json.dumps({**active,'launchTransition':True}), encoding='utf-8')",
    "    sys.argv = ['refresh-guide-carries.py']",
    "    mod.main()",
    "    target = mod.DATA / 'guide-carry-stats.json'",
    "    saved = target.read_bytes()",
    "    result = json.loads(saved)",
    "    assert result['minGames'] == 100 and result['rows'][0]['games'] == 12 and result['rows'][0]['completedGames'] == 1",
    "    from types import SimpleNamespace",
    "    pbe = SimpleNamespace(pbe=True, set_name='TFTSet19', match_queue='1090', window={'patch':'19.2','b_patch':''})",
    "    first_patch = {**match, 'match_id':'PBE1_1', 'patch':'19.2', 'b_patch_version':'_', 'queue':'1090'}",
    "    api_units = {'viego':'DA_Viego19', 'briar':'DA_Briar19'}",
    "    params = (api_units, ['DA_Viego19_3_3'], [], set(gear), {}, None)",
    "    assert mod.audit_games([first_patch], plan, pbe, *params)[0]['completedGames'] == 1",
    "    pbe.window['b_patch'] = 'c'",
    "    try:",
    "        mod.audit_games([first_patch], plan, pbe, *params)",
    "        raise AssertionError('a base-patch match must not count for a hotfix')",
    "    except ValueError as error:",
    "        assert 'Unexpected recent match cohort' in str(error)",
    "    for failure, value, rows in [('missing audited loadout', True, []), ('regular threshold', False, [match])]:",
    "        patch.write_text(json.dumps({**active,'launchTransition':value}), encoding='utf-8')",
    "        payloads['recent_matches']['data'] = rows",
    "        try:",
    "            mod.main()",
    "            raise AssertionError(failure)",
    "        except ValueError as error:",
    "            assert 'No usable anchor sample' in str(error)",
    "        assert target.read_bytes() == saved",
    "    from urllib.parse import parse_qsl, urlencode, urlsplit",
    "    plan['useBoardCarryFilter'] = True",
    "    gear_filter = ('sf[0][or][0][unit_item_unique]', 'DA_Viego19-1&DA_Bloodthirster-1')",
    "    schema['guide-placement.json']['records'] = [{'sectionId':'guide','conditions':{'teamId':'board','kind':'full'},",
    "        'url':mod.EXPLORER + urlencode([gear_filter])}]",
    "    def filtered_fetch(url):",
    "        if '/lookups/' not in url:",
    "            pairs = [(key, value) for key, value in parse_qsl(urlsplit(url).query) if key.startswith('sf[')]",
    "            assert pairs == [gear_filter]",
    "        return fetch(url)",
    "    mod.fetch = filtered_fetch",
    "    sys.argv = ['refresh-guide-carries.py', '--team', 'board']",
    "    payloads['recent_matches']['data'] = [match]",
    "    mod.main()",
    "    row, = json.loads(target.read_bytes())['rows']",
    "    assert gear_filter in parse_qsl(urlsplit(row['url']).query) and not row['gearComparable']",
  ].join("\n");
  const result = spawnSync(python, [...flags, "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("a rebuilt fixed-board query retains its named-unit equipment filters", () => {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = [
    "import importlib, sys",
    "from types import SimpleNamespace",
    "from urllib.parse import parse_qsl, urlencode, urlsplit",
    "sys.path.insert(0, 'scripts')",
    "mod = importlib.import_module('refresh-guide-distributions')",
    "filters = [('sf[0][!or][0][unit_item_unique]', 'DA_Renekton19-1&DA_InfinityEdge-1'),",
    "           ('sf[0][!or][1][unit_item_unique]', 'DA_Renekton19-1&DA_SteraksGage-1')]",
    "old = {'url': mod.EXPLORER + '?' + urlencode(filters), 'sampleScope':'鳄鱼排除指定输出装',",
    "       'conditions':{'teamId':'board', 'kind':'full'}}",
    "cohort = SimpleNamespace(build='12345', set_name='TFTSet19', window={'queue':'PBE','patch':'19.2','b_patch':'','days':'3'})",
    "ids = {'renekton':'DA_Renekton19', 'ashe':'DA_Ashe19'}",
    "board = {'sectionId':'guide', 'teamId':'board', 'population':2, 'roster':['ashe','renekton'],",
    "         'units':['DA_Ashe19-1','DA_Renekton19-1'], 'signature':'[2,[\"ashe\",\"renekton\"]]'}",
    "plan = {'seasonId':'s19-pbe', 'build':cohort.build, 'boards':[board]}",
    "result, = mod.prepare_board_queries({'records':[old]}, plan, 's19-pbe', cohort, ids)",
    "query = parse_qsl(urlsplit(result['url']).query, keep_blank_values=True)",
    "assert mod.equipped_item_group(query, set(ids.values())) == filters",
    "assert result['sampleScope'] == old['sampleScope']",
    "catalog = dict(seasonId='live', build=cohort.build, boards=[dict(sectionId='guide', teamId='board',",
    "    edition='live', units=board['roster'], querySignature=board['signature'])])",
    "old.update(sectionId='guide', population=2, build=cohort.build, querySignature='previous')",
    "old['conditions'].update(population=2)",
    "old['url'] += '&tab=comps'",
    "repair = lambda planned: mod.catalog_repairs(dict(records=[old]), catalog, planned, 'live', cohort, ids)",
    "assert repair([]) == [board] and repair([board]) == []",
    "old['url'] += '&trait=DA_OceanSong19_1'",
    "assert repair([]) == []",
    "assert mod.catalog_repairs(dict(records=[result]), catalog, [], 'live', cohort, ids) == []",
    "triple = [(f'sf[0][and][{index}][unit_item_unique]', f'DA_Renekton19-1&DA_{item}-1')",
    "          for index, item in enumerate(('GuinsoosRageblade', 'TitansResolve', 'Bloodthirster'))]",
    "assert mod.equipped_item_group(triple, set(ids.values())) == triple",
    "for invalid in [triple[:1] + filters[1:], triple[:2] + [(triple[2][0], triple[0][1])]]:",
    "    try:",
    "        mod.equipped_item_group(invalid, set(ids.values()))",
    "    except ValueError:",
    "        continue",
    "    raise AssertionError('An exact equipment group must retain one operator and distinct items')",
    "try:",
    "    mod.equipped_item_group(query, {'DA_Ashe19'})",
    "except ValueError:",
    "    pass",
    "else:",
    "    raise AssertionError('A fixed board cannot silently lose the equipment filter holder')",
  ].join("\n");
  const result = spawnSync(python, [...flags, "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("fixed board refresh totals alternative trait effects without mixing tiers or rosters", () => {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = [
    "import importlib, sys",
    "from types import SimpleNamespace",
    "from urllib.parse import urlencode",
    "sys.path.insert(0, 'scripts')",
    "mod = importlib.import_module('refresh-guide-distributions')",
    "tiers = 'DA_TrueDamage19_3,DA_TrueDamage19_4,DA_TrueDamage19_5,DA_TrueDamage19_6'",
    "senna = 'DA_Senna19'",
    "def row(roster, traits, counts):",
    "    return {'units_traits': roster + '|' + traits, 'placement_count': counts, 'total_games': sum(counts)}",
    "rows = [row(senna, 'DA_TrueDamage19_3&DA_Hitmaker19_1', [1,0,0,0,0,0,0,0]),",
    "        row(senna, 'DA_TrueDamage19_6&DA_Hitmaker19_1', [0,2,0,0,0,0,0,0]),",
    "        row(senna, 'DA_TrueDamage19_2&DA_Hitmaker19_1', [0,0,3,0,0,0,0,0]),",
    "        row(senna, 'DA_TrueDamage19_3', [0,0,0,4,0,0,0,0]),",
    "        row('DA_Yasuo19', 'DA_TrueDamage19_3&DA_Hitmaker19_1', [0,0,0,0,5,0,0,0])]",
    "calls, closed = [], []",
    "class Session:",
    "    def close(self): closed.append(self)",
    "    def mount(self, *args): pass",
    "    def get(self, url, params, timeout):",
    "        calls.append((self, params))",
    "        assert url.endswith('exact_units_traits2') and ('trait', tiers) in params",
    "        result = [] if len(calls) == 1 else rows",
    "        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: {'data': result})",
    "sys.modules['requests'] = SimpleNamespace(Session=Session)",
    "sys.modules['requests.adapters'] = SimpleNamespace(HTTPAdapter=lambda **kwargs: None)",
    "sys.modules['urllib3.util.retry'] = SimpleNamespace(Retry=lambda **kwargs: None)",
    "query = [('tab','comps'), ('set','TFTSet19'), ('queue','1100'), ('patch','19.1'), ('b_patch','b'), ('days',3),",
    "         ('unit',senna+'-1'), ('trait',tiers), ('trait','DA_Hitmaker19_1')]",
    "window = dict(query[2:6], rank='CHALLENGER,DIAMOND,GRANDMASTER,MASTER')",
    "samples = [{'url': mod.EXPLORER + '?' + urlencode(pairs), 'games': 21} for pairs in [query, query[::-1]]]",
    "with mod.explorer_pool(max_workers=1) as pool:",
    "    snapshots = mod.collect_counts(pool, samples, window, 'TFTSet19')",
    "assert len(calls) == 2 and calls[0] == calls[1] and closed == [calls[0][0]]",
    "assert ('rank', window['rank']) in calls[0][1] and ('permit_filter_adjustment', 'false') in calls[0][1]",
    "assert len(snapshots) == 2 and all(counts == [1,2,0,0,0,0,0,0] for counts in snapshots.values())",
  ].join("\n");
  const result = spawnSync(python, [...flags, "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("a web guide board query is marked and checked on its own fixed roster", () => {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = [
    "import importlib, importlib.util, sys",
    "from types import SimpleNamespace",
    "sys.path.insert(0, 'scripts')",
    "mod = importlib.import_module('refresh-guide-distributions')",
    "spec = importlib.util.spec_from_file_location('verify_data', 'scripts/verify-data-integrity.py')",
    "verify = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(verify)",
    "cohort = SimpleNamespace(build='12345', set_name='TFTSet19', window={'queue':'1100','patch':'19.1','b_patch':'b','days':'3'})",
    "ids = {'renekton':'DA_Renekton19', 'ashe':'DA_Ashe19'}",
    "board = {'sectionId':'web-guide', 'teamId':'board', 'population':2, 'roster':['ashe','renekton'], 'webGuide': True,",
    "         'units':['DA_Ashe19-1','DA_Renekton19-1'], 'signature':'[2,[\"ashe\",\"renekton\"]]'}",
    "plan = {'seasonId':'s19-live', 'build':cohort.build, 'boards':[board]}",
    "row, = mod.prepare_board_queries({'records':[]}, plan, 's19-live', cohort, ids)",
    "assert row['webGuide'] is True",
    "errors = []",
    "import re",
    "source_ids = {source: unit for unit, source in ids.items()} | {'DA_Lulu19':'lulu', 'DA_Annie19':'annie'}",
    "args = (row['conditions'], '12345', re.fullmatch(r'(\\d+\\.\\d+)([a-z]?)', '19.1b'), False, source_ids, 'row')",
    "verify.check_web_guide_query(row, *args, errors)",
    "assert errors == [], errors",
    "verify.check_web_guide_query({**row, 'roster':['ashe']}, *args, errors)",
    "assert errors, 'a roster that no longer matches its signature is rejected'",
    "wrong_units = row['url'].replace('DA_Ashe19-1', 'DA_Lulu19-1').replace('DA_Renekton19-1', 'DA_Annie19-1')",
    "wrong_windows = [('TFTSet19', 'TFTSet18'), ('queue=1100', 'queue=PBE'), ('patch=19.1', 'patch=19.2'),",
    "                 ('b_patch=b', 'b_patch='), ('https://', 'http://'), ('/explorer', '/another-page')]",
    "for url in [wrong_units, *(row['url'].replace(old, new) for old, new in wrong_windows)]:",
    "    errors = []",
    "    assert url != row['url']",
    "    verify.check_web_guide_query({**row, 'url':url}, *args, errors)",
    "    assert errors, f'wrong explorer query was accepted: {url}'",
    "verify.collect_public_boards = lambda *_: ({('web-guide','board'): {}}, {}, {})",
    "unmerged = {**row, 'conditions': {**row['conditions'], 'teamId': 'unmerged-board'}}",
    "inventory = verify.release_inventory({'sections': []}, [], {'rows': []}, {'records': [row, unmerged]})",
    "assert 'sample:fixed/board' in inventory and 'sample:fixed/unmerged-board' not in inventory, inventory",
    "batch = {'patch':'Ranked 19.1b', 'window':'3 天', 'records':[{**row}, {**unmerged}, {**row, 'webGuide': None}]}",
    "assert mod.retire_unplanned_web_guide_records(batch, plan) == ['unmerged-board']",
    "kept, parked, repository = batch['records']",
    "assert 'sourcePeriod' not in kept and 'sourcePeriod' not in repository, batch",
    "assert parked['sourcePeriod']['window'].startswith('已停止统计'), parked",
  ].join("\n");
  const result = spawnSync(python, [...flags, "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("targeted system core refresh subtracts overlaps by place without refreshing fixed boards", () => {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = [
    "import importlib.util, json, pathlib, sys, tempfile",
    "from types import SimpleNamespace",
    "from urllib.parse import parse_qs, urlsplit",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('guide_refresh', 'scripts/refresh-guide-distributions.py')",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "def url(unit):",
    "    return f'https://www.metatft.com/explorer?tab=units&set=TFTSet19&queue=PBE&patch=19.1&b_patch=b&days=3&unit=DA_{unit}19-1'",
    "with tempfile.TemporaryDirectory() as directory:",
    "    mod.DATA = pathlib.Path(directory)",
    "    mod.BATCH = mod.DATA / 'guide-placement.json'",
    "    (mod.DATA / 'season.json').write_text(json.dumps({'id': 's19-pbe.fixture'}), encoding='utf-8')",
    "    window = {'queue': 'PBE', 'patch': '19.1', 'b_patch': 'c', 'days': '3'}",
    "    mod.current_cohort = lambda _: SimpleNamespace(pbe=True, build='6045507', edition='s19-pbe', version='19.1c', window=window, set_name='TFTSet19', number=19)",
    "    fixed = {'games': 57, 'url': url('Jayce'), 'conditions': {'kind': 'full', 'teamId': 'same-board', 'population': 8}}",
    "    single = {'url': url('Viego'), 'systemSample': True, 'conditions': {'kind': 'core', 'teamId': 'same-board'}}",
    "    combined = {'url': url('Proof'), 'systemSample': True, 'conditions': {'kind': 'core', 'teamId': 'other-board'}, 'queryParts': [",
    "        {'url': url('Kaisa'), 'excludeUrl': url('Overlap')}, {'url': url('Draven'), 'excludeUrl': url('AnotherOverlap')}, {'url': url('Braum')},",
    "    ]}",
    "    batch = {'build': '6045507', 'edition': 's19-pbe', 'patch': 'PBE 19.1c', 'date': '2026-11-26', 'records': [fixed, single, combined]}",
    "    mod.BATCH.write_text(json.dumps(batch), encoding='utf-8')",
    "    fetched = []",
    "    buckets = {'Viego': [6] * 8, 'Kaisa': list(range(1, 9)), 'Overlap': [1] * 8, 'Draven': [3] * 8, 'AnotherOverlap': [2] * 8, 'Braum': [4] * 8}",
    "    def fetch(source, set_name):",
    "        params = parse_qs(urlsplit(source).query)",
    "        assert set_name == 'TFTSet19' and params['b_patch'] == ['c']",
    "        if 'unit' not in params:",
    "            assert params == {key: [value] for key, value in {**window, 'tab': 'units', 'set': set_name}.items()}",
    "            fetched.append('overall')",
    "            return buckets['overall']",
    "        unit = params['unit'][0][3:-4]",
    "        fetched.append(unit)",
    "        return buckets[unit]",
    "    mod.fetch_counts = fetch",
    "    buckets['overall'] = [123] * 8",
    "    sys.argv = ['refresh-guide-distributions.py', '--system-cores-only']",
    "    mod.main()",
    "    saved = mod.BATCH.read_bytes()",
    "    result = json.loads(saved)",
    "    assert set(fetched) == set(buckets) and len(fetched) == len(buckets)",
    "    assert result['records'][0] == fixed and result['date'] == batch['date']",
    "    assert result['records'][1]['games'] == 48 and result['records'][1]['totalFinishes'] == 984",
    "    row = result['records'][2]",
    "    assert row['placementCounts'] == list(range(5, 13)) and row['games'] == 68 and row['mean'] == 348 / 68",
    "    assert row['totalFinishes'] == 984",
    "    assert all('b_patch=c' in source for part in row['queryParts'] for source in part.values())",
    "    fetched.clear()",
    "    sys.argv += ['--team', 'same-board']",
    "    mod.main()",
    "    assert sorted(fetched) == ['Viego', 'overall'] and mod.BATCH.read_bytes() == saved",
    "    sys.argv = sys.argv[:2]",
    "    buckets['Overlap'] = [2] * 8",
    "    try:",
    "        mod.main()",
    "        raise AssertionError('expected an invalid subset to fail the entire refresh')",
    "    except ValueError as error:",
    "        assert 'excluded sample exceeds' in str(error)",
    "    assert mod.BATCH.read_bytes() == saved",
    "    sys.argv += ['--team', 'same-board']",
    "    buckets['overall'] = [0] * 8",
    "    mod.main()",
    "    refreshed = json.loads(mod.BATCH.read_bytes())['records']",
    "    assert refreshed[1]['games'] == 48 and 'totalFinishes' not in refreshed[1]",
    "    assert refreshed[2]['totalFinishes'] == 984",
  ].join("\n");
  const result = spawnSync(python, [...flags, "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("Ashe carry refresh preserves Renekton equipment exclusions with an unrestricted system sample", () => {
  const command = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = [
    "import importlib.util, sys",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('carry_refresh', 'scripts/refresh-guide-carries.py')",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "plan = next(row for row in mod.read('guide-carry-queries.json') if row['carryId'] == 'ashe')",
    "records = mod.read('guide-placement.json')['records']",
    "filters = mod.carry_equipment_group(plan, records, {'DA_Renekton19'})",
    "assert filters and all(k.startswith('sf[0][!or]') and v.startswith('DA_Renekton19-1&') for k, v in filters)",
    "system_only = [row for row in records if row.get('systemSample')]",
    "try:",
    "    mod.carry_equipment_group(plan, system_only, {'DA_Renekton19'})",
    "    raise AssertionError('must stop when the fixed-board exclusions are missing')",
    "except ValueError as error:",
    "    assert 'fixed-board equipment group' in str(error)",
  ].join("\n");
  const result = spawnSync(command[0], [...command.slice(1), "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("trait refresh preserves Senna filters and skips compound system samples", () => {
  const candidates = process.platform === "win32" ? [["py", "-3"], ["python"], ["python3"]] : [["python3"], ["python"]];
  const python = candidates.find(([cmd, ...flags]) =>
    spawnSync(cmd, [...flags, "-c", "import sys"], { stdio: "ignore" }).status === 0);
  assert.ok(python, "Python 3 required");
  const [cmd, ...flags] = python;
  const script = [
    "import importlib.util, sys",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('trait_refresh', 'scripts/refresh-trait-stats.py')",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "jazz = 'DA_Jazz19_1,DA_Jazz19_2,DA_Jazz19_3'",
    "td = {'apiName':'DA_TrueDamage19', 'en_name':'True Damage', 'effects':[{'minUnits': v} for v in (3,3,5,5,5,5)]}",
    "mapping, sources = mod.lookup_mapping({'traits':[td]}, {'traits':[{'id':'true-damage','nameEn':'True Damage','thresholds':[3,5]}]})",
    "keys = [td['apiName']+'_'+str(i) for i in range(1,7)]",
    "assert [mapping[k][1] for k in keys] == list('355355')",
    "totals = mod.summarize({k:[2**i]+[0]*7 for i,k in enumerate(keys)},mapping)['true-damage']",
    "assert (totals['3'][0], totals['5'][0]) == (9,54)",
    "damage = ','.join(sources['true-damage']['3'])",
    "wildcard = 'DA_Senna19-1_.*_3'",
    "mapping.update({tier: ('jazz', str(n)) for n, tier in enumerate(jazz.split(','), 2)})",
    "query = mod.urlencode([('set', 'TFTSet19'), ('tab', 'units'), ('unit', wildcard), ('trait', damage), ('trait', jazz)])",
    "base = 'https://www.metatft.com/explorer?set=TFTSet19&tab=units&unit=DA_Draven19-1'",
    "composite = {'url': base + '&unit=!DA_Viego19-1', 'systemSample': True, 'queryParts': [{'url': base, 'excludeUrl': base + '&unit=DA_Viego19-1'}]}",
    "mod.load = lambda _: {'records': [{'url': 'https://www.metatft.com/explorer?' + query}, composite]}",
    "scopes = mod.published_scopes(mapping, 'TFTSet19')",
    "assert sorted(tuple(scope[2]) for scope in scopes.values()) == sorted([(jazz,), (damage,), (jazz, damage)])",
    "job = next(job for job in scopes.items() if set(job[1][2]) == {jazz, damage})",
    "assert jazz.replace(',', '%2C') in job[0]",
    "observed = []",
    "mod.placements = lambda window, params: observed.extend(params) or {}",
    "_, sample = mod.guide_scope(job, mapping, {'DA_Senna19': '赛娜'}, {}, {'jazz': '爵士乐', 'true-damage': '真实伤害'}, 'TFTSet19')",
    "assert ('unit_tier_numitems_unique', wildcard) in observed",
    "assert ('trait', jazz) in observed and all(('trait', pin) not in observed for pin in jazz.split(','))",
    "assert '赛娜3件装' in sample['labels'] and '2/3/4爵士乐' in sample['labels']",
    "assert '3真实伤害' in sample['labels'] and ('trait', damage) in observed",
    "from importlib import import_module",
    "check = import_module('verify-data-integrity').check_true_damage_pin",
    "errors = []",
    "for value in [','.join(sources['true-damage']['5']),keys[1], ','.join(keys[2:])]:",
    "    check({'url':'?trait='+value}, {'kind':'full','trait':{'id':'true-damage','level':5}}, 'fixed', errors)",
    "assert len(errors)==2",
  ].join("\n");
  const result = spawnSync(cmd, [...flags, "-X", "utf8", "-B", "-c", script], { cwd: site, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("daily dry-run lists every step in order and leaves the checkout unchanged", t => {
  const cwd = fixture(t);
  const config = join(cwd, "data", "current-patch.json");
  writeFileSync(config, JSON.stringify(pbeFixturePatch));
  const baseline = snapshot(cwd);
  const result = run(cwd, "--profile", "daily", "--archive", "--dry-run");
  assert.equal(result.status, 0, result.stderr);
  const steps = result.stdout.trim().split(/\r?\n/).slice(1);
  assert.deepEqual(steps.map(line => line.split(" · ")[0].replace(/^\d+\. /, "")), [
    "hero-stats", "item-wearers", "special-item-wearers", "emblem-stats", "guide-placement", "trait-stats",
    "guide-family-stats + comp-trends", "guide-carry-stats",
    "patch-recommendations", "patch-recommendation-stats", "data:verify", "archive", "data:verify",
  ]);
  assert.match(steps[0], /node scripts\/prepare-hero-stats\.mjs$/);
  assert.match(steps[3], /scripts\/prepare-emblem-stats\.mjs$/);
  assert.match(steps[4], /scripts\/refresh-guide-distributions\.py --catalog outputs\/family-review\/catalog\.json$/);
  assert.match(steps[6], /scripts\/refresh-guide-families\.mjs --catalog outputs\/family-review\/catalog\.json --trends data\/comp-trends\.json$/);
  assert.match(steps.at(-2), /archive-stat-period\.mjs --channel pbe$/);
  assert.match(steps.at(-1), /scripts\/verify-data-integrity\.py$/);
  assert.deepEqual(snapshot(cwd), baseline);

  writeFileSync(config, JSON.stringify({ ...pbeFixturePatch, seasonId: "s19-live", queue: "RANKED",
    tierFilter: "DIAMOND,MASTER", metaTftPatch: { patch: "19.1" } }));
  const liveBaseline = snapshot(cwd);
  const ranked = run(cwd, "--profile", "daily", "--archive", "--dry-run");
  assert.equal(ranked.status, 0, ranked.stderr);
  assert.match(ranked.stdout, /另采 · position-stats/);
  assert.match(ranked.stdout, /archive-stat-period\.mjs --channel ranked --patch 19\.1/);
  assert.deepEqual(snapshot(cwd), liveBaseline);
});

test("the runner restores a collected file when the gate fails", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", "comp-trends.json");
  const original = readFileSync(file);
  const edition = readJson(join(cwd, "data", "season.json")).id;
  writeFileSync(join(cwd, "catalog.json"), JSON.stringify({ seasonId: edition, boards: [{ edition }] }));
  writeFileSync(join(cwd, "scripts", "refresh-guide-families.mjs"), [
    'import { writeFileSync } from "node:fs";',
      'if (!process.argv.includes("--trends-only")) process.exit(2);',
    'writeFileSync("data/comp-trends.json", "{}");',
  ].join("\n"));
  const result = run(cwd, "--module", "comp-trends", "--catalog", "catalog.json");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /comp-trends\.json.*series 缺失/);
  assert.deepEqual(readFileSync(file), original);
  assert.ok(!readdirSync(join(cwd, "data")).some(name => name.endsWith(".lock") || name.endsWith(".rollback")));
});

test("a collector that exits successfully with a missing output cannot create a publish receipt", t => {
  const cwd = fixture(t);
  const edition = readJson(join(cwd, "data", "season.json")).id;
  writeFileSync(join(cwd, "catalog.json"), JSON.stringify({ seasonId: edition, boards: [{ edition }] }));
  const collector = join(cwd, "scripts", "refresh-guide-families.mjs");
  const receipt = join(cwd, "collected.json");
  const family = join(cwd, "data", "guide-family-stats.json");
  const original = readFileSync(family);
  const args = ["--profile", "fast", "--catalog", "catalog.json", "--receipt", receipt];
  const rewriteFamily = [
    'import { readFileSync, renameSync, writeFileSync } from "node:fs";',
    'const family = "data/guide-family-stats.json";',
    'writeFileSync(family + ".tmp", readFileSync(family));',
    'renameSync(family + ".tmp", family);',
  ];
  writeFileSync(collector, rewriteFamily.join("\n"));
  const partial = run(cwd, ...args);
  assert.equal(partial.status, 1, partial.stdout);
  assert.match(partial.stderr, /采集器未产出数据.*comp-trends/);
  assert.ok(!existsSync(receipt));
  assert.deepEqual(readFileSync(family), original);

  writeFileSync(collector, [...rewriteFamily,
    'const trends = "data/comp-trends.json";',
    'writeFileSync(trends + ".tmp", readFileSync(trends));',
    'renameSync(trends + ".tmp", trends);',
  ].join("\n"));
  const complete = run(cwd, ...args);
  assert.equal(complete.status, 0, complete.stderr || complete.stdout);
  assert.deepEqual(readJson(receipt), { profile: "fast", modules: ["guide-family-stats", "comp-trends"] });
  assert.deepEqual(readFileSync(family), original);
});

test("fast refresh rebuilds a published board query and preserves its old exact sample", t => {
  const cwd = fixture(t);
  const patch = readJson(join(cwd, "data", "current-patch.json"));
  const edition = readJson(join(cwd, "data", "season.json")).id;
  const known = readJson(join(cwd, "data", "conditional-gear-unit-ids.json")).units;
  const placementPath = join(cwd, "data", "guide-placement.json");
  const before = readJson(placementPath);
  const teamId = "00000000-0000-4000-8000-000000001283";
  const oldSample = before.records.find(row => row.conditions?.kind === "full" && row.conditions.teamId === teamId &&
    new URL(row.url).searchParams.get("tab") === "comps" && !row.sourcePeriod);
  assert.ok(oldSample?.roster.includes("shyvana"));
  const roster = oldSample.roster.map(unit => unit === "shyvana" ? "bard" : unit);
  const board = {
    sectionId: "sample-block-0338", teamId, population: 8, roster,
    units: roster.map(unit => known[unit] + "-1"), signature: JSON.stringify([8, [...roster].sort()]),
  };
  const duplicates = { ...board, teamId: "00000000-0000-4000-8000-000000000078",
    roster: ["vayne", "vayne"], units: [known.vayne + "-1", known.vayne + "-1"], population: 2 };
  const planPath = join(cwd, "board-queries.json");
  const plan = { seasonId: patch.seasonId, build: patch.build, boards: [board, duplicates] };
  writeFileSync(planPath, JSON.stringify(plan));
  writeFileSync(join(cwd, "catalog.json"), JSON.stringify({ seasonId: edition, boards: [{ edition }] }));
  cpSync(join(site, "scripts", "refresh-guide-distributions.py"), join(cwd, "scripts", "collector.py"));
  writeFileSync(join(cwd, "scripts", "refresh-guide-distributions.py"), [
    "import collector",
    "collector.fetch_counts = lambda url, _: [8, 7, 6, 5, 4, 3, 2, 1]",
    "collector.main()",
  ].join("\n"));
  writeFileSync(join(cwd, "scripts", "refresh-guide-families.mjs"), [
    'import { readFileSync, renameSync, writeFileSync } from "node:fs";',
    'for (const id of ["guide-family-stats", "comp-trends"]) {',
    '  const filename = "data/" + id + ".json";',
    '  writeFileSync(filename + ".tmp", readFileSync(filename));',
    '  renameSync(filename + ".tmp", filename);',
    '}',
  ].join("\n"));
  const receipt = join(cwd, "collected.json");
  const args = ["--profile", "fast", "--catalog", "catalog.json", "--receipt", receipt, "--board-queries", "board-queries.json"];
  const blocked = run(cwd, ...args);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /duplicate units/);
  assert.ok(!existsSync(receipt));
  assert.deepEqual(readJson(placementPath), before);
  writeFileSync(planPath, JSON.stringify({ ...plan, boards: [board] }));
  const result = run(cwd, ...args);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { guidePlacement, ...collected } = readJson(receipt);
  assert.deepEqual(collected, {
    profile: "fast", modules: ["guide-placement", "guide-family-stats", "comp-trends"], boardQueries: true,
  });
  assert.equal(guidePlacement.build, patch.build);
  assert.deepEqual(guidePlacement.queries.map(({ teamId, status, games }) => ({ teamId, status, games })),
    [{ teamId, status: "refreshed", games: 36 }]);
  const after = readJson(placementPath);
  assert.equal(after.date, before.date);
  const refreshedSamples = after.records.filter(row => row.querySignature && row.conditions?.teamId === teamId && !row.sourcePeriod);
  assert.equal(refreshedSamples.length, 1);
  assert.deepEqual(after.records.filter(row => row.querySignature && row.conditions?.teamId !== teamId),
    before.records.filter(row => row.querySignature && row.conditions?.teamId !== teamId));
  const [current] = refreshedSamples;
  assert.equal(current.querySignature, board.signature);
  assert.deepEqual(current.roster, [...roster].sort());
  assert.deepEqual(current.placementCounts, [8, 7, 6, 5, 4, 3, 2, 1]);
  const query = new URL(current.url).searchParams;
  assert.deepEqual(query.getAll("unit").sort(), [...board.units].sort());
  assert.equal(query.get("level"), "8");
  assert.equal(query.get("duplicate_unit_count"), "0");
  assert.equal(query.get("emblem_count"), null);
  assert.equal(query.get("tactician_item_count"), null);
  const historical = after.records.find(row => row.url === oldSample.url);
  assert.deepEqual(historical, { ...oldSample, sourcePeriod: { patch: before.patch, window: "旧棋盘 · " + before.window } });

  const nextRoster = roster.map(unit => unit === "bard" ? "amumu" : unit);
  const next = { ...board, roster: nextRoster, units: nextRoster.map(unit => known[unit] + "-1"),
    signature: JSON.stringify([8, [...nextRoster].sort()]) };
  writeFileSync(join(cwd, "board-queries.json"), JSON.stringify({ seasonId: patch.seasonId, build: patch.build, boards: [next] }));
  const refreshed = run(cwd, "--profile", "fast", "--catalog", "catalog.json", "--board-queries", "board-queries.json");
  assert.equal(refreshed.status, 0, refreshed.stderr || refreshed.stdout);
  const accepted = readJson(placementPath);
  assert.deepEqual(accepted.records.find(row => row.querySignature === current.querySignature),
    { ...current, sourcePeriod: historical.sourcePeriod });
  accepted.records.find(row => row.querySignature === next.signature).url = oldSample.url;
  writeFileSync(placementPath, JSON.stringify(accepted));
  const mismatched = run(cwd, "--verify");
  assert.equal(mismatched.status, 1, mismatched.stdout);
  assert.match(mismatched.stdout, /来源查询的棋子名单与绑定棋盘不一致/);
});

test("the archive writer recreates heroes and equipment archives from one batch", t => {
  const cwd = fixture(t);
  const latest = readJson(join(cwd, "data", "stats-history.json")).find(batch => batch.channel === "pbe");
  if (!latest) return t.skip("no committed PBE archive to replay");
  const directory = join(cwd, "public", "stats-history", latest.id);
  const heroes = readJson(join(directory, "heroes.json"));
  const equipment = readJson(join(directory, "equipment.json"));
  const current = readJson(join(cwd, "data", "current-patch.json"));
  if (current.seasonId !== `${latest.season}-pbe` || current.build !== latest.build) {
    return t.skip("active snapshots and the most recent PBE archive have different batch keys");
  }
  const expected = [heroes, equipment.standard, equipment.special];
  rmSync(join(directory, "heroes.json"));
  rmSync(join(directory, "equipment.json"));
  const historyFile = join(cwd, "data", "stats-history.json");
  const historyBefore = readJson(historyFile);
  writeFileSync(historyFile, JSON.stringify(historyBefore.filter(batch => batch.id !== latest.id), null, 2) + "\n");
  for (const [index, file] of archivedFiles.entries()) {
    writeFileSync(join(cwd, "data", file), JSON.stringify(expected[index]));
  }
  const archive = () => spawnSync(process.execPath, ["scripts/archive-stat-period.mjs"], {
    cwd, encoding: "utf8", timeout: 20000,
  });
  const result = archive();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(readJson(join(directory, "heroes.json")), heroes);
  assert.deepEqual(readJson(join(directory, "equipment.json")), equipment);
  assert.ok(readJson(historyFile).some(batch => batch.id === latest.id));
  const files = [historyFile, join(directory, "heroes.json"), join(directory, "equipment.json")];
  const first = files.map(file => readFileSync(file));
  const repeated = archive();
  assert.equal(repeated.status, 0, repeated.stderr || repeated.stdout);
  assert.deepEqual(files.map(file => readFileSync(file)), first);
  assert.equal(run(cwd, "--verify").status, 0);
});

test("a new PBE build archives the same date and hotfix without replacing the old batch", t => {
  const cwd = fixture(t);
  const historyFile = join(cwd, "data", "stats-history.json");
  const before = readJson(historyFile);
  const prior = before.find(batch => batch.channel === "pbe" && batch.build && batch.metaTft &&
    batch.id === `pbe-${batch.season}-${batch.date}-${batch.metaTft.patch}${batch.metaTft.bPatch}`);
  if (!prior) return t.skip("no retained PBE archive to replay");
  const directory = join(cwd, "public", "stats-history", prior.id);
  const previousFiles = ["heroes.json", "equipment.json"].map(file => [file, readFileSync(join(directory, file))]);
  const [heroes, equipment] = previousFiles.map(([, bytes]) => JSON.parse(bytes));
  const build = String(Number(prior.build) + 1);
  const effectiveAt = new Date(Math.min(...[heroes, equipment.standard, equipment.special].map(item =>
    Date.parse(item.updatedAt))) - 1000).toISOString();
  writeFileSync(join(cwd, "data", "current-patch.json"), JSON.stringify({
    seasonId: `${prior.season}-pbe`, build, effectiveAt, metaTftPatch: prior.metaTft,
  }));
  for (const [index, data] of [heroes, equipment.standard, equipment.special].entries()) {
    writeFileSync(join(cwd, "data", archivedFiles[index]), JSON.stringify(data));
  }
  const archive = () => spawnSync(process.execPath, ["scripts/archive-stat-period.mjs", "--channel", "pbe"],
    { cwd, encoding: "utf8", timeout: 20000 });
  const id = `${prior.id}-${build}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = archive();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, new RegExp(`已归档 ${id}$`, "m"));
    const history = readJson(historyFile);
    assert.deepEqual(history.filter(batch => batch.id !== id), before);
    assert.equal(history.find(batch => batch.id === id).build, build);
    for (const [file, bytes] of previousFiles) {
      assert.deepEqual(readFileSync(join(directory, file)), bytes);
      assert.deepEqual(readJson(join(cwd, "public", "stats-history", id, file)), JSON.parse(bytes));
    }
  }
});

test("lock recovery only archives a confirmed exited local owner and never runs collection", t => {
  const cwd = fixture(t);
  const file = join(cwd, "data", ".data-refresh.lock");
  const owner = { host: hostname(), pid: process.pid, startedAt: "2026-12-01T01:00:00Z" };
  writeFileSync(file, JSON.stringify(owner));
  assert.match(run(cwd, "--recover-lock").stderr, /仍存活/);
  assert.deepEqual(readJson(file), owner);
  const child = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
  owner.pid = child.pid;
  writeFileSync(file, JSON.stringify(owner));
  assert.match(run(cwd, "--recover-lock", "--profile", "fast").stderr, /必须单独/);
  const result = run(cwd, "--recover-lock");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(file), false);
  const directory = join(cwd, "outputs", "refresh-locks");
  assert.deepEqual(readJson(join(directory, readdirSync(directory)[0])), owner);
});

test("release inventory rejects a held observation inserted between verified batches", () => {
  const errors = runIntegrityProbe(`
published = {"batchId":"old", "clusterId":"430033"}
baseline = {"series":[{"id":"s", "points":[published]}]}
candidate = {"series":[{"id":"s", "points":[published, {"batchId":"middle", "clusterId":"430033"},
                                             {"batchId":"last", "clusterId":"430001"}]}]}
errors = []
verify.check_isolated_trend_changes(baseline, candidate, {"isolatedBindings":[{"clusterId":"430033"}]}, errors)
print(json.dumps(errors))
`, {});
  assert.equal(errors.length, 1);
  assert.match(errors[0], /430033.*middle/);
});
