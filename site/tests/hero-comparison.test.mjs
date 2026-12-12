import { test } from "node:test";
import assert from "node:assert/strict";
import { compareWith, portraitIndex, restoreComparison } from "../domain/hero-comparison.ts";
import data from "../data/season.json" with { type: "json" };

test("跨资料页对照只恢复本季的两位英雄，继续点头像固定第一位", () => {
  const units = new Map(data.units.map(unit => [unit.id, unit]));
  const saved = { open: true, ids: ["retired", "ashe", "ashe", null, "taric", "braum"] };
  const shelf = restoreComparison(saved, units);
  assert.deepEqual(shelf, { open: true, ids: ["ashe", "taric"] });
  assert.deepEqual(compareWith(shelf.ids, "ashe"), ["ashe", "taric"]);
  assert.deepEqual(compareWith(shelf.ids, "braum"), ["ashe", "braum"]);
  assert.deepEqual(restoreComparison({ ids: "ashe" }, units), { open: false, ids: [] });
});

test("对照入口只认英雄头像，原图与列表小图都能选，装备图标保留原点击", () => {
  const index = portraitIndex(data.units);
  const ashe = data.units.find(unit => unit.id === "ashe");
  assert.equal(index.get(ashe.image), "ashe");
  assert.equal(index.get(ashe.image.replace(/\.jpg$/, ".webp")), "ashe");
  assert.equal(index.get(data.items.find(item => item.image).image), undefined);
  assert.equal(index.get("/favicon.svg"), undefined);
});
