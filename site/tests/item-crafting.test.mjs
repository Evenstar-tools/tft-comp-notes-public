import assert from "node:assert/strict";
import { test } from "node:test";
import season from "../data/season.json" with { type: "json" };
import { componentQuery, makeItemSearchTerms, matchesRecipe } from "../domain/item-search.ts";

const parts = season.items.filter(item => item.category === "component");
const terms = makeItemSearchTerms(parts, item => [item.name]);
const names = new Map(parts.flatMap(part => terms(part).map(term => [term, part.id])));
const recipes = query => season.items.filter(item => matchesRecipe(item, componentQuery(query, names)));

test("双散件搜索不计顺序，同一件不能重复使用", () => {
  const ready = recipes("反曲弓 ＋ 大棒");
  assert.deepEqual(ready.map(row => row.id), ["TFT_Item_GuinsoosRageblade"]);
  assert.deepEqual(recipes("大棒 反曲之弓"), ready);
  assert.deepEqual(recipes("反曲弓"), []);
  assert.deepEqual(recipes("反曲弓 反曲弓").map(item => item.id), ["TFT_Item_RapidFireCannon"]);
  assert.deepEqual(recipes("大棒 + 未知"), []);
});
