import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { positionHints } from "../domain/position-stats.ts";
import { compactPositions, refreshPositions, verifyPositions } from "../scripts/position-stats.mjs";
import { changedDataFiles } from "../scripts/check-auto-refresh.mjs";

const cohort = { set: "TFTSet19", pbe: false };
const mapping = { set: cohort.set, units: { vayne: "DA_Vayne19" } };
const updated = Date.now() - 1000;
const positions = Array.from({ length: 28 }, (_, i) => ({
  unit: mapping.units.vayne, position: "cell_" + (i + 1), count: 100 + i, win_rate: .5452,
}));

test("站位按列不翻转，频率分母包含被其他棋子挡住的格子，低样本与空格分开", () => {
  const snapshot = compactPositions({ updated, positions: [...positions.slice(1), { unit: "other" }] }, mapping);
  verifyPositions(snapshot, mapping, cohort);
  const row = snapshot.units.vayne;
  assert.deepEqual([0, 6, 7, 14, 21, 27].map(index => row[index]?.[0]), [121, 127, 114, 107, undefined, 106]);
  assert.throws(() => compactPositions({ updated, positions: [...positions, positions[0]] }, mapping), /重复/);
  const [rare, empty, corner] = positionHints([[99, 890], null, [99901, 545]]);
  assert.equal(rare.share, "<0.1%");
  assert.equal(rare.win, "—");
  assert.equal(empty, null);
  assert.equal(corner.share, "99.9%");
  assert.equal(corner.win, "54.5%");
  assert.equal(positionHints([[100, 0]])[0].win, "0.0%");
});

test("站位快照只进入有回执的正式服日更和全量，失败、缺失或倒退保留原件", async t => {
  const warnings = [];
  t.mock.method(console, "warn", message => warnings.push(message));
  t.mock.method(console, "log", () => {});
  const folder = await mkdtemp(join(tmpdir(), "positions-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const directory = pathToFileURL(folder + "/");
  const file = new URL("position-stats.json", directory);
  await writeFile(new URL("conditional-gear-unit-ids.json", directory), JSON.stringify(mapping));
  const collect = response => refreshPositions(cohort, { directory, request: async () => response });
  assert.equal(await collect(Response.json({ updated, positions })), updated);
  const original = await readFile(file, "utf8");
  const snapshot = JSON.parse(original);
  assert.throws(() => verifyPositions(snapshot, mapping, { ...cohort, pbe: true }), /赛季/);
  assert.throws(() => verifyPositions(snapshot, mapping, cohort, snapshot), /采样时间/);
  for (const response of [new Response(null, { status: 503 }),
    Response.json({ positions, updated: updated - 1 }),
    Response.json({ positions: positions.slice(3), updated: updated + 1 })]) {
    assert.equal(await collect(response), undefined);
    assert.equal(await readFile(file, "utf8"), original);
  }
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /503/);
  assert.match(warnings[1], /时间异常/);
  assert.match(warnings[2], /大面积缺失/);
  const path = "site/data/position-stats.json";
  const status = " M " + path + "\0";
  const receipt = { positionUpdatedAt: updated };
  for (const profile of ["daily", "all"]) {
    assert.deepEqual(changedDataFiles(status, profile, receipt), [path]);
    assert.throws(() => changedDataFiles(status, profile), /未授权/);
  }
  assert.throws(() => changedDataFiles(status, "fast", receipt), /回执/);
});
