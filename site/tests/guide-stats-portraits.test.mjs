import assert from "node:assert/strict";
import test from "node:test";
import { guideStatsPortraitIds } from "../domain/guide-stats-portraits.ts";

const query = filters => "https://www.metatft.com/explorer?" + new URLSearchParams(filters).toString();

test("K/DA Seraphine keeps one portrait across the two eligible star levels and emblem-holder query", () => {
  const url = query([
    ["unit", "DA_Seraphine19_Indie-1_2_3,DA_Seraphine19_Indie-1_3_3"],
    ["sf[0][and][0][unit_item_unique]", "DA_Seraphine19_Indie-1&DA_KDA19_Emblem-1"],
  ]);
  assert.deepEqual(guideStatsPortraitIds({ url }), ["seraphine"]);
  const itemHolder = query([["item_holder_unit", "DA_Seraphine19_Indie-1"]]);
  assert.deepEqual(guideStatsPortraitIds({ url: itemHolder }), ["seraphine"]);
});

test("Taliyah and Yuumi are shared by both sample parts, without the six-Juggernaut-only units", () => {
  const shared = [["unit", "DA_Taliyah19-1"], ["unit", "DA_Yuumi19-1"]];
  const part = query([...shared, ["unit", "DA_Zac19-1"], ["unit", "DA_Braum19-1"]]);
  assert.deepEqual(guideStatsPortraitIds({
    url: part,
    queryParts: [{ url: part, excludeUrl: query([["unit", "DA_Vladimir19-1"]]) }, { url: query(shared) }],
    conditions: { kind: "core", coreRoster: ["yorick"] },
  }), ["taliyah", "yuumi"]);
});

test("EDM Zeri displays Zeri from the current unit filter and uses authored cores only without query units", () => {
  const conditions = { kind: "core", coreRoster: ["zeri", "dr-mundo"] };
  assert.deepEqual(guideStatsPortraitIds({
    url: query([["trait", "DA_EDM19_1"], ["unit", "DA_Zeri19-1"]]), conditions,
  }), ["zeri"]);
  assert.deepEqual(guideStatsPortraitIds({
    url: query([["unit", "!DA_Vladimir19-1"], ["unit", "DA_Zac19-1,DA_Braum19-1"]]), conditions,
  }), conditions.coreRoster);
});
