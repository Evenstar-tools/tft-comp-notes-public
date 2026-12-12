import assert from "node:assert/strict";
import { test } from "node:test";
import season from "../data/season.json" with { type: "json" };
import { componentQuery, craftingOptions, readComponents } from "../domain/item-crafting.ts";
import { makeItemSearchTerms } from "../domain/item-search.ts";

const parts = season.items.filter(item => item.category === "component");
const terms = makeItemSearchTerms(parts, item => [item.name]);
const names = new Map(parts.flatMap(part => terms(part).map(term => [term, part.id])));
const bow = "TFT_Item_RecurveBow", rod = "TFT_Item_NeedlesslyLargeRod";

test("a single bow cannot supply both slots, two can and order does not matter", () => {
  const selected = componentQuery("反曲弓 ＋ 大棒", names);
  const { ready, missing } = craftingOptions(season.items, selected);
  assert.deepEqual(ready.map(row => row.id), ["TFT_Item_GuinsoosRageblade"]);
  assert.equal(missing.find(row => row.item.id === "TFT_Item_RapidFireCannon").part, bow);
  assert.deepEqual(craftingOptions(season.items, componentQuery("大棒 反曲之弓", names)).ready, ready);
  const again = craftingOptions(season.items, [...selected, bow]);
  assert.ok(again.ready.some(row => row.id === "TFT_Item_RapidFireCannon"));
  assert.ok(!again.missing.some(row => row.item.id === "TFT_Item_RapidFireCannon"));
  assert.deepEqual(componentQuery("大棒 + 未知", names), []);
});

test("restoring crafting links rejects completed gear and preserves duplicate components", () => {
  assert.equal(readComponents("TFT_Item_RapidFireCannon", parts), undefined);
  assert.deepEqual(readComponents([bow, "bogus", rod, rod, rod].join(","), parts), [bow, rod, rod]);
  assert.deepEqual(readComponents("", parts), []);
});
