import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { isValidElement } from "react";
import ts from "typescript";
import { newOwnerSession, ownerCookieName } from "../server/owner-session.ts";
import { getDatabaseClient } from "../server/runtime-db.ts";
import { KDA_SERAPHINE_LV7_BOARD_ID } from "../domain/guide-identities.ts";

const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const pbePatch = {
  seasonId: "s19-pbe", build: "6059170", label: "PBE 19.2",
  metaTftPatch: { patch: "19.2", bPatch: "" }, effectiveAt: "2026-12-01T19:46:31Z",
};
const boardId = "00000000-0000-4000-8000-000000000050";
const stageId = "00000000-0000-4000-8000-000000000052";
const sectionId = "sample-block-0254";
const board = (id, name) => ({
  id, name, category: "待分类", notes: "原棋盘备注", revision: 1, updatedAt: "2026-11-28T00:00:00Z",
  pieces: [{ unitId: "ezreal", instanceId: id, stars: 2, items: [], position: 21 }],
});
const original = {
  id: "owner-content-test-publication", title: "阵容笔记", revision: 1, warnings: [], media: [], publishedAt: "2026-11-28T00:00:00Z",
  season: { ...read("season"), id: `${pbePatch.seasonId}-${pbePatch.metaTftPatch.patch}.0.${pbePatch.build}` },
  sections: [{
    id: sectionId, title: "四安可伊泽瑞尔", category: "慢搜阵容", kind: "guide", primaryTeamId: boardId,
    summaryBlockId: "opening",
    blocks: [{ id: "opening", type: "text", text: "原攻略摘要" }, { id: "notes", type: "text", text: "独立攻略正文" }],
    teams: [board(boardId, "八级成型"), board(stageId, "六级追三")],
  }],
};
const module = source => "data:text/javascript," + encodeURIComponent(source);
const request = (url, input, origin = "http://127.0.0.1") => new Request("http://127.0.0.1/api/owner/content" + url, input === undefined ? {} : {
  method: "PUT", headers: { "content-type": "application/json", origin }, body: JSON.stringify(input),
});

