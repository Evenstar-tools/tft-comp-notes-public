import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

test("研究早报离线回归 · 选题、四档对照、完整桌与回合互证", () => {
  const [python, ...args] = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const run = spawnSync(python, [...args, "-S", "-B", "-X", "utf8",
    "-m", "unittest", "discover", "-s", "tests", "-p", "test_research*.py"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.error?.message || run.stderr + run.stdout);
  assert.match(run.stderr, /Ran [1-9]\d* tests?/);
});

test("同位补卡按整盘对齐，分星缺席或口径冲突只影响对应列", () => {
  const source = readFileSync(new URL("../scripts/research/stories.js", import.meta.url), "utf8");
  const { sameSlot } = runInNewContext(source + "\n({ sameSlot })", { studies: [], leads: [] });
  const stat = (url, games) => ({ url, counts: [games, 0, 0, 0, 0, 0, 0, 0] });
  const make = (id, games, count = 186) => ({
    batchAt: "batch", teamId: "lv9", level: 9, swapStars: ["jinx", "shyvana"],
    outIds: ["leona"], intoIds: [id],
    tiers: [{ key: "gm", original: stat("base", count), variant: stat(id, games),
      comparisons: games < 100 ? [] : [{ key: "slot1", original: stat("one", 101), variant: stat(id, 47) }] }],
  });
  const a = make("k-sante", 225), b = make("mel", 39), c = make("rell", 100);
  const pool = [a, b, c, make("other-baseline", 132, 148), { ...a, batchAt: "old" }];
  for (const start of [a, b]) {
    const { rows, columns } = sameSlot(start, pool, "gm");
    assert.deepEqual(Array.from(rows, row => row.intoIds[0]), ["k-sante", "mel", "rell"]);
    assert.equal(columns[0].variant(b).counts[0], 39);
    assert.equal(columns[1].variant(b), undefined);
    assert.equal(columns[1].variant(c).counts[0], 47);
  }
  c.tiers[0].comparisons[0].original = stat("other-filter", 101);
  assert.equal(sameSlot(b, pool, "gm").columns.length, 1);
  assert.equal(sameSlot(b, pool, "gm").rows.length, 3);
});
