import assert from "node:assert/strict";
import { test } from "node:test";
import placement from "../../data/guide-placement.json" with { type: "json" };
import families from "../../data/guide-family-stats.json" with { type: "json" };
import { goto, assertNoHorizontalOverflow } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("首屏脚本未到时，第一次打开站内搜索和输入阵容都能保留", async t => {
  await withSite(t, "first-search", async site => {
    for (const entry of ["header", "guides", "find", "find-submit"]) {
      const overlay = entry === "header";
      const standalone = entry.startsWith("find");
      const page = await site.newPage(entry, {
        viewport: overlay || entry === "find" ? { width: 1366, height: 768 } : { width: 390, height: 844 },
      });
      const { promise, resolve } = Promise.withResolvers();
      await page.route("**/_next/static/**/*.js*", async route => {
        await promise;
        await route.continue();
      });
      const query = "兔牛史密奇";
      const dialog = page.getByRole("dialog", { name: "站内搜索" });
      const field = overlay ? dialog.getByRole("searchbox") : standalone ? page.locator(".site-search-page").getByRole("searchbox")
        : page.getByRole("searchbox", { name: "搜索阵容" });
      try {
        await page.goto(overlay ? "/" : standalone ? "/find" : "/?sort=category", { waitUntil: "commit" });
        if (overlay) await page.getByRole("button", { name: "站内搜索" }).click();
        await field.fill(query);
        if (entry === "find-submit") await field.press("Enter");
      } finally {
        resolve();
      }
      const scope = overlay ? dialog : page;
      await scope.locator('a[href*="/guides/jazz-pyke-aurora?team=lv9-smeech"]:visible').first().waitFor();
      assert.equal(await field.inputValue(), query);
      if (standalone) assert.equal(new URL(page.url()).searchParams.get("q"), query);
      assert.ok(await field.evaluate(node => document.activeElement === node));
      if (overlay) {
        await field.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.keyboard.press("Control+k");
        await dialog.waitFor();
        assert.equal(await field.inputValue(), "");
      }
    }
  });
});

