import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { boardChanges } from "../scripts/research_board.mjs";

test("换人同时报开关和升降，忽略动态、星级与未跨档人数", () => {
  const traits = [
    {id:"guard",name:"保镖",thresholds:[2,4]}, {id:"mage",name:"法师",thresholds:[2,4]},
    {id:"a",name:"A",thresholds:[1,2]}, {id:"b",name:"B",thresholds:[1,4]},
    {id:"collab",name:"合奏",thresholds:[1],dynamic:true},
    {id:"k-da",name:"K/DA",thresholds:[1],countMode:"stars"},
  ];
  const unit = (id, name, list) => ({id, name, nameEn:id, traits:list});
  const units = [unit("keep","留",["guard","mage","a","b"]),unit("out","下",["guard","b","k-da"]),
    unit("in","上",["mage","a","collab"])];
  const [change] = boardChanges({units,traits}, [[["留","下"],["keep","in"]]]);
  assert.equal(change,"关 2 保镖 · 开 2 法师 · A 1 → 2");
});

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
