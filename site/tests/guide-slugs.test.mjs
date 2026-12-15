import assert from "node:assert/strict";
import test from "node:test";
import preview from "../data/public-preview.json" with { type: "json" };
import rerollBoards from "../data/s19-reroll-boards.json" with { type: "json" };
import { checkedSourceGuide } from "../components/guide-board-transfer.ts";
import { extractPublicGuideIdFromHref, resolvePublicPage } from "../domain/analytics.ts";
import { sectionTeams } from "../domain/document-flow.ts";
import { guideLink } from "../domain/guide-reading.ts";
import { boardPublicSlug, canonicalGuidePath, guidePublicSlug, resolveBoardTeamId, resolveGuideSectionId } from "../domain/guide-slugs.ts";
import { mergedGuideIds, resolveGuideRequest } from "../domain/legacy-guide-redirects.ts";
import { canonicalGuideHref, itemGuideOrigin } from "../domain/links.ts";
import { isVersionUpdate } from "../domain/version-updates.ts";
import { prepareFamilyPublication } from "../scripts/export-family-catalog.mjs";

const published = prepareFamilyPublication(preview);
const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const jinx = "sample-block-1110";
const jinxLv8 = "00000000-0000-4000-8000-000000001252";
const graves = "sample-block-0251";
const gravesPyke = "00000000-0000-4000-8000-000000000093";

test("every public guide has a unique, reversible public slug", () => {
  const sections = preview.sections.filter(section => !isVersionUpdate(section));
  const slugs = new Set();
  for (const { id } of sections) {
    const slug = guidePublicSlug(id);
    assert.match(slug, kebab, id);
    assert.ok(!slug.includes("sample-block"), id);
    assert.ok(!slugs.has(slug), slug);
    slugs.add(slug);
    assert.equal(resolveGuideSectionId(slug), id);
    assert.equal(resolveGuideSectionId(id), id);
  }
});

test("each snapshot board and every added public board have a reversible slug unique within their guide", () => {
  const live = new Map(published.sections.map(section => [section.id, section]));
  const staged = new Map(rerollBoards.map(guide => [guide.sectionId, guide.stages]));
  for (const section of preview.sections.filter(section => !isVersionUpdate(section))) {
    const { id } = section;
    const effective = live.get(id);
    assert.ok(effective, id);
    const ids = new Set([
      ...sectionTeams(section).map(team => team.id),
      ...sectionTeams(effective).map(team => team.id),
      ...(staged.get(id) ?? []).filter(stage => stage.pieces?.length).map(stage => stage.teamId),
    ]);
    const slugs = new Set();
    for (const teamId of ids) {
      const slug = boardPublicSlug(id, teamId);
      assert.notEqual(slug, teamId, id + ":" + teamId);
      assert.match(slug, kebab, teamId);
      assert.ok(!slug.includes("sample-block"), slug);
      assert.ok(!slugs.has(slug), id + ":" + slug);
      slugs.add(slug);
      assert.equal(resolveBoardTeamId(id, slug), teamId);
      assert.equal(resolveBoardTeamId(id, teamId), teamId);
    }
  }
});

test("known short links are generated directly and unmapped IDs retain existing behavior", () => {
  assert.equal(guideLink(jinx), "/guides/jazz-jinx");
  assert.equal(guideLink(jinx, jinxLv8, "/?sort=category"), "/guides/jazz-jinx?team=lv8&from=%2F%3Fsort%3Dcategory");
  assert.equal(guideLink("sample-block-0229", "0dd45d5d-496c-459b-9db2-8e05355bd6c2"), "/guides/prodigy-baron?team=95-lv9");
  assert.equal(guideLink("guide", "board"), "/guides/guide?team=board");
  assert.equal(guidePublicSlug("constructor"), "constructor");
  assert.equal(boardPublicSlug(jinx, "constructor"), "constructor");
  assert.equal(resolveBoardTeamId(jinx, undefined), undefined);
});

