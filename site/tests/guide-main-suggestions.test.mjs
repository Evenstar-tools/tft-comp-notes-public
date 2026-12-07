import assert from "node:assert/strict";
import { test } from "node:test";
import { guideMainSampleMethod, suggestMainRoute } from "../domain/guide-main-suggestions.ts";

function route(id, mean, games, { method = "same", scope = "核心均名" } = {}) {
  return { id, title: id, href: "/guides/test?team=" + id, evidence: [{ mean, games, scope, method }] };
}

test("a matching variant needs 1,000 games and an improvement of at least 0.05", () => {
  const main = route("main", 4.15, 2000);
  const review = (...variants) => suggestMainRoute("guide", "guide", main, variants);
  assert.equal(review(route("small", 3.8, 999), route("close", 4.11, 3000)), undefined);
  const result = review(route("small", 3.8, 999), route("eligible", 4.10, 1000));
  assert.equal(result.candidate.id, "eligible");
  assert.equal(result.reason, "better");
  assert.equal(result.delta.toFixed(2), "0.05");
});

test("unlike scopes can request a review without publishing a difference", () => {
  const main = route("main", 4.15, 2000, { method: "lineup", scope: "名单共现" });
  const candidate = route("variant", 4.16, 1000);
  const result = suggestMainRoute("guide", "guide", main, [candidate]);
  assert.equal(result.reason, "missing");
  assert.equal(result.delta, undefined);
  assert.equal(result.main.sample.scope, "名单共现");
  assert.equal(result.candidate.sample.scope, "核心均名");
});

test("comparison preserves queue, days, trait, star and item filters, query partitions and sample scope", () => {
  const stem = "https://www.metatft.com/explorer?tab=units&patch=19.1&b_patch=b&queue=1100&days=3";
  const core = conditions => ({ kind: "core", ...conditions });
  const method = (url, conditions = core(), queryParts) => guideMainSampleMethod({ conditions, url, queryParts });
  const starting = stem + "&trait=DA_Example19_2&unit=DA_Ahri19-1_2_3&unit=DA_Garen19-1";
  const variant = stem + "&unit=DA_Rell19-1&unit=DA_Zeri19-1_2_3&trait=DA_Example19_2";
  assert.equal(method(starting), method(variant));
  for (const alternate of [
    variant.replace("1100", "PBE"), variant.replace("days=3", "days=2"),
    variant.replace("Example19_2", "Example19_1"), variant.replace("-1_2_3", "-1_2"),
  ]) assert.notEqual(method(starting), method(alternate));
  assert.notEqual(method(starting), method(starting, { kind: "full" }));
  assert.notEqual(method(starting), method(starting, core(), [{ url: variant, excludeUrl: starting + "&trait=DA_Other19_1" }]));
});
