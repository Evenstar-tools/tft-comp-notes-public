import assert from "node:assert/strict";
import test from "node:test";
import { captureHomeRecommendations, loadSite } from "../scripts/notes/site.mjs";

const board = suffix => "00000000-0000-4000-8000-00000000" + suffix;
const changes = [
  { sectionId: "sample-block-0251", teamId: board("0076"), before: { tier: "A+", override: "include", position: 7 } },
  { sectionId: "sample-block-1020", teamId: board("1158"), before: { tier: "A+" } },
  { sectionId: "sample-block-0122", teamId: board("0044"), before: { tier: "A", override: "include", position: 4 } },
  { sectionId: "sample-block-0214", teamId: board("0104"), before: { tier: "B", override: "include", position: 4 } },
  { sectionId: "sample-block-0281", teamId: board("0097") },
  { sectionId: "sample-block-0229", teamId: board("0017"), before: { tier: "A-", override: "include", position: 7 }, tier: "B" },
  { sectionId: "juggernaut-trickshot-vayne", teamId: "e0b040c0-33fd-4518-ad07-ee92367599af",
    before: { tier: "S-", override: "include", position: 4 }, tier: "A" },
  { sectionId: "sample-block-1110", teamId: board("1252"), before: { tier: "A+", override: "include" }, tier: "A-" },
  { sectionId: "sample-block-0243", teamId: "3356f4a8-25be-44b1-a0bf-702e866cfa63",
    before: { tier: "A", override: "include", position: 6 }, tier: "A-" },
  { sectionId: "sample-block-0219", teamId: board("0064"), before: { tier: "A-", override: "exclude" } },
  { sectionId: "sample-block-0338", teamId: board("0078"), before: { tier: "A", override: "exclude" } },
];
const cardKey = ({ sectionId, teamId }) => sectionId + ":" + teamId;
const otherRoute = { sectionId: "sample-block-0229", teamId: "0dd45d5d-496c-459b-9db2-8e05355bd6c2",
  tier: "A", timing: "保留另一路线文案" };

test("19.1b homepage honors the eleven board decisions with repository defaults and reconciled owner rows", async t => {
  const site = await loadSite();
  if (site.data.currentPatch.seasonId !== "s19-live" || site.data.currentPatch.build !== "6072346") {
    t.skip("这些棋盘的入榜决定适用于 S19 正式服 19.1b");
    return;
  }
  const { applyPublishedOwnerContent } = await import("../server/owner-content.ts");
  const { seasonId, build } = site.data.currentPatch;
  const staleRows = [...changes.flatMap(({ sectionId, teamId, before }) => before ? [{ sectionId, teamId, ...before }] : []), otherRoute];
  const confirmedRows = [...changes.map(({ sectionId, teamId, before, tier }) => tier
    ? { sectionId, teamId, ...before, tier } : { sectionId, teamId, override: "exclude" }), otherRoute];
  const withOwnerRows = async rows => ({
    ...site, live: await applyPublishedOwnerContent(site.live, [{
      scope: JSON.stringify([seasonId]), target: "home", published: JSON.stringify({ recommendations: { build, rows } }),
    }]),
  });
  async function display(input) {
    const { cards } = await captureHomeRecommendations(input, Date.now(), { rec: "manual" });
    return new Map(cards.map(card => [cardKey(card.rating), card]));
  }
  function assertDecisions(cards) {
    for (const decision of changes) {
      const key = cardKey(decision);
      if (decision.tier) assert.equal(cards.get(key)?.tier, decision.tier, key);
      else assert.equal(cards.has(key), false, key);
    }
  }
  await t.test("repository data applies without an owner overlay", async () => {
    assertDecisions(await display(site));
  });
  await t.test("old published rows can still restore a withdrawn card and the former ratings", async () => {
    const cards = await display(await withOwnerRows(staleRows));
    assert.equal(cards.get(cardKey(changes[0]))?.tier, "A+");
    for (const decision of changes.filter(row => row.tier)) {
      assert.equal(cards.get(cardKey(decision))?.tier, decision.before.tier, cardKey(decision));
    }
  });
  await t.test("reconciled published rows apply all decisions and preserve another board in the same guide", async () => {
    const cards = await display(await withOwnerRows(confirmedRows));
    assertDecisions(cards);
    assert.equal(cards.get(cardKey(otherRoute))?.tier, otherRoute.tier);
    assert.equal(cards.get(cardKey(otherRoute))?.timing, otherRoute.timing);
  });
});