test("owner content isolates drafts, verifies authorization and publishes with compare-and-swap", async t => {
  process.env.DATABASE_URL = "file::memory:";
  process.env.OWNER_ACCESS_CODE = "owner-content-test";
  globalThis.ownerContentTestPublication = original;
  const patch = structuredClone(pbePatch);
  globalThis.ownerContentTestPatch = patch;
  const baseRecommendations = [{ sectionId, teamId: boardId, tier: "A" }, { sectionId, teamId: stageId, group: "featured" }];
  globalThis.ownerContentTestRecommendations = { ...pbePatch, reviewedAt: pbePatch.effectiveAt,
    entries: baseRecommendations.map(row => ({ ...row, status: "conditional", note: "原推荐条件" })) };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "next/cache") return next(module(
        "export const revalidatePath = (path, type) => globalThis.ownerInvalidations?.push([path, type]);"
      ), context);
      if (specifier === "next/headers") return next(module(
        `export const cookies = () => new Map(globalThis.ownerContentTestCookie ? [[ "${ownerCookieName}", { value: globalThis.ownerContentTestCookie } ]] : []);`
      ), context);
      if (specifier === "@/server/publication") return next(module(
        "export const ownerContentBasePublication = () => globalThis.ownerContentTestPublication; export const publishedSnapshot = ownerContentBasePublication;"
      ), context);
      if (specifier === "@/data/patch-recommendations.json") return next(module(
        "export default globalThis.ownerContentTestRecommendations;"
      ), context);
      if (specifier === "@/data/current-patch.json") return next(module(
        "export default globalThis.ownerContentTestPatch;"
      ), context);
      if (specifier === "@/data/season.json") return next(module(
        "export default globalThis.ownerContentTestPublication.season;"
      ), context);
      const target = specifier.startsWith("@/") ? new URL("../" + specifier.slice(2), import.meta.url).href : specifier;
      try { return next(target, context); } catch (error) {
        if (error.code !== "ERR_MODULE_NOT_FOUND" || !target.startsWith(".") && !target.startsWith("file:")) throw error;
        return next(target + ".ts", context);
      }
    },
    load(url, context, next) {
      return next(url, url.endsWith(".json") ? { ...context, importAttributes: { type: "json" } } : context);
    },
  });
  try {
    const { GET, PUT } = await import("../app/api/owner/content/route.ts");
    const history = await import("../app/api/owner/content/history/route.ts");
    const { applyPublishedOwnerContent, exportPublishedOwnerEdits, listWebEdits } = await import("../server/owner-content.ts");
    const { currentPatchRecommendations, homepageCardCopies } = await import("../server/patch-recommendations.ts");
    const { recommendationCardCopy } = await import("../domain/patch-recommendations.ts");
    const { canonicalGuidePath } = await import("../domain/guide-slugs.ts");
    const route = `?section=${sectionId}&team=${boardId}`;
    assert.equal((await GET(request(route))).status, 401);
    globalThis.ownerContentTestCookie = newOwnerSession();
    const first = await GET(request(route));
    assert.equal(first.headers.get("cache-control"), "no-store");
    const initial = await first.json();
    assert.equal(initial.revision, 0);
    assert.equal(initial.published.opening, "原攻略摘要");
    const target = { sectionId, teamId: boardId };
    const fields = { ...initial.published, title: "四安可伊泽瑞尔新标题", boardTitle: "新成型盘",
      opening: "", notes: "站主备注", blocks: ["stats", "body", "conditions", "equipment"] };
    const mutation = { target, revision: 0, baseVersion: initial.baseVersion, fields, publish: false };
    assert.equal((await PUT(request("", mutation, "https://example.invalid"))).status, 403);
    assert.equal((await PUT(request("", { ...mutation, fields: { ...fields, blocks: ["body", "body", "body", "body"] } }))).status, 400);
    const updatedBase = { ...original, sections: [{ ...original.sections[0], title: "仓库更新的标题" }] };
    globalThis.ownerContentTestPublication = updatedBase;
    assert.equal((await PUT(request("", { ...mutation, publish: true, fields: { ...initial.published, opening: "站主新进场" } }))).status, 409);
    assert.equal((await (await GET(request(route))).json()).published.title, "仓库更新的标题");
    globalThis.ownerContentTestPublication = original;
    assert.equal((await PUT(request("", { ...mutation, baseVersion: undefined }))).status, 409);
    const saved = await (await PUT(request("", mutation))).json();
    assert.deepEqual(saved.draft, fields);
    assert.equal(saved.revision, 1);
    const [pending] = await listWebEdits(original, "drafts");
    assert.equal(pending.href, canonicalGuidePath(sectionId, boardId, { ownerEdit: "1" }));
    assert.equal(pending.board, "八级成型");
    assert.ok(pending.fields.includes("当前棋盘运营"));
    assert.deepEqual(await listWebEdits(original, "published"), []);
    const [missingBoard] = await listWebEdits({ ...original, sections: [] }, "drafts");
    assert.equal(missingBoard.href, undefined);
    assert.equal(missingBoard.unavailable, "当前版本没有可续改的原棋盘");
    assert.equal((await applyPublishedOwnerContent(original)).sections[0].title, initial.published.title);
    assert.equal((await PUT(request("", mutation))).status, 409);
    const finish = { ...mutation, revision: 1, publish: true };
    const competing = await Promise.all([PUT(request("", finish)), PUT(request("", finish))]);
    assert.deepEqual(competing.map(response => response.status).sort(), [200, 409]);
    globalThis.ownerContentTestCookie = newOwnerSession();
    const reopened = await (await GET(request(route))).json();
    assert.equal(reopened.revision, 2);
    assert.deepEqual(reopened.published, fields);
    assert.equal(reopened.draft, undefined);
    assert.deepEqual(await listWebEdits(original, "drafts"), []);
    const stageOnly = { ...original, sections: [{ ...original.sections[0], teams: [original.sections[0].teams[1]] }] };
    const retained = await listWebEdits(stageOnly, "published");
    assert.deepEqual(retained.map(entry => entry.fields), [["攻略标题", "整套进场说明"]]);
    const changed = await applyPublishedOwnerContent(original);
    assert.deepEqual(changed.sections[0].blocks.map(entry => entry.text), ["", "独立攻略正文"]);
    assert.equal(changed.sections[0].title, fields.title);
    assert.equal(changed.sections[0].ownerOpening, "");
    assert.equal(changed.sections[0].teams[0].webTitle, fields.boardTitle);
    assert.deepEqual(changed.sections[0].teams[0].ownerBlocks, fields.blocks);
    assert.deepEqual(changed.sections[0].teams[0].pieces, original.sections[0].teams[0].pieces);
    assert.deepEqual(changed.sections[0].teams[1], original.sections[0].teams[1]);

    const stageRoute = `?section=${sectionId}&team=${stageId}`;
    const stage = await (await GET(request(stageRoute))).json();
    assert.equal((await PUT(request("", { target: { sectionId, teamId: stageId }, revision: stage.revision,
      baseVersion: stage.baseVersion, publish: false, fields: { ...stage.published, notes: "赛季切换前的私有草稿" },
    }))).status, 200);
    // Older databases stored full edition IDs, not the channel scope.
    await (await getDatabaseClient()).execute({
      sql: "UPDATE owner_content SET scope=? WHERE target=?",
      args: [original.season.id, sectionId],
    });
    const nextPbe = { ...original, season: { ...original.season, id: "s19-pbe-19.1d" } };
    const ranked = { ...original, season: { ...original.season, id: "s19-live-19.1" } };
    for (const edition of [nextPbe, ranked]) {
      globalThis.ownerContentTestPublication = edition;
      assert.equal((await (await GET(request(stageRoute))).json()).draft.notes, "赛季切换前的私有草稿");
      const view = await applyPublishedOwnerContent(edition);
      assert.equal(view.sections[0].title, fields.title);
      assert.equal(view.sections[0].teams[1].notes, "原棋盘备注");
      assert.equal((await listWebEdits(edition, "drafts"))[0].href, canonicalGuidePath(sectionId, stageId, { ownerEdit: "1" }));
      assert.equal((await exportPublishedOwnerEdits(edition)).guides[0].fields.title, fields.title);
      assert.equal((await exportPublishedOwnerEdits(edition)).guides[0].fields.boards[stageId], undefined);
    }
    const rankedStage = await (await GET(request(stageRoute))).json();
    const promoted = { target: { sectionId, teamId: stageId }, revision: rankedStage.revision,
      baseVersion: rankedStage.baseVersion, publish: true, fields: rankedStage.draft };
    const promotions = await Promise.all([PUT(request("", promoted)), PUT(request("", promoted))]);
    assert.deepEqual(promotions.map(response => response.status).sort(), [200, 409]);
    assert.equal((await applyPublishedOwnerContent(ranked)).sections[0].teams[1].notes, "赛季切换前的私有草稿");
    assert.equal((await applyPublishedOwnerContent(original)).sections[0].teams[1].notes, "原棋盘备注");
    assert.deepEqual((await exportPublishedOwnerEdits({ ...ranked, season: { ...ranked.season, id: "s20-live-20.1" } })).guides, []);
    globalThis.ownerContentTestPublication = original;

    const home = await (await GET(request("?home=1"))).json();
    const { tierConditionForBoard } = await import("../domain/owner-content.ts");
    assert.deepEqual(tierConditionForBoard(KDA_SERAPHINE_LV7_BOARD_ID), { label: "K/DA 转", itemId: "emblem-k-da" });
    assert.deepEqual(tierConditionForBoard(boardId), { label: "" });
    assert.deepEqual(tierConditionForBoard(boardId, { [boardId]: "旧条件" }), { label: "旧条件" });
    assert.deepEqual(tierConditionForBoard(KDA_SERAPHINE_LV7_BOARD_ID, { [KDA_SERAPHINE_LV7_BOARD_ID]: "" }), { label: "" });
    assert.deepEqual(home.published.recommendations, baseRecommendations);
    assert.equal(home.previousRecommendations?.published, undefined);
    assert.equal(home.previousRecommendations?.draft, undefined);
    const homeFields = {
      ...home.published, introTitle: "开服说明", intro: "开服欢迎", blocks: ["recommendations", "intro"],
      cardNotes: { [boardId]: "八级先搜两个两星。" },
      tierConditions: { [boardId]: { label: "转职开局", itemId: "emblem-k-da" } },
      tierPlacements: { [boardId]: { tier: "t1", position: 2 } },
      recommendations: [{ sectionId, teamId: boardId, override: "pin", group: "featured", tier: "OP", position: 9,
        timing: "", upgrade: "八级找前排两星。" }],
    };
    assert.equal((await PUT(request("", {
      target: { home: true }, revision: home.revision - 24 * 60 * 60 * 1000, baseVersion: home.baseVersion, fields: homeFields, publish: true,
    }))).status, 409);
    for (const tierPlacements of [{ [boardId]: { tier: "t3" } }, { [boardId]: { tier: "t1", position: 0 } },
      { [boardId]: { tier: "t1", extra: true } }, { "not-a-board": { tier: "t1" } }]) {
      assert.equal((await PUT(request("", { target: { home: true }, revision: home.revision, baseVersion: home.baseVersion,
        fields: { ...homeFields, tierPlacements }, publish: true }))).status, 400);
    }
    for (const invalid of [{ group: "invalid" }, { group: "heroAugment", position: 2 }, { tier: "D" }, { tier: null }, { position: 10 }, { group: "fast8", position: 501 }]) {
      const fields = { ...homeFields, recommendations: [{ ...homeFields.recommendations[0], ...invalid }] };
      assert.equal((await PUT(request("", { target: { home: true }, revision: home.revision, baseVersion: home.baseVersion, fields, publish: true }))).status, 400);
    }
    const recommendations = globalThis.ownerContentTestRecommendations;
    const originalEntries = recommendations.entries;
    recommendations.entries = [{ ...originalEntries[0], tier: "B" }];
    assert.equal((await PUT(request("", { target: { home: true }, revision: home.revision, baseVersion: home.baseVersion, fields: homeFields, publish: true }))).status, 409);
    recommendations.entries = originalEntries;
    const homePublish = await PUT(request("", { target: { home: true }, revision: home.revision, baseVersion: home.baseVersion, fields: homeFields, publish: true }));
    assert.equal(homePublish.status, 200);
    assert.deepEqual((await applyPublishedOwnerContent(original)).ownerHome, homeFields);
    const [publishedHome] = await listWebEdits(original, "published");
    assert.ok(publishedHome.details.some(detail => detail.includes("独立推荐 · OP · 组内第 9 位")));
    assert.ok(publishedHome.details.some(detail => detail.includes(homeFields.cardNotes[boardId])));
    assert.ok(publishedHome.details.some(detail => detail.includes(homeFields.tierConditions[boardId].label)));
    assert.ok(publishedHome.details.some(detail => detail.endsWith(" · T1 第 2 位")));
    assert.deepEqual((await exportPublishedOwnerEdits(original)).home.tierPlacements, homeFields.tierPlacements);
    assert.deepEqual((await exportPublishedOwnerEdits(original)).home.cardNotes, homeFields.cardNotes);
    const savedHome = await homePublish.json();
    const homeDraft = await PUT(request("", { target: { home: true }, revision: savedHome.revision, baseVersion: savedHome.baseVersion, publish: false,
      fields: { ...homeFields, intro: "新版草稿", cardNotes: { [boardId]: "" },
        tierConditions: { [boardId]: "" },
        recommendations: [{ sectionId, teamId: boardId, override: "exclude" }] } }));
    assert.equal(homeDraft.status, 200);
    const { revision: oldBuildRevision, baseVersion: oldBuildBase } = await homeDraft.json();

    const initialBuild = patch.build;
    const initialEdition = patch.seasonId;
    const excluded = { sectionId, teamId: boardId, override: "exclude" };
    await t.test("ranked launch inherits only public homepage edits and saves ranked changes separately", async () => {
      const rankedScope = JSON.stringify(["s19-live"]);
      const rankedHome = { ...original, season: { ...original.season, id: "s19-live-19.1" } };
      const previous = { ...recommendations };
      try {
        patch.seasonId = "s19-live";
        patch.launchTransition = true;
        globalThis.ownerContentTestPublication = rankedHome;
        Object.assign(recommendations, patch, { entries: [
          { sectionId, teamId: boardId, group: "reroll", override: "include", launchEntry: true,
            status: "recommended", timing: "公开旧时机", note: "公开短评" },
          { sectionId, teamId: stageId, group: "featured", override: "include", launchEntry: true,
            status: "recommended", note: "公开过渡" },
        ] });
        const inheritedResponse = await GET(request("?home=1"));
        assert.equal(inheritedResponse.status, 200);
        const inherited = await inheritedResponse.json();
        assert.deepEqual(inherited.published.recommendations, homeFields.recommendations);
        assert.deepEqual(inherited.published.cardNotes, homeFields.cardNotes);
        assert.equal(inherited.published.intro, "");
        assert.equal(inherited.draft, undefined);
        const inheritedVisitor = await applyPublishedOwnerContent(rankedHome);
        const [first, second] = currentPatchRecommendations(inheritedVisitor).entries;
        assert.deepEqual([first.tier, first.group, first.position, first.timing, first.upgrade],
          ["OP", "featured", 9, "", "八级找前排两星。"]);
        assert.deepEqual([second.override, second.group, second.note], ["include", "featured", "公开过渡"]);

        const edit = { target: { home: true }, revision: inherited.revision, baseVersion: inherited.baseVersion,
          fields: { ...inherited.published, cardNotes: {}, recommendations: [excluded] } };
        globalThis.ownerInvalidations = [];
        t.after(() => { delete globalThis.ownerInvalidations; });
        const draftResponse = await PUT(request("", { ...edit, publish: false }));
        assert.deepEqual(globalThis.ownerInvalidations, []);
        assert.equal(draftResponse.status, 200);
        const draftState = await draftResponse.json();
        assert.deepEqual(draftState.draft.recommendations, [excluded]);
        assert.deepEqual((await exportPublishedOwnerEdits(rankedHome)).home.recommendations, homeFields.recommendations);
        const publish = await PUT(request("", { ...edit, revision: draftState.revision, publish: true }));
        assert.equal(publish.status, 200);
        assert.deepEqual(globalThis.ownerInvalidations, [
          ["/api/item-guide-uses", "layout"], ["/api/search/common", "layout"], ["/read", "layout"],
        ]);
        const visitor = await applyPublishedOwnerContent(rankedHome);
        assert.deepEqual(visitor.ownerHome.cardNotes, {});
        assert.equal(currentPatchRecommendations(visitor).entries[0].override, "exclude");
        assert.deepEqual((await exportPublishedOwnerEdits(original)).home, undefined);
      } finally {
        await (await getDatabaseClient()).execute({ sql: "DELETE FROM owner_content WHERE scope=? AND target=?", args: [rankedScope, "home"] });
        await (await getDatabaseClient()).execute({ sql: "DELETE FROM owner_recommendation_history WHERE scope=?", args: [rankedScope] });
        patch.seasonId = initialEdition;
        delete patch.launchTransition;
        Object.assign(recommendations, previous);
        globalThis.ownerContentTestPublication = original;
      }
      assert.deepEqual((await exportPublishedOwnerEdits(original)).home, homeFields);
      assert.deepEqual((await (await GET(request("?home=1"))).json()).draft.recommendations, [excluded]);
    });
    try {
      // Simulate upgrading a database that only has the older, build-tagged owner_content rows.
      await (await getDatabaseClient()).execute("DELETE FROM owner_recommendation_history");
      patch.build = String(Number(initialBuild) + 1);
      const newBuild = await (await GET(request("?home=1"))).json();
      const previousRecommendations = { build: initialBuild, published: homeFields.recommendations,
        draft: [excluded] };
      assert.deepEqual(newBuild.previousRecommendations, previousRecommendations);
      assert.equal(newBuild.published.introTitle, homeFields.introTitle);
      assert.equal(newBuild.published.intro, homeFields.intro);
      assert.deepEqual(newBuild.published.blocks, homeFields.blocks);
      assert.deepEqual(newBuild.published.cardNotes, homeFields.cardNotes);
      assert.deepEqual(newBuild.published.recommendations, homeFields.recommendations);
      assert.equal(newBuild.draft.intro, "新版草稿");
      assert.deepEqual(newBuild.draft.cardNotes, { [boardId]: "" });
      assert.deepEqual(newBuild.draft.tierConditions, { [boardId]: "" });
      assert.deepEqual(newBuild.draft.recommendations, [excluded]);
      const [homePending] = await listWebEdits(original, "drafts");
      assert.deepEqual(homePending, { title: "首页 · 本版推荐", href: "/?ownerEdit=1",
        fields: ["首页介绍", "攻略卡片短评", "梯队条件", "本版推荐"] });
      assert.equal((await PUT(request("", {
        target: { home: true }, revision: oldBuildRevision, baseVersion: oldBuildBase, fields: homeFields, publish: true,
      }))).status, 409);
      assert.deepEqual((await applyPublishedOwnerContent(original)).ownerHome, homeFields);
      assert.deepEqual((await exportPublishedOwnerEdits(original)).home, homeFields);
      const accepted = await PUT(request("", { target: { home: true }, revision: newBuild.revision, baseVersion: newBuild.baseVersion, fields: newBuild.draft, publish: true }));
      assert.equal(accepted.status, 200);
      assert.equal((await applyPublishedOwnerContent(original)).ownerHome.intro, "新版草稿");
      assert.deepEqual((await exportPublishedOwnerEdits(original)).home.cardNotes, { [boardId]: "" });
      assert.deepEqual((await exportPublishedOwnerEdits(original)).home.tierConditions, { [boardId]: "" });
      assert.deepEqual((await exportPublishedOwnerEdits(original)).home.recommendations, [excluded]);
      const currentHome = await (await GET(request("?home=1"))).json();
      assert.deepEqual(currentHome.previousRecommendations, previousRecommendations);
      assert.deepEqual(currentHome.published.recommendations, [excluded]);
      const { reuseHomeRecommendation } = await import("../domain/owner-content.ts");
      const otherBoard = { sectionId, teamId: stageId, override: "include", position: 2 };
      const chosen = reuseHomeRecommendation([otherBoard], currentHome.previousRecommendations.draft[0]);
      const revised = reuseHomeRecommendation(chosen, currentHome.previousRecommendations.published[0]);
      assert.deepEqual(revised, [otherBoard, ...homeFields.recommendations]);
      assert.equal(reuseHomeRecommendation(revised, currentHome.previousRecommendations.published[0]), revised);
      const reuse = await PUT(request("", { target: { home: true }, revision: currentHome.revision, baseVersion: currentHome.baseVersion, publish: false,
        fields: { ...currentHome.published, recommendations: revised } }));
      const reused = await reuse.json();
      assert.equal(reuse.status, 200);
      assert.deepEqual(reused.draft.recommendations, revised);
      assert.deepEqual(reused.published.recommendations, [excluded]);
      assert.deepEqual((await applyPublishedOwnerContent(original)).ownerHome.recommendations, [excluded]);
      const stale = await PUT(request("", { target: { home: true }, revision: currentHome.revision, baseVersion: currentHome.baseVersion, publish: true,
        fields: { ...currentHome.published, recommendations: chosen } }));
      assert.equal(stale.status, 409);
      patch.build = String(Number(initialBuild) + 2);
      const later = await (await GET(request("?home=1"))).json();
      assert.deepEqual(later.previousRecommendations, { build: String(Number(initialBuild) + 1), published: [excluded], draft: revised });
      assert.deepEqual(later.published.recommendations, [excluded]);
      assert.deepEqual(later.draft.recommendations, revised);

      // An explicit reset and subsequent unrelated save must survive later data and code rollbacks.
      const empty = await PUT(request("", { target: { home: true }, revision: later.revision, baseVersion: later.baseVersion,
        fields: { ...later.published, recommendations: [] }, publish: true }));
      assert.equal(empty.status, 200);
      const cleared = await empty.json();
      const intro = await PUT(request("", { target: { home: true }, revision: cleared.revision, baseVersion: cleared.baseVersion,
        fields: { ...cleared.published, intro: "只修改介绍" }, publish: true }));
      assert.equal(intro.status, 200);
      patch.build = initialBuild;
      assert.deepEqual((await exportPublishedOwnerEdits(original)).home.recommendations, []);

      patch.seasonId = "s19-live";
      const rankedHome = { ...original, season: { ...original.season, id: patch.seasonId } };
      globalThis.ownerContentTestPublication = rankedHome;
      assert.equal((await exportPublishedOwnerEdits(rankedHome)).home, undefined);
      const rankedState = await (await GET(request("?home=1"))).json();
      assert.deepEqual(rankedState.published.recommendations, []);
      assert.equal(rankedState.draft, undefined);
      globalThis.ownerContentTestPublication = original;
      patch.seasonId = initialEdition;
      // Known intervening builds without saved adjustments must have an empty history view.
      const { default: periods } = await import("../data/stats-history.json", { with: { type: "json" } });
      const initialPeriod = periods.find(period => period.channel === "pbe" && period.build === initialBuild);
      assert.ok(initialPeriod);
      const intervening = { ...initialPeriod, build: String(Number(initialBuild) + 3) };
      periods.unshift(intervening);
      let skipped;
      try {
        patch.build = String(Number(initialBuild) + 4);
        skipped = await (await GET(request("?home=1"))).json();
        assert.deepEqual(skipped.previousRecommendations, { build: intervening.build });
        assert.deepEqual(skipped.published.recommendations, []);
      } finally {
        periods.shift();
      }

      const usable = { sectionId, teamId: boardId, tier: "S" };
      const withStage = await PUT(request("", { target: { home: true }, revision: skipped.revision, baseVersion: skipped.baseVersion,
        fields: { ...skipped.published, recommendations: [usable, otherBoard] }, publish: true }));
      assert.equal(withStage.status, 200);
      const withoutStage = { ...original, sections: [{ ...original.sections[0], teams: [original.sections[0].teams[0]] }] };
      globalThis.ownerContentTestPublication = withoutStage;
      const retired = await (await GET(request("?home=1"))).json();
      assert.deepEqual((await exportPublishedOwnerEdits(withoutStage)).home.recommendations, [usable]);
      const editUsable = { ...usable, timing: "保留现在的原盘" };
      const saveUsable = await PUT(request("", { target: { home: true }, revision: retired.revision, baseVersion: retired.baseVersion,
        fields: { ...retired.published, recommendations: [editUsable, otherBoard] }, publish: true }));
      assert.equal(saveUsable.status, 200);
      assert.deepEqual((await exportPublishedOwnerEdits(withoutStage)).home.recommendations, [editUsable]);
      assert.deepEqual((await exportPublishedOwnerEdits(original)).home.recommendations, [editUsable, otherBoard]);
    } finally {
      patch.build = initialBuild;
      patch.seasonId = initialEdition;
      globalThis.ownerContentTestPublication = original;
    }
    await t.test("a patch rollover retains verified public selections and independent card copy", async () => {
      const continuity = read("published-home-selection-continuity");
      const [shown, excluded] = continuity.selections;
      const hidden = { sectionId, teamId: stageId };
      const fixture = { ...original, sections: [...original.sections,
        ...[shown, excluded].map(({ sectionId: id, teamId }) => ({
          ...original.sections[0], id, primaryTeamId: teamId, teams: [board(teamId, id)],
        })),
      ] };
      const config = globalThis.ownerContentTestRecommendations;
      const saved = { ...config };
      try {
        Object.assign(config, { build: continuity.build, reviewedRollingPatch: "19.1c",
          entries: [
            { ...shown, status: "recommended", timing: "旧版进场文案", upgrade: "已发布升等", override: "pin", note: "旧统计建议" },
            { ...hidden, status: "avoid", timing: "不自动入榜的原文案", note: "另一期判断" },
          ],
          manualCardCopy: [{ ...shown, timing: "旧人工时机" }],
        });
        const rows = [
          { ...shown, tier: "S", group: "fast8", position: 4, timing: "" },
          { ...excluded, tier: "S", override: "exclude" },
          { ...hidden, tier: "B", timing: "只保存评级和文案" },
        ];
        const live = await applyPublishedOwnerContent(fixture, [{
          target: "home", scope: JSON.stringify([continuity.seasonId]),
          published: JSON.stringify({ recommendations: { build: continuity.build, rows } }),
        }]);
        assert.deepEqual(live.ownerHome.recommendations, rows);
        assert.deepEqual(live.retainedHomeSelections, [shown]);
        const recommendations = currentPatchRecommendations(live);
        const current = recommendations.entries.find(row => row.teamId === shown.teamId);
        assert.deepEqual(recommendationCardCopy(current, homepageCardCopies(live).authored[0], homepageCardCopies(live).selected[0]),
          { timing: "", upgrade: "已发布升等" });
        assert.equal(recommendations.reviewedRollingPatch, undefined);
        assert.equal(current.status, "recommended");
        assert.equal(current.note, "");
        assert.equal(current.override, undefined);
        assert.equal(live.ownerHome.recommendations[0].position, 4);
        assert.equal(recommendations.entries.find(row => row.teamId === hidden.teamId).override, undefined);
        assert.equal(recommendations.entries.find(row => row.teamId === excluded.teamId).override, "exclude");
        assert.equal(currentPatchRecommendations(fixture), undefined);
        assert.equal(homepageCardCopies({ ...fixture, season: { ...fixture.season, id: "s19-live" } }), undefined);
        const later = await applyPublishedOwnerContent(fixture, [{
          target: "home", scope: JSON.stringify([continuity.seasonId]),
          published: JSON.stringify({ recommendations: { build: currentPatchRecommendations(live).build,
            rows, retained: [shown, excluded, hidden] } }),
        }]);
        assert.deepEqual(later.retainedHomeSelections, [shown]);
      } finally {
        delete config.reviewedRollingPatch;
        delete config.manualCardCopy;
        Object.assign(config, saved);
      }
    });

    await t.test("a moved board keeps its published recommendation and draft without reviving an old row", async () => {
      const { guideBoardMoves } = await import("../domain/guide-identities.ts");
      const { from, to, teamIds: [movedId] } = guideBoardMoves.find(move => move.to === "choreo-ahri-alune");
      const client = await getDatabaseClient();
      const scope = JSON.stringify(["s19-live"]);
      const old = { sectionId: from, teamId: movedId, override: "include", tier: "S", position: 4,
        timing: "已发布进场", upgrade: "已发布升等" };
      const newKey = { ...old, sectionId: to };
      const draft = { ...old, timing: "待发布进场" };
      const split = { ...original, season: { ...original.season, id: "s19-live-19.1" },
        sections: [...original.sections,
          { ...original.sections[0], id: from, title: "原编舞攻略", teams: [board(stageId, "旧路线")] },
          { ...original.sections[0], id: to, title: "阿狸拉露恩", primaryTeamId: movedId, teams: [board(movedId, "八级盘")] }],
      };
      try {
        patch.seasonId = "s19-live";
        globalThis.ownerContentTestPublication = split;
        await client.execute({
          sql: "INSERT INTO owner_content (scope,target,revision,published_revision,published,drafts) VALUES (?,'home',1,1,?,?)",
          args: [scope, JSON.stringify({ recommendations: { build: patch.build, rows: [old] } }),
            JSON.stringify({ home: { recommendations: { build: patch.build, rows: [draft] } } })],
        });
        const home = await (await GET(request("?home=1"))).json();
        assert.deepEqual(home.published.recommendations, [newKey]);
        assert.deepEqual(home.draft.recommendations, [{ ...draft, sectionId: to }]);
        assert.deepEqual((await exportPublishedOwnerEdits(split)).home.recommendations, [newKey]);
        const visitor = await applyPublishedOwnerContent(split);
        assert.deepEqual(visitor.ownerHome.recommendations, [newKey]);
        assert.ok((await listWebEdits(split, "published"))[0].details.some(detail => detail.includes("阿狸拉露恩 / 八级盘")));

        const current = { ...newKey, tier: "A+", timing: "更新为新攻略进场" };
        const publish = (state, rows) => PUT(request("", { target: { home: true }, revision: state.revision,
          baseVersion: state.baseVersion, fields: { ...state.published, recommendations: rows }, publish: true }));
        const saved = await publish(home, [old, current]);
        assert.equal(saved.status, 200);
        const state = await saved.json();
        assert.deepEqual(state.published.recommendations, [current]);
        assert.deepEqual((await exportPublishedOwnerEdits(split)).home.recommendations, [current]);
        const raw = (await client.execute({ sql: "SELECT published FROM owner_content WHERE scope=? AND target='home'",
          args: [scope] })).rows[0];
        assert.deepEqual(JSON.parse(raw.published).recommendations.rows, [current]);
        assert.equal((await publish(state, [])).status, 200);
        assert.deepEqual((await (await GET(request("?home=1"))).json()).published.recommendations, []);
        assert.deepEqual((await exportPublishedOwnerEdits(split)).home.recommendations, []);
      } finally {
        await client.execute({ sql: "DELETE FROM owner_content WHERE scope=? AND target='home'", args: [scope] });
        await client.execute({ sql: "DELETE FROM owner_recommendation_history WHERE scope=?", args: [scope] });
        patch.seasonId = initialEdition;
        globalThis.ownerContentTestPublication = original;
      }
    });

    await t.test("announcement drafts and published fields belong to a single build", async () => {
      const { applyAnnouncementEdits, publishedAnnouncementEdits } = await import("../server/owner-content.ts");
      const id = "build:6035832";
      const publicationKey = "s19-pbe/" + id;
      const path = "?announcement=" + encodeURIComponent(id);
      const initial = await (await GET(request(path))).json();
      assert.ok(initial.published.highlights.length > 1);
      const noteId = Object.keys(initial.published.lineupNotes)[0];
      assert.ok(noteId);
      const fields = {
        ...initial.published, announcementTitle: "历史版本公告测试",
        highlights: [], lineupNotes: { ...initial.published.lineupNotes, [noteId]: "更新后的阵容点评" },
      };
      const target = { announcement: id };
      const mutation = { target, revision: initial.revision, baseVersion: initial.baseVersion, fields, publish: false };
      const response = await PUT(request("", mutation));
      assert.equal(response.status, 200);
      const saved = await response.json();
      assert.deepEqual(saved.draft, fields);
      assert.equal((await publishedAnnouncementEdits()).get(publicationKey), undefined);
      const pendingUpdate = (await listWebEdits(original, "drafts")).find(entry => entry.href?.startsWith("/updates?"));
      assert.equal(pendingUpdate?.href, "/updates?entry=pbe-6035832&ownerEdit=1");
      const other = await (await GET(request("?announcement=build%3A6028987"))).json();
      assert.equal(other.draft, undefined);
      assert.equal((await PUT(request("", { ...mutation, target: { announcement: "missing" } }))).status, 404);
      assert.equal((await PUT(request("", { ...mutation, publish: true }))).status, 409);
      assert.equal((await PUT(request("", { ...mutation, revision: saved.revision, publish: true }))).status, 200);
      const published = (await publishedAnnouncementEdits()).get(publicationKey);
      assert.deepEqual(published, {
        announcementTitle: fields.announcementTitle, highlights: [],
        lineupNotes: { [noteId]: fields.lineupNotes[noteId] },
      });
      assert.deepEqual(applyAnnouncementEdits(initial.published, published), fields);
      assert.equal((await (await GET(request(path))).json()).draft, undefined);
      assert.deepEqual((await exportPublishedOwnerEdits(original)).announcements.map(entry => entry.announcement), [id]);
      const versions = await (await history.GET(request("/history" + path))).json();
      assert.deepEqual(versions.entries.map(entry => entry.kind), ["publish", "draft"]);
      assert.deepEqual(versions.entries[0].fields, fields);
    });

    await t.test("content history deduplicates saves, retains 50 drafts plus publications and restores through compare-and-swap", async () => {
      const id = "content-history-guide";
      const target = { sectionId: id, teamId: boardId };
      const query = `?section=${id}&team=${boardId}`;
      const client = await getDatabaseClient();
      const auditTarget = `guide:${id}/${boardId}`;
      const published = { ...original, sections: [...original.sections, { ...original.sections[0], id }] };
      globalThis.ownerContentTestPublication = published;
      const cookie = globalThis.ownerContentTestCookie;
      const histories = () => history.GET(request("/history" + query));
      const restore = (body, origin = "http://127.0.0.1") => history.POST(new Request("http://127.0.0.1/api/owner/content/history", {
        method: "POST", headers: { "Content-Type": "application/json", origin }, body: JSON.stringify(body),
      }));

      try {
        delete globalThis.ownerContentTestCookie;
        assert.equal((await histories()).status, 401);
        assert.equal((await restore({ target, revision: 0, id: crypto.randomUUID() })).status, 401);
        globalThis.ownerContentTestCookie = cookie;
        const base = await (await GET(request(query))).json();
        let revision = base.revision;
        const save = async (notes, publish = false) => {
          const response = await PUT(request("", { target, revision, baseVersion: base.baseVersion, fields: { ...base.published, notes }, publish }));
          assert.equal(response.status, 200);
          const state = await response.json();
          revision = state.revision;
          return state;
        };
        const stored = async () => (await client.execute({
          sql: "SELECT revision, kind, author_id, author_name FROM owner_content_revisions WHERE target=? ORDER BY revision",
          args: [id],
        })).rows;
        await save("第 1 份草稿");
        await save("第 2 份草稿");
        assert.deepEqual((await stored()).map(row => [row.revision, row.author_id, row.author_name]), [
          [1, "edgeone-owner", "站主"], [2, "edgeone-owner", "站主"],
        ]);
        await save("第 2 份草稿");
        assert.equal((await stored()).length, 2);
        assert.equal((await PUT(request("", { target, revision: 2, baseVersion: base.baseVersion, fields: base.published, publish: false }))).status, 409);
        assert.equal((await stored()).length, 2);
        for (let i = 3; i <= 55; i++) {
          await save(`第 ${i} 份草稿`);
          if (i === 10) await save("公开内容", true);
        }
        const rows = await stored();
        assert.equal(rows.length, 51);
        assert.equal(rows.filter(row => row.kind === "publish").length, 1);
        assert.equal(rows.filter(row => row.kind === "draft").at(0).revision, 7);
        const response = await histories();
        assert.equal(response.headers.get("cache-control"), "no-store");
        const listing = await response.json();
        assert.equal(listing.entries.length, 50);
        const next = await (await history.GET(request("/history" + query + "&cursor=" + listing.nextCursor))).json();
        assert.equal(next.entries.length, 1);
        assert.equal(next.entries[0].fields.notes, "第 6 份草稿");
        assert.equal(next.nextCursor, undefined);
        const publishedOnly = await (await history.GET(request("/history" + query + "&kind=publish"))).json();
        assert.deepEqual(publishedOnly.entries.map(row => row.fields.notes), ["公开内容"]);
        assert.equal(listing.entries[0].fields.notes, "第 55 份草稿");
        assert.equal(listing.current.lastEditedBy, "站主");
        assert.equal(listing.current.lastEditedAt, listing.entries[0].at);
        assert.equal(listing.current.lastPublishedBy, "站主");
        assert.equal(listing.current.lastPublishedAt, listing.entries.find(row => row.kind === "publish").at);
        const old = listing.entries.find(row => row.fields.notes === "第 10 份草稿");
        assert.equal((await restore({ target, id: old.id, revision: revision - 1 })).status, 409);
        assert.equal((await restore({ target, id: old.id, revision }, "https://example.invalid")).status, 403);
        assert.equal((await restore({ target: { ...target, sectionId }, id: old.id, revision })).status, 404);
        const updates = await Promise.all([restore({ target, id: old.id, revision }), restore({ target, id: old.id, revision })]);
        assert.deepEqual(updates.map(result => result.status).sort(), [200, 409]);
        const restored = await updates.find(result => result.ok).json();
        assert.equal(restored.revision, revision + 1);
        assert.deepEqual(restored.draft, old.fields);
        assert.deepEqual(restored.published, { ...base.published, notes: "公开内容" });
        assert.deepEqual(await (await GET(request(query))).json(), restored);
        assert.equal((await stored()).filter(row => row.kind === "restore").length, 1);
        const audit = (await client.execute({
          sql: "SELECT action, actor_name, summary FROM audit_log WHERE target=?", args: [auditTarget],
        })).rows;
        assert.equal(audit.filter(row => row.action === "content.draft").length, 1);
        const event = audit.find(row => row.action === "content.restore");
        assert.equal(event.actor_name, "站主");
        assert.match(event.summary, /把攻略棋盘恢复成了 .* 的版本/);
        await client.execute({ sql: "UPDATE audit_log SET at=0 WHERE action='content.draft' AND target=?", args: [auditTarget] });
        revision = restored.revision;
        await save("第 56 份草稿");
        const renewed = await client.execute({
          sql: "SELECT at FROM audit_log WHERE action='content.draft' AND target=? ORDER BY at", args: [auditTarget],
        });
        assert.equal(renewed.rows.length, 2);
        assert.ok(renewed.rows[1].at > 0);
      } finally {
        globalThis.ownerContentTestPublication = original;
        globalThis.ownerContentTestCookie = cookie;
      }
    });

    await t.test("home versions saved before tier placements restore with automatic tiers", async () => {
      globalThis.ownerContentTestPublication = original;
      const client = await getDatabaseClient();
      const home = await (await GET(request("?home=1"))).json();
      assert.equal(JSON.parse(home.baseVersion)[2].tierPlacements, undefined, "placements never change the home base version");
      const placed = { ...home.published, tierPlacements: { [boardId]: { tier: "t0", position: 1 } } };
      const saved = await (await PUT(request("", { target: { home: true }, revision: home.revision, baseVersion: home.baseVersion,
        fields: placed, publish: true }))).json();
      assert.deepEqual(saved.published.tierPlacements, placed.tierPlacements);
      const { entries } = await (await history.GET(request("/history?home=1"))).json();
      const { tierPlacements: _placements, ...legacy } = entries[0].fields;
      await client.execute({ sql: "UPDATE owner_content_revisions SET body=? WHERE id=?", args: [JSON.stringify(legacy), entries[0].id] });
      const response = await history.POST(new Request("http://127.0.0.1/api/owner/content/history", {
        method: "POST", headers: { "Content-Type": "application/json", origin: "http://127.0.0.1" },
        body: JSON.stringify({ target: { home: true }, id: entries[0].id, revision: saved.revision }),
      }));
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).draft.tierPlacements, {});
    });
  } finally {
    (await getDatabaseClient()).close();
    hooks.deregister();
    delete globalThis.ownerContentTestCookie;
    delete globalThis.ownerContentTestPublication;
    delete globalThis.ownerContentTestPatch;
    delete globalThis.ownerContentTestRecommendations;
    delete process.env.DATABASE_URL;
    delete process.env.OWNER_ACCESS_CODE;
  }
});