test("首页三列推荐与键盘选阵，攻略对比固定来源盘，桌面搜索只打开当前分类，窄屏恢复全量结果", async t => {
  await withSite(t, "desktop-workflow", async site => {
    const page = await site.newPage("reader", { viewport: { width: 1366, height: 768 } });
    await goto(page, "/");
    const cards = page.locator(".home-patch-cards:has(> .home-patch-card:nth-child(3))").first();
    await cards.locator(".rec-loadout").first().waitFor();
    assert.equal(await cards.locator(".home-patch-card-link:has(.rec-loadout) .home-rec-comparison:visible").count(), 0);
    const columns = await cards.evaluate(group => {
      const boxes = [...group.children].map(card => card.getBoundingClientRect());
      return new Set(boxes.filter(box => box.top === boxes[0].top).map(box => box.left)).size;
    });
    assert.equal(columns, 3, "桌面首页推荐应一行三套");

    const homeSearch = page.getByRole("searchbox", { name: "搜索阵容" });
    if (await page.getByRole("group", { name: "推荐方式" }).count()) {
      // A public Worker serves the unfiltered snapshot even on a mode deep link.
      await page.route("**/?rec=top4", route => route.continue({ url: new URL("/", route.request().url()).href }));
      // The final slots can change with every batch and differ between modes.
      await page.getByRole("button", { name: "稳前四" }).click();
      await page.waitForURL(url => url.searchParams.get("rec") === "top4");
      const target = await page.locator("article.home-patch-card").last().getAttribute("id");
      await page.getByRole("button", { name: "综合推荐" }).click();
      await page.waitForURL(url => !url.searchParams.has("rec"));
      await goto(page, "/?rec=top4#" + target);
      await page.getByRole("button", { name: "稳前四", pressed: true }).waitFor();
      await page.waitForFunction(id => document.getElementById(id)?.getBoundingClientRect().top < innerHeight, target);
      assert.equal(new URL(page.url()).hash, "#" + target);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.locator(".home-patch-card .rec-loadout:visible").count(), 0);
      const overlaps = await page.locator(".home-patch-card").evaluateAll(cards => cards.some(card => {
        const mean = card.querySelector(".home-patch-mean");
        const comparison = card.querySelector(".home-rec-comparison");
        return mean && comparison && mean.getBoundingClientRect().bottom > comparison.getBoundingClientRect().top;
      }));
      assert.equal(overlaps, false, "场次不得压到两项补充数据");
      await page.setViewportSize({ width: 1366, height: 768 });
    }
    await homeSearch.fill("寒冰");
    const guides = page.locator("a.guide-result-main:visible");
    await guides.nth(1).waitFor();
    assert.equal(await homeSearch.inputValue(), "寒冰");
    assert.equal(new URL(page.url()).hash, "");
    assert.ok(await homeSearch.evaluate(input => document.activeElement === input));
    for (const [key, index] of [["ArrowDown", 0], ["ArrowDown", 1], ["ArrowUp", 0], ["ArrowDown", 1]]) {
      await homeSearch.press(key);
      assert.deepEqual(await guides.evaluateAll(links => links.flatMap((link, i) =>
        link.dataset.homeSelected === "true" ? [i] : [])), [index]);
    }
    const destination = await guides.nth(1).evaluate(link => link.href);
    await homeSearch.press("Enter");
    await page.waitForURL(url => url.href === destination);

    await goto(page, "/manage");
    await page.locator(".login-invitation summary").click();
    await page.locator(".invitation-link input").fill("https://example.invalid/invite?token=fake");
    await page.getByRole("button", { name: "打开邀请" }).click();
    await page.getByText(/链接不完整/).waitFor();
    const nav = page.getByRole("navigation", { name: "主要导航" });
    await nav.getByRole("link", { name: "凑羁绊" }).click();
    await page.getByRole("searchbox", { name: "搜棋子加手牌" }).waitFor();
    assert.deepEqual(await nav.locator('a[aria-current="page"]:visible').allTextContents(), ["凑羁绊"]);
    await nav.getByRole("link", { name: "合奏组合" }).click();
    await page.getByRole("heading", { name: "合奏组合", exact: true }).waitFor();
    assert.deepEqual(await nav.locator('a[aria-current="page"]:visible').allTextContents(), ["合奏组合"]);

    await nav.getByRole("link", { name: "英雄", exact: true }).click();
    const ashe = page.getByRole("button", { name: /^艾希，2费/ });
    await ashe.waitFor();
    // Simulate losing the supplementary navigation stylesheet, without relying on a build filename.
    await page.evaluate(() => {
      for (const sheet of document.styleSheets) {
        const rules = Array.from(sheet.cssRules);
        if (rules.some(rule => rule.selectorText === ".task-menu-panel") &&
            !rules.some(rule => rule.selectorText === ".section-nav")) sheet.disabled = true;
      }
    });
    assert.equal(await nav.getByRole("link").count(), 8);
    assert.equal(await nav.locator(".task-menu").isVisible(), false);
    const list = page.locator(".library-columns > .unit-browser");
    assert.equal(await list.evaluate(el => el.clientWidth === el.parentElement.clientWidth), true);
    await ashe.click();
    await page.locator(".hero-profile h1").filter({ hasText: "艾希" }).waitFor();
    await page.locator(".hero-profile-back").click();
    await ashe.waitFor();
    await assertNoHorizontalOverflow(page, 1366);

    await goto(page, "/updates?entry=ranked-19-1c&q=" + encodeURIComponent("俄洛伊"));
    const versions = page.locator(".patch-editions");
    for (const group of await versions.all()) {
      const dates = await group.locator("time").evaluateAll(nodes => nodes.map(node => node.dateTime));
      assert.deepEqual(dates, [...dates].sort().reverse());
      assert.deepEqual(await group.locator("small").allTextContents(), ["new"]);
    }
    assert.equal(await versions.locator('a[href*="entry=ranked-19-1b-20261208"]').count(), 0);
    assert.equal(await versions.locator('a[href*="entry=ranked-19-1c"]').count(), 1);
    assert.deepEqual(await page.locator(".patch-group").allTextContents(), ["弈子 · 2 费"]);
    await page.getByRole("link", { name: "查历次改动" }).click();
    await page.getByRole("heading", { name: /俄洛伊 · 历次改动/ }).waitFor();
    assert.equal(await page.locator('.patch-history a[href*="entry=ranked-19-1b-20261208"]').count(), 0);
    assert.equal(await page.locator('.patch-history a[href*="entry=ranked-19-1c"]').count(), 1);
    await assertNoHorizontalOverflow(page, 1366);

    await goto(page, "/find?q=" + encodeURIComponent("寒冰"));
    await page.locator("[data-search-result]").first().waitFor();
    await page.keyboard.press("Control+k");
    const inline = page.getByRole("searchbox");
    assert.equal(await inline.count(), 1);
    assert.equal(await inline.evaluate(input => input === document.activeElement), true);
    assert.equal(await inline.inputValue(), "寒冰");
    await inline.press("End");
    await inline.press("Control+k");
    assert.deepEqual(await inline.evaluate(input => [input.selectionStart, input.selectionEnd]), [0, 2]);

    await inline.fill("84 + 八级 + 金克丝");
    await page.locator('[data-search-kind="guides"] [data-search-result]').first().waitFor();
    await page.getByRole("button", { name: "移除「8 级」" }).click();
    await page.locator('[data-search-kind="guides"] [data-search-result]').first().waitFor();
    assert.equal(await inline.inputValue(), "84 + 金克丝");
    assert.equal(new URL(page.url()).searchParams.get("q"), "84 + 金克丝");

    await inline.fill("救生员");
    const conditions = page.locator(".hero-augment-search-conditions").first();
    await conditions.locator("summary").click();
    const profile = conditions.getByRole("link", { name: "强化资料" });
    await profile.click();
    await page.waitForURL(url => url.pathname !== "/find");
    await page.goBack();
    await profile.waitFor();
    assert.equal(await profile.evaluate(link => link === document.activeElement), true);

    await goto(page, "/guides/choreo-ahri?team=lv8-flex");
    await page.locator(".duel-trigger:visible").first().click();
    const duel = page.locator(".duel-dialog");
    const enemy = duel.getByRole("searchbox", { name: "搜阵容或棋子" });
    const jinx = duel.locator(".duel-list button").filter({ hasText: "爵士金克丝" });
    await enemy.fill("爵士金克丝");
    await jinx.click();
    const variant = duel.getByLabel("敌方棋盘", { exact: true });
    await variant.selectOption({ label: "八级成型" });
    const rell = duel.locator('.duel-cell[aria-label^="敌方芮尔"]');
    assert.equal(await rell.count(), 0);
    await enemy.fill("金克丝 芮尔");
    await jinx.click();
    await rell.waitFor();
    await duel.getByRole("button", { name: "撤销换阵" }).click();
    assert.equal(await rell.count(), 0);
    assert.equal(await variant.locator("option:checked").innerText(), "八级成型");
    await duel.getByRole("button", { name: "结束对位" }).click();

    await goto(page, "/guides/frontman-ashe?team=lv6");
    await page.getByRole("button", { name: "对比当前盘" }).click();
    const dialog = page.getByRole("dialog", { name: "对比阵容" });
    await dialog.getByLabel("搜索目标盘").fill("主宰寒冰");
    await dialog.getByRole("button", { name: "仅 6 人口" }).click();
    await dialog.getByLabel("搜索目标盘").press("Enter");
    const target = dialog.getByLabel("目标盘人口和变阵");
    await target.selectOption(await target.locator("option").filter({ hasText: /^6 人口/ }).first().getAttribute("value"));
    await dialog.getByText("保留 2 人").waitFor();
    const currentStats = dialog.getByLabel("主唱寒冰战绩");
    const targetStats = dialog.getByLabel("主宰寒冰战绩");
    const core = placement.records.find(row => row.sectionId === "frontman-ashe" && row.conditions?.kind === "core" &&
      !row.detailOnly && !row.sourcePeriod && row.conditions.population === undefined);
    const family = families.rows.find(row => row.sectionId === "ocean-ashe-lulu" && !row.trendOnly);
    for (const [stats, label, sample] of [[currentStats, "核心均名", core], [targetStats, "体系均名", family]]) {
      if (sample.games < placement.minGames) {
        assert.equal(await stats.count(), 0);
        await dialog.getByText("暂无本版体系数据", { exact: true }).first().waitFor();
        continue;
      }
      assert.deepEqual(await stats.locator("dt").allTextContents(), [label, "前四率", "登顶率", "场次"]);
      assert.equal(await stats.locator("dd").first().innerText(), sample.mean.toFixed(2));
      assert.equal(await stats.locator("div").last().getAttribute("title"), sample.games + " 场");
    }
    // Dialog button styles must not draw opaque rectangles around the hexes.
    assert.equal(await dialog.locator(".board-hex").first().evaluate(node =>
      getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
    const before = await dialog.locator(".gc-stats").allInnerTexts();
    await target.selectOption(await target.locator("option").filter({ hasText: /^8 人口/ }).first().getAttribute("value"));
    assert.deepEqual(await dialog.locator(".gc-stats").allInnerTexts(), before);
    assert.equal(await dialog.getByText(/级结算/).count(), 0);
    assert.equal(await dialog.locator(".gc-side").last().locator(".board-hex.is-filled").count(), 8);
    assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await dialog.getByRole("button", { name: "更换阵容" }).click();
    const source = dialog.getByRole("region", { name: "当前盘" });
    await source.getByRole("heading", { name: "主唱寒冰" }).waitFor();
    assert.equal(await dialog.getByLabel("搜索目标盘").inputValue(), "主宰寒冰");
    await dialog.getByRole("button", { name: "仅 6 人口", pressed: true }).waitFor();
    await dialog.getByRole("button", { name: /返回主宰寒冰.*8 人口/ }).click();
    assert.equal(await dialog.locator(".gc-side").last().locator(".board-hex.is-filled").count(), 8);
    assert.equal(await source.getByRole("combobox").count(), 0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });

    // The comparison dialog has handled Escape, so page shortcuts are active.
    await page.keyboard.press("Control+k");
    const search = page.getByRole("dialog", { name: "站内搜索" });
    await search.getByRole("searchbox").fill("寒冰");
    const group = search.getByRole("button", { name: /^阵容攻略/ });
    await group.click();
    await search.getByRole("searchbox").press("Enter");
    await page.waitForURL(/\/guides\//);
    await page.goBack();
    await search.locator(".desktop-result-types [aria-pressed=true]").filter({ hasText: "阵容攻略" }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await search.locator("[data-search-kind]").filter({ hasText: "棋子" }).first().waitFor();
    await assertNoHorizontalOverflow(page);
  });
});

test("跨篇变种只显示自身绑定的核心战绩，切换后原篇仍是主线", async t => {
  await withSite(t, "linked-variant", async site => {
    const page = await site.newPage("reader");
    await goto(page, "/guides/juggernaut-taliyah?team=lv8");
    const strip = page.getByRole("navigation", { name: "同套变种" });
    const branch = strip.locator('a[href*="/guides/juggernaut-mage-taliyah?team=lv8"]');
    const core = placement.records.find(row => row.sectionId === "juggernaut-mage-taliyah" &&
      row.conditions?.kind === "core" && !row.detailOnly && !row.sourcePeriod && row.conditions.population === undefined);
    if (core?.games >= placement.minGames && !core.systemSample) {
      assert.match(await branch.innerText(), /核心均名/);
      assert.equal(await branch.locator(".guide-variant-mean-line strong").innerText(), core.mean.toFixed(2));
    }
    await branch.click();
    const parent = strip.locator('a[href*="/guides/juggernaut-taliyah?team=lv8"]');
    await parent.waitFor();
    assert.equal(await parent.locator(".guide-variant-kind").innerText(), "主线");
    assert.equal(await strip.locator('[aria-pressed=true] .guide-variant-kind').count(), 0);
    assert.equal(await strip.locator(".guide-variant-current").count(), 1);
  });
});

test("窄屏装备选阵保留重复来装，换词清旧限定，实戴盘能返回原条件", async t => {
  await withSite(t, "gear-guide-return", async site => {
    const page = await site.newPage("gear-guest", { viewport: { width: 320, height: 720 } });
    await goto(page, "/?q=寒冰&scope=carry&cost=1");
    const box = page.getByRole("searchbox", { name: "搜索阵容" });
    await page.getByRole("button", { name: "主C", exact: true, pressed: true }).waitFor();
    await box.fill("羊刀 + 反曲弓 + 反曲弓");
    await page.waitForURL(url => url.searchParams.get("q") === "羊刀 + 反曲弓 + 反曲弓");
    assert.equal(new URL(page.url()).searchParams.has("cost"), false);
    assert.equal(new URL(page.url()).searchParams.has("scope"), false);
    await page.getByRole("link", { name: "装备选阵" }).click();
    await page.locator(".pick-result").first().waitFor();
    assert.equal(await page.locator(".pick-bag button").count(), 3);
    await assertNoHorizontalOverflow(page, 320);
    await page.getByRole("button", { name: "返回阵容" }).click();
    await box.fill("狐狸 + 青龙刀");
    await page.waitForURL(url => url.searchParams.get("q") === "狐狸 + 青龙刀");
    await page.getByRole("link", { name: "装备选阵" }).click();
    const gearSearch = page.getByLabel("筛选适配阵容");
    assert.equal(await gearSearch.inputValue(), "狐狸");
    await page.getByRole("button", { name: "带青龙刀", exact: true }).click();
    assert.equal(await gearSearch.inputValue(), "狐狸");
    const result = page.locator('.pick-target[href^="/guides/choreo-ahri?"]');
    await result.waitFor();
    const id = await result.getAttribute("data-home-board");
    const { boards } = await (await page.request.get("/api/guides/compare")).json();
    const ids = await page.locator(".pick-target").evaluateAll(links => links.map(link => link.dataset.homeBoard));
    for (const key of ids) {
      const board = boards.find(row => row.id === key);
      assert.ok(board?.pieces.some(piece => piece.unitId === "ahri" && piece.items.includes("TFT_Item_SpearOfShojin")), key);
    }
    await result.click();
    await page.locator(`[data-guide-team-id="${id}"]`).waitFor();
    await page.locator(".guide-next-stage button").click();
    await page.locator(".guide-board-head:focus").waitFor();
    await page.waitForFunction(() => {
      const board = document.querySelector("[data-guide-team-id]");
      return board && board.getBoundingClientRect().top >= 0 && board.getBoundingClientRect().top < innerHeight;
    });
    await page.getByRole("link", { name: "返回阵容列表" }).click();
    await page.getByRole("button", { name: "带青龙刀", exact: true, pressed: true }).waitFor();
    assert.equal(await gearSearch.inputValue(), "狐狸");
    await page.locator(".pick-target:focus").waitFor();
    assert.equal(await page.locator(".pick-target:focus").getAttribute("data-home-board"), id);
    await gearSearch.fill("zz-no-match");
    await page.getByRole("button", { name: "清除筛选，保留装备" }).click();
    assert.equal(await gearSearch.inputValue(), "");
    assert.equal(await page.locator(".pick-bag button").count(), 1);
    await page.locator(".pick-input").getByRole("button", { name: "清空", exact: true }).click();
    await page.locator(".pick-examples").waitFor();
    await assertNoHorizontalOverflow(page, 320);
    assert.ok(await page.locator(".pick-examples button").evaluateAll(choices =>
      choices.every(button => button.scrollWidth <= button.clientWidth)));
  });
});
