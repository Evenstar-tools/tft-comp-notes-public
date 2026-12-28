import test from "node:test";
import assert from "node:assert/strict";
import { boardTraitLink, compatibleTraitBatch, tierPerformance, traitPinLabel, traitScopeKey } from "../domain/trait-performance.ts";

test("the placement distribution gives an exact mean, top four and first; missing buckets stay empty", () => {
  assert.deepEqual(tierPerformance([2, 1, 0, 2, 0, 1, 1, 1]), { games: 8, mean: 33 / 8, top4: 5 / 8, win: 2 / 8 });
  for (const value of [undefined, [], Array(8).fill(0), [-1, 3, 0, 0, 0, 1, 1, 1]]) assert.equal(tierPerformance(value), undefined);
});

test("alternative A/B states retain one label and releasing the trait keeps unrelated filters", () => {
  const thresholds = { "3": ["TD_1", "TD_4"], "5": ["TD_2", "TD_3", "TD_5", "TD_6"] };
  assert.equal(traitPinLabel("TD_2,TD_3,TD_5,TD_6", thresholds), "5");
  assert.equal(traitPinLabel("TD_1,TD_4,TD_2", thresholds), "3/5");
  assert.equal(traitPinLabel("TD_1,Jazz_1", thresholds), undefined);
  assert.equal(traitScopeKey("https://www.metatft.com/explorer?set=TFTSet19&trait=TD_1%2CTD_4&trait=Jazz_1",
    Object.values(thresholds).flat()), ",Jazz_1");
});

test("comparing a board's trait retains population, exact unit equipment and any other pinned traits", () => {
  const url = "https://www.metatft.com/explorer?set=TFTSet19&level=8&unit=Renata-1_3_3&trait=Bodyguard_2&unit=Nasus-1&trait=KDA_4";
  assert.equal(traitScopeKey(url), "8,Nasus-1,Renata-1_3_3,Bodyguard_2,KDA_4");
  assert.equal(traitScopeKey(url, ["Bodyguard_2"]), "8,Nasus-1,Renata-1_3_3,KDA_4");
  const exact = url + "&tactician_item_count=0&emblem_count=0&duplicate_unit_count=0";
  assert.equal(traitScopeKey(exact, ["Bodyguard_2"]),
    "8,Nasus-1,Renata-1_3_3,KDA_4,duplicate_unit_count=0,emblem_count=0,tactician_item_count=0");
  const alternatives = url + "&trait=Jazz_1%2CJazz_2";
  assert.equal(traitScopeKey(alternatives), "8,Nasus-1,Renata-1_3_3,Bodyguard_2,Jazz_1%2CJazz_2,KDA_4");
  assert.equal(traitScopeKey(alternatives, ["Jazz_1", "Jazz_2"]), traitScopeKey(url));
  assert.notEqual(traitScopeKey(alternatives), traitScopeKey(url + "&trait=Jazz_1&trait=Jazz_2"));
  assert.equal(traitScopeKey(url.replace("TFTSet19", "TFTSet18")), undefined);
  const query = new URL(boardTraitLink("bodyguard", 6, "guideA", "alternateB"), "https://example.org").searchParams;
  assert.deepEqual(Object.fromEntries(query), { trait: "bodyguard", tier: "6", guide: "guideA", team: "alternateB" });
});

test("a snapshot is visible only for the same queue, patch and season", () => {
  assert.equal(compatibleTraitBatch("s19-pbe-19.1.0.5973071", 19, "PBE", "19.1"), true);
  assert.equal(compatibleTraitBatch("s19-pbe-19.1.0.6018196", 19, "PBE", "19.1b"), true);
  assert.equal(compatibleTraitBatch("s19-pbe-19.1a", 19, "PBE", "19.1b"), false);
  for (const edition of ["s19-live-19.1", "s19-pbe-19.10.2", "s20-pbe-19.1"]) {
    assert.equal(compatibleTraitBatch(edition, 19, "PBE", "19.1"), false);
  }
});