test("website recommendation edits replace only manual choices within the current build", async () => {
  const { applyOwnerHomeRecommendations } = await import("../domain/owner-content.ts");
  const patch = read("current-patch");
  const first = { sectionId, teamId: boardId, status: "recommended", timing: "原入场", note: "保留数据说明",
    override: "pin", group: "featured", tier: "S-" };
  const second = { sectionId, teamId: stageId, status: "conditional", note: "原条件", upgrade: "升八" };
  const base = { ...patch, reviewedAt: patch.effectiveAt, entries: [first, second] };
  const entries = applyOwnerHomeRecommendations(base, [{ ...second, timing: "新入场", override: "include", position: 2 }], patch).entries;
  assert.equal(entries[1].position, 2);
  assert.equal(entries[0].override, undefined);
  assert.equal(entries[0].group, undefined);
  assert.equal(entries[0].tier, undefined);
  assert.equal(entries[0].timing, first.timing);
  assert.equal(entries[0].note, first.note);
  assert.equal(entries[1].override, "include");
  assert.equal(entries[1].timing, "新入场");
  assert.equal(entries[1].upgrade, second.upgrade);
  const changes = applyOwnerHomeRecommendations(base, [
    { sectionId, teamId: boardId, tier: "B" }, { sectionId, teamId: stageId, group: "featured", override: "include", position: 9 },
  ], patch).entries;
  assert.equal(changes[0].tier, "B");
  assert.equal(changes[0].group, undefined);
  assert.equal(changes[1].group, "featured");
  assert.equal(changes[1].override, "include");
  assert.equal(changes[1].position, 9);
  assert.equal(changes[1].upgrade, second.upgrade);
  const excluded = applyOwnerHomeRecommendations(undefined, [{ sectionId, teamId: stageId, group: "featured", override: "exclude" }], patch).entries;
  assert.equal(excluded[0].override, "exclude");
  assert.deepEqual(applyOwnerHomeRecommendations(base, undefined, patch), base);
});