test("legacy paths, UUID board queries and merged routes resolve directly to the renderable short link", () => {
  const params = { stage: "mid", flex: "test-flex", poster: "1", posterFormat: "full",
    posterStages: "early,late", from: "/?sort=category#guide-card-jinx", stats: "period" };
  const cases = [
    [jinx, undefined, jinx, undefined, "/guides/jazz-jinx", null],
    [jinx, jinxLv8, jinx, jinxLv8, "/guides/jazz-jinx", "lv8"],
    [jinx, "lv8", jinx, jinxLv8, "/guides/jazz-jinx", "lv8"],
    ["jazz-jinx", jinxLv8, jinx, jinxLv8, "/guides/jazz-jinx", "lv8"],
    ["sample-block-0452", gravesPyke, graves, gravesPyke, "/guides/ocean-graves", "lv9-pyke"],
    ["0452", "lv9-pyke", graves, gravesPyke, "/guides/ocean-graves", "lv9-pyke"],
    ["0452", undefined, "juggernaut-graves", "00000000-0000-4000-8000-000000001261", "/guides/juggernaut-graves", "4-jugg-graves"],
    ["sample-block-1120", "lv9-twisted-fate", "juggernaut-graves", "00000000-0000-4000-8000-000000001262", "/guides/juggernaut-graves", "lv9-twisted-fate"],
    ["ocean-graves", "4-jugg-graves", "juggernaut-graves", "00000000-0000-4000-8000-000000001261", "/guides/juggernaut-graves", "4-jugg-graves"],
    [graves, "00000000-0000-4000-8000-000000001262", "juggernaut-graves", "00000000-0000-4000-8000-000000001262", "/guides/juggernaut-graves", "lv9-twisted-fate"],
    ["ocean-graves", "lv8-pentakill-rock", "juggernaut-graves", "00000000-0000-4000-8000-000000000119", "/guides/juggernaut-graves", "lv8-pentakill-rock"],
    ["pentakill-kayle", "lv9-mordekaiser", "pentakill-mordekaiser", "09c6f57b-7de3-4a88-a5ad-487a47204fc9", "/guides/pentakill-mordekaiser", "lv9"],
    ["sample-block-0219", "09c6f57b-7de3-4a88-a5ad-487a47204fc9", "pentakill-mordekaiser", "09c6f57b-7de3-4a88-a5ad-487a47204fc9", "/guides/pentakill-mordekaiser", "lv9"],
    ["choreo-ahri", "lv8-yuumi", "yuumi-ahri", "49735d82-74c9-4609-8d0b-828844efeba7", "/guides/yuumi-ahri", "lv8-yuumi"],
    ["choreo-ahri", "lv8-alune", "choreo-ahri-alune", "f4ce186b-90a8-44ac-996a-ea5a7e5af056", "/guides/choreo-ahri-alune", "lv8-alune"],
    ["sample-block-0854", "6f41d2e8-3c8b-4a91-8e7a-2b5c4d190854", "choreo-ahri-alune", "6f41d2e8-3c8b-4a91-8e7a-2b5c4d190854", "/guides/choreo-ahri-alune", "lv9-alune"],
    ["showoff-draven", "lv7-viego", "choreographer-draven-viego", "00000000-0000-4000-8000-000000001177", "/guides/choreographer-draven-viego", "lv7"],
    ["sample-block-0407", "00000000-0000-4000-8000-000000001177", "choreographer-draven-viego", "00000000-0000-4000-8000-000000001177", "/guides/choreographer-draven-viego", "lv7"],
    ["medley-sona", "lv8", "medley-sona", "5837173d-ab45-4aa7-a0d0-12958d68ff52", "/guides/medley-sona", "lv9"],
    ["medley-sona", "384e0481-971e-4c90-a71c-7dd2781df2b2", "medley-sona", "5837173d-ab45-4aa7-a0d0-12958d68ff52", "/guides/medley-sona", "lv9"],
    ["spellweaver-karthus", "lv6", "sample-block-0988", "b5dcd80c-31c4-4267-8e18-5d35ed74c4f4", "/guides/spellweaver-karthus", "lv6-ap-reroll"],
    ["sample-block-0988", "fe42c7e4-1f6b-46cf-9532-80aadbe065e3", "sample-block-0988", "b5dcd80c-31c4-4267-8e18-5d35ed74c4f4", "/guides/spellweaver-karthus", "lv6-ap-reroll"],
    ["spellweaver-karthus", "lv9-mel", "sample-block-0988", "6660c6fc-9086-4274-b2cb-4b908f1dab4d", "/guides/spellweaver-karthus", "lv9-ap-mordekaiser"],
    ["spellweaver-karthus", "00000000-0000-4000-8000-000000001121", "sample-block-0988", "6660c6fc-9086-4274-b2cb-4b908f1dab4d", "/guides/spellweaver-karthus", "lv9-ap-mordekaiser"],
  ];
  for (const [id, rawTeam, sectionId, teamId, pathname, boardSlug] of cases) {
    const { redirectTo } = resolveGuideRequest(id, rawTeam, published.sections, params);
    assert.equal(redirectTo, canonicalGuidePath(sectionId, teamId, params));
    const target = new URL(redirectTo, "https://tft.local");
    assert.equal(target.pathname, pathname);
    assert.equal(target.searchParams.get("team"), boardSlug);
    target.searchParams.delete("team");
    assert.deepEqual(Object.fromEntries(target.searchParams), params);
    const canonical = resolveGuideRequest(pathname.split("/").at(-1), boardSlug ?? undefined, published.sections, params);
    assert.equal(canonical.redirectTo, undefined);
    assert.equal(canonical.section.id, sectionId);
    assert.equal(canonical.teamId, teamId);
  }
  for (const id of mergedGuideIds) {
    const { redirectTo } = resolveGuideRequest(id, undefined, published.sections);
    assert.ok(redirectTo && !redirectTo.includes("sample-block") && !redirectTo.includes("00000000"), id);
  }
});

test("analytics, item back links and saved guide sources recognize both URL formats", () => {
  const legacy = `/guides/${jinx}?team=${jinxLv8}&stage=mid&flex=example`;
  const canonical = "/guides/jazz-jinx?team=lv8&stage=mid&flex=example";
  const source = { sectionId: jinx, teamId: jinxLv8 };
  for (const href of [legacy, canonical]) {
    assert.equal(extractPublicGuideIdFromHref(href), jinx);
    assert.deepEqual(resolvePublicPage(href.split("?")[0]), {
      category: "guide", key: "guide:" + jinx, canonicalPath: "/guides/jazz-jinx",
    });
    assert.deepEqual(itemGuideOrigin(href), { href: canonical, ...source });
    assert.deepEqual(checkedSourceGuide({ href, ...source, title: "爵士金克丝" }), { href: canonical, ...source, title: "爵士金克丝" });
  }
  assert.equal(canonicalGuideHref(legacy + "#guide-conditions"), canonical + "#guide-conditions");
});