test("a recommendation retained while stats are unavailable survives published card grading", async () => {
  const { applyOwnerHomeRecommendations } = await import("../domain/owner-content.ts");
  const patch = read("current-patch");
  const base = { ...patch, reviewedAt: patch.effectiveAt, entries: [
    { sectionId, teamId: boardId, status: "conditional", note: "当前保留", group: "fast8",
      override: "include", retainWithoutStats: true },
    { sectionId, teamId: stageId, status: "recommended", note: "常规手动卡", override: "include" },
  ] };
  const grade = { sectionId, teamId: boardId, tier: "A+" };
  const [retained, ordinary] = applyOwnerHomeRecommendations(base, [grade], patch).entries;
  assert.equal(retained.override, "include");
  assert.equal(retained.tier, "A+");
  assert.equal(retained.group, "fast8");
  assert.equal(ordinary.override, undefined);
  const [hidden] = applyOwnerHomeRecommendations(base, [{ ...grade, override: "exclude" }], patch).entries;
  assert.equal(hidden.override, "exclude");
  const [positioned] = applyOwnerHomeRecommendations(base, [{ ...grade, override: "pin", position: 2 }], patch).entries;
  assert.equal(positioned.override, "pin");
  assert.equal(positioned.position, 2);
  const [nextBuild] = applyOwnerHomeRecommendations(base, [grade], { ...patch, build: "new" }).entries;
  assert.equal(nextBuild.override, undefined);
});

test("owner drawer can move a selected card to featured, grade it in position, and restore automatic grouping", async () => {
  const source = readFileSync(new URL("../components/OwnerPageEditor.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  const dependencies = new Map([
    ["@/domain/owner-content", await import("../domain/owner-content.ts")], ["next/navigation", {}], ["./api", {}],
    ["@/domain/document-flow", await import("../domain/document-flow.ts")],
    ["@/domain/guide-reading", await import("../domain/guide-reading.ts")],
    ["./AnnouncementHighlightFields", {}], ["./ContentHistory", {}], ["./ItemIcon", {}], ["./OwnerSession", { useCan: () => true }],
    ["@/domain/patch-recommendations", await import("../domain/patch-recommendations.ts")],
    ["@/domain/guide-family-stats", await import("../domain/guide-family-stats.ts")],
    ["@/domain/version-updates", await import("../domain/version-updates.ts")],
    ["@/domain/tier-placements", await import("../domain/tier-placements.ts")],
    ["@/data/current-patch.json", { default: read("current-patch") }],
    ["./owner-page-recovery", {}], ["./RecommendationPlacement", {}],
    ["./RecommendationGuidePicker", { RecommendationGuidePicker: "board-picker" }],
    ["./RecommendationHistory", { RecommendationHistory: "recommendation-history" }],
  ]);
  const require = createRequire(import.meta.url);
  const exports = {};
  new Function("require", "exports", outputText)(id => dependencies.get(id) ?? require(id), exports);
  const choice = { sectionId, teamId: boardId, group: "reroll", title: "攻略", boardTitle: "攻略棋盘" };
  const editor = {
    active: { key: "home", kind: "recommendations", entry: sectionId + ":" + boardId },
    working: { recommendations: [{ sectionId, teamId: boardId, override: "exclude" }] },
    open(kind, entry) { this.active = { key: "home", kind, entry }; },
    change(fields) { Object.assign(this.working, fields); },
  };
  editor.open = editor.open.bind(editor);
  editor.change = editor.change.bind(editor);
  const elements = node => Array.isArray(node) ? node.flatMap(elements)
    : isValidElement(node) ? [node, ...elements(node.props.children)] : [];
  const controls = () => {
    const drawer = exports.OwnerPageDrawer({ editor, kind: "home", choices: [choice] });
    const fields = elements(drawer.props.children).find(node => node.type?.name === "RecommendationFields");
    return elements(fields.type(fields.props));
  };
  const button = label => controls().find(node => node.type === "button" &&
    (node.props["aria-label"] === label || node.props.children === label));
  button("独立「推荐」栏位").props.onClick();
  assert.equal(editor.working.recommendations[0].override, "include");
  assert.equal(editor.working.recommendations[0].group, "featured");
  editor.working.recommendations[0].position = 9;
  assert.equal(button("独立「推荐」栏位").props["aria-pressed"], true);
  button("OP").props.onClick();
  assert.equal(editor.working.recommendations[0].tier, "OP");
  assert.equal(editor.working.recommendations[0].position, 9);
  assert.equal(button("OP").props["aria-pressed"], true);
  button("OP").props.onClick();
  assert.equal(button("无评级").props["aria-pressed"], true);
  button("S-").props.onClick();
  assert.equal(button("S-").props.children.props.children, "S–");
  button("无评级").props.onClick();
  button("自动分组（按打法）").props.onClick();
  assert.equal(editor.working.recommendations[0].group, undefined);
  assert.equal(editor.working.recommendations[0].position, undefined);
  assert.equal(button("自动分组（按打法）").props["aria-pressed"], true);
  button("S-").props.onClick();
  button("移出本版推荐").props.onClick();
  assert.equal(editor.working.recommendations[0].override, "exclude");
  assert.equal(editor.working.recommendations[0].tier, "S-");
  assert.equal(button("移出本版推荐"), undefined);
  button("恢复推荐").props.onClick();
  assert.equal(editor.working.recommendations[0].override, "include");
  assert.equal(editor.working.recommendations[0].tier, "S-");

  editor.working.recommendations = [];
  button("S").props.onClick();
  assert.equal(editor.working.recommendations[0].override, undefined);
  editor.working.recommendations = [];
  choice.currentlyRecommended = true;
  button("S").props.onClick();
  assert.equal(editor.working.recommendations[0].override, "include");
  choice.currentlyRecommended = false;

  const other = { sectionId, teamId: stageId, override: "include" };
  const target = { sectionId, teamId: boardId };
  const upgrade = "八级先搜";
  for (const [initial, action, expected] of [
    [{ tier: "S", upgrade }, "无评级", { upgrade }],
    [{ tier: "S", timing: "" }, "无评级", { timing: "" }],
    [{ group: "fast8", position: 2, timing: "", upgrade }, "自动分组（按打法）", { timing: "", upgrade }],
  ]) {
    editor.working.recommendations = [other, { ...target, ...initial }];
    button(action).props.onClick();
    assert.deepEqual(JSON.parse(JSON.stringify(editor.working.recommendations)), [other, { ...target, ...expected }]);
  }
  editor.working.recommendations = [other, { ...target, tier: "S" }];
  button("无评级").props.onClick();
  assert.deepEqual(editor.working.recommendations, [other]);

  const archived = { ...target, tier: "S+", timing: "", upgrade };
  editor.previousRecommendations = { build: "6037882", published: [archived] };
  const drawer = exports.OwnerPageDrawer({ editor, kind: "home", choices: [choice] });
  const history = elements(drawer.props.children).find(node => node.type === "recommendation-history");
  assert.deepEqual(history.props.history, editor.previousRecommendations);
  history.props.onChange([...history.props.rows, archived]);
  assert.deepEqual(editor.working.recommendations, [other, archived]);
});

test("reusing one historical adjustment preserves unrelated current copy and removes a superseded position", async () => {
  const { reuseHomeRecommendation } = await import("../domain/owner-content.ts");
  const current = { sectionId, teamId: boardId, override: "pin", position: 2, timing: "现在的时机" };
  const updatedCopy = reuseHomeRecommendation([current], { sectionId, teamId: boardId, timing: "复用时机" });
  assert.deepEqual(updatedCopy, [{ ...current, timing: "复用时机" }]);
  const excluded = reuseHomeRecommendation(updatedCopy, { sectionId, teamId: boardId, override: "exclude" });
  assert.deepEqual(excluded, [{ sectionId, teamId: boardId, timing: "复用时机", override: "exclude" }]);
  const featured = reuseHomeRecommendation(updatedCopy, { ...current, group: "featured", tier: "S+", position: 9 });
  assert.deepEqual(featured, [{ ...current, group: "featured", tier: "S+", position: 9 }]);
  assert.equal(reuseHomeRecommendation(featured, { sectionId, teamId: boardId, tier: "S+" }), featured);
  const regraded = reuseHomeRecommendation(featured, { sectionId, teamId: boardId, tier: "A" });
  assert.deepEqual(regraded, [{ ...featured[0], tier: "A" }]);
});
