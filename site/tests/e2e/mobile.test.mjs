import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { assertNoHorizontalOverflow, goto, guidePath, mobile, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

// Public snapshots restore the query before the separately loaded roster arrives.
async function checkShortReturn(site) {
  const manifest = JSON.parse(await readFile(new URL("../../.next/react-loadable-manifest.json", import.meta.url), "utf8"));
  const board = Object.entries(manifest).find(([name]) => name.endsWith(" -> ./GuideCardBoard"));
  const chunk = board?.[1].files.find(path => path.endsWith(".js"));
  assert.ok(chunk, "需要拦住真实的阵容棋盘分包");
  const page = await site.newPage("short-return", { viewport: { width: 320, height: 720 } });
  await goto(page, "/");
  const input = page.getByRole("searchbox", { name: "搜索阵容" });
  await input.fill("爵士狐狸");
  const result = page.locator('a.guide-result-main[href*="/guides/choreo-ahri?team=lv8-flex"]').first();
  const roster = result.locator(".guide-card-board");
  await roster.waitFor();

  for (const manual of [false, true]) {
    const top = await result.evaluate(link => {
      link.scrollIntoView({ block: "center", behavior: "instant" });
      return link.getBoundingClientRect().top;
    });
    await result.click();
    const back = page.getByRole("link", { name: "返回阵容列表", exact: true });
    await back.waitFor();
    const gate = Promise.withResolvers();
    // Use the existing isolated context router. Removing a page-level router while
    // another request falls through to the context can continue it twice.
    const routes = page.context();
    const file = site.origin + "/_next/" + chunk;
    await routes.route(file, async route => { await gate.promise; await route.continue(); });
    await routes.route(url => url.origin === site.origin && url.pathname === "/" && url.searchParams.has("q"),
      route => route.continue({ url: site.origin + "/" }), { times: 1 });
    let expected = top;
    try {
      await back.click({ noWaitAfter: true });
      await page.waitForFunction(() => document.activeElement?.matches("a.guide-result-main"));
      // Let the initial scroll and its animation frame finish before unblocking the board.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await roster.count(), 0);
      assert.ok(await result.evaluate(el => el.getBoundingClientRect().top) > top + 1);
      if (manual) {
        await page.mouse.wheel(0, -100);
        await page.waitForFunction(() => window.scrollY === 0);
        expected = await result.evaluate(el => el.getBoundingClientRect().top);
      }
    } finally {
      gate.resolve();
    }
    await roster.waitFor();
    await routes.unroute(file);
    await page.waitForFunction(expected => {
      const link = document.activeElement;
      return link?.matches(".guide-result-main") && Math.abs(link.getBoundingClientRect().top - expected) <= 1;
    }, expected);
    assert.equal(await input.inputValue(), "爵士狐狸");
  }
}

test("手机端首页、梯队、神器榜、攻略和发布管理无横向溢出", async t => {
  await withSite(t, "mobile", async site => {
    await checkShortReturn(site);
    const guest = await site.newPage("mobile-guest", { viewport: mobile });
    await goto(guest, "/");
    await guest.getByRole("main").getByRole("link", { name: "本版推荐", exact: true }).waitFor();
    await assertNoHorizontalOverflow(guest);

    await guest.getByRole("link", { name: "全部攻略", exact: true }).click();
    await guest.locator(".guide-result").first().waitFor();
    const cold = guest.locator(".guide-sections > details:last-child");
    const toggle = cold.locator("summary").first();
    await toggle.waitFor();
    assert.equal(await toggle.innerText(), "冷门阵容");
    const archived = cold.locator(".guide-result-main");
    assert.equal(await archived.first().isVisible(), false);
    await guest.locator('article.guide-result > a[href^="/guides/heartsteel-ksante?"]').waitFor();
    await toggle.click();
    assert.deepEqual((await archived.evaluateAll(links => links.map(a => new URL(a.href).pathname))).sort(),
      ["/guides/bodyguard-tibbers", "/guides/ocean-zoe", "/guides/yuumi-aurora"]);
    await assertNoHorizontalOverflow(guest);
    const zoe = cold.locator('a.guide-result-main[href^="/guides/ocean-zoe?"]');
    await zoe.click();
    await guest.getByRole("link", { name: "返回阵容列表", exact: true }).click();
    await zoe.waitFor();
    await guest.getByRole("searchbox", { name: "搜索阵容" }).fill("七海之歌佐伊");
    const result = guest.locator('.guide-sections > .reader-list a.guide-result-main[href^="/guides/ocean-zoe?"]').first();
    await result.waitFor();
    assert.equal(await cold.count(), 0);
    const top = await result.evaluate(link => {
      link.scrollIntoView({ block: "center", behavior: "instant" });
      return link.getBoundingClientRect().top;
    });
    await result.click();
    await guest.getByRole("link", { name: "返回阵容列表", exact: true }).click();
    await result.waitFor();
    await guest.waitForFunction(expected => {
      const link = document.activeElement;
      return link?.matches(".guide-result-main") && Math.abs(link.getBoundingClientRect().top - expected) <= 1;
    }, top);
    assert.equal(await guest.getByRole("searchbox", { name: "搜索阵容" }).inputValue(), "七海之歌佐伊");
    await guest.getByRole("searchbox", { name: "搜索阵容" }).clear();
    const archive = guest.getByRole("navigation", { name: "攻略分类" });
    await archive.getByRole("link", { name: "英雄强化", exact: true }).click();
    await guest.waitForURL(url => url.searchParams.get("view") === "hero-augments");
    await archive.getByRole("link", { name: "数据对照", exact: true }).click();
    await guest.waitForURL(url => url.searchParams.get("sort") === "mean");
    await archive.getByRole("link", { name: "常规阵容", exact: true }).click();
    await guest.waitForURL(url => url.searchParams.get("sort") === "category");
    await archive.getByRole("link", { name: "最新", exact: true }).click();
    const latestSelector = ".guide-sections .guide-result-main";
    const latest = guest.locator(latestSelector);
    assert.equal(await latest.count(), 10);
    await assertNoHorizontalOverflow(guest);
    await guest.getByRole("link", { name: "查看 20 套", exact: true }).click();
    assert.equal(await latest.count(), 20);
    assert.equal(await latest.nth(10).evaluate(link => document.activeElement === link), true);
    const branches = latest.filter({ has: guest.locator(".guide-new-branch") });
    const boardId = await branches.first().getAttribute("data-home-board");
    await branches.first().click();
    await guest.locator(`[data-guide-team-id="${boardId}"]`).waitFor();
    await guest.getByRole("link", { name: "返回阵容列表", exact: true }).click();
    await guest.waitForURL(url => url.pathname === "/" && url.searchParams.get("limit") === "20");
    await guest.waitForFunction(selector => document.querySelectorAll(selector).length === 20, latestSelector);
    await guest.getByRole("searchbox", { name: "搜索阵容" }).fill("zzzz-nomatch");
    await guest.getByText("没有匹配的阵容", { exact: true }).waitFor();
    assert.equal(await latest.count(), 0);
    await assertNoHorizontalOverflow(guest);

    const cardItems = node => node.locator("[data-item-id]").evaluateAll(items => items.map(item => item.dataset.itemId));
    await goto(guest, "/?sort=category&q=" + encodeURIComponent("猫岩"));
    const encoreCard = guest.locator(".guide-result").filter({
      has: guest.getByRole("heading", { name: "安可塔莉垭&悠米", exact: true }),
    }).first();
    const yuumi = encoreCard.locator('.guide-card-avatar[data-unit-id="yuumi"]');
    await yuumi.locator('.guide-card-stars[aria-label="2 星"]').waitFor();
    assert.equal(await yuumi.getAttribute("data-core"), "副C");
    assert.deepEqual(await cardItems(yuumi), ["TFT_Item_BlueBuff", "TFT_Item_JeweledGauntlet", "TFT_Item_RabadonsDeathcap"]);
    await assertNoHorizontalOverflow(guest);

    await goto(guest, "/?sort=category&q=" + encodeURIComponent("非主流奇亚娜伊芙琳"));
    const rerollCard = guest.locator(".guide-result").filter({ has: guest.getByRole("heading", { name: "非主流奇亚娜伊芙琳", exact: true }) }).first();
    const evelynn = rerollCard.locator('.guide-card-avatar[data-unit-id="evelynn"]');
    await evelynn.locator('.guide-card-stars[aria-label="3 星"]').waitFor();
    assert.equal(await evelynn.getAttribute("data-core"), "副C");
    const evelynnItems = ["TFT_Item_UnstableConcoction", "TFT_Item_JeweledGauntlet", "TFT_Item_RabadonsDeathcap"];
    assert.deepEqual(await cardItems(evelynn), evelynnItems);
    const rerollTeam = await rerollCard.locator(".guide-result-main").getAttribute("data-home-board");
    await evelynn.click();
    await guest.locator(`[data-guide-team-id="${rerollTeam}"]`).waitFor();
    await assertNoHorizontalOverflow(guest);
    await guest.goBack();
    await evelynn.waitFor();
    assert.equal(await guest.getByRole("searchbox", { name: "搜索阵容" }).inputValue(), "非主流奇亚娜伊芙琳");

    await guest.addInitScript(() => {
      window.addEventListener("guide-navigation-change", () => {
        document.documentElement.dataset.homeNavigationReady = "true";
      }, { once: true });
    });
    for (const [width, columns] of [[390, 4], [320, 3]]) {
      await guest.setViewportSize({ ...mobile, width });
      await goto(guest, "/?view=tier-wall");
      const tierGrid = guest.locator(".comp-tier-comps ul").first();
      await tierGrid.locator("li").first().waitFor();
      assert.equal(await tierGrid.evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(" ").length), columns);
      await assertNoHorizontalOverflow(guest, width);

      await guest.locator('html[data-home-navigation-ready="true"]').waitFor();
      const openedAt = await guest.evaluate(() => performance.timeOrigin);
      await guest.getByRole("link", { name: "阵容趋势", exact: true }).click();
      await guest.locator("#artifact-trends").waitFor();
      assert.equal(new URL(guest.url()).searchParams.get("view"), "comp-trends");
      assert.ok(await guest.locator("#artifact-trends .artifact-trend-entry").count());
      const panel = guest.getByRole("region", { name: "阵容趋势" });
      await guest.locator('html[data-home-navigation-ready="true"]').waitFor();
      const plot = panel.getByRole("slider", { name: /对比阵容走势/ });
      await plot.waitFor();
      assert.equal(await guest.evaluate(() => performance.timeOrigin), openedAt, "梯队切趋势应复用同一文档");
      assert.equal(await plot.locator(".trend-curve").count(), 10);
      assert.equal(await panel.locator(".trend-picker li").count(), 0);
      const menu = guest.getByRole("dialog", { name: "趋势筛选" });
      await panel.getByRole("button", { name: "Top 10", exact: true }).click();
      await menu.getByRole("button", { name: "上升趋势" }).waitFor();
      await assertNoHorizontalOverflow(guest, width);
      await guest.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
      if (width === 390) {
        assert.equal(await panel.getByRole("button", { name: "表现分", pressed: true }).count(), 1);
        const end = panel.locator(".trend-end").last();
        const selected = await end.getAttribute("title");
        const expanded = () => panel.locator(".trend-row[aria-expanded=true] .trend-name strong").allTextContents();
        await end.click();
        assert.deepEqual(await expanded(), [selected]);
        const activeRow = panel.locator(".trend-row[aria-expanded=true]");
        const selectedValue = await activeRow.locator(".trend-value").innerText();
        assert.equal(await panel.locator(".trend-plot-header strong").textContent(),
          selected + "　" + selectedValue, "自动滚动后，标题应继续对应展开的阵容和分值");
        // 悬停的曲线会画在最上层。按头像对应的唯一颜色取端点，避免依赖 SVG 绘制顺序。
        const endpoints = () => panel.evaluate(region => {
          const dots = new Map(Array.from(region.querySelectorAll(".trend-curve"), curve =>
            [getComputedStyle(curve).color, curve.querySelector("circle:last-of-type")]));
          return Array.from(region.querySelectorAll(".trend-end"), button => {
            const color = getComputedStyle(button).color;
            const dot = dots.get(color);
            return [button.title, color, dot.getAttribute("cx"), dot.getAttribute("cy")];
          });
        });
        const before = await endpoints();
        assert.equal(new Set(before.map(([, color]) => color)).size, 10);
        const days = Number(await plot.getAttribute("aria-valuemax"));
        assert.ok(days >= 1 && days <= 7);
        const nodes = await plot.locator(".trend-curve circle").evaluateAll(dots =>
          [...new Set(dots.map(dot => Number(dot.getAttribute("cx"))))].sort((a, b) => a - b));
        assert.equal(nodes.length, days, "日期、可见节点和键盘停靠点应一一对应");
        const labels = await plot.locator('text[text-anchor="middle"]').evaluateAll(list =>
          list.map(t => t.getBoundingClientRect().toJSON()));
        assert.ok(labels.length && labels.every((rect, i) => !i || rect.left > labels[i - 1].right), "日期不应重叠");
        const daysOnAxis = () => plot.locator("circle[data-at]").evaluateAll(dots => [...new Set(dots.map(dot =>
          new Date(Date.parse(dot.dataset.at) + 8 * 3600000).toISOString().slice(0, 10)))].sort());
        const daily = await daysOnAxis();
        assert.equal(daily.length, days);
        assert.ok(Date.parse(daily.at(-1)) - Date.parse(daily[0]) <= 6 * 86400000, "仅展示最近七个北京时间日期");
        for (let i = 2; i < days; i++) {
          const perDay = j => (nodes[j] - nodes[j - 1]) * 86400000 / (Date.parse(daily[j]) - Date.parse(daily[j - 1]));
          assert.ok(Math.abs(perDay(i) - perDay(1)) < .01, "缺日保留间距");
        }
        if (await plot.locator("[data-group-change]").count()) {
          const marker = panel.getByRole("button", { name: /^分组调整/ }).last();
          await marker.click();
          const detail = panel.getByRole("region", { name: "分组调整前后" });
          await detail.waitFor();
          assert.ok(await detail.locator("time").count() >= 2);
          await guest.keyboard.press("Escape");
          await detail.waitFor({ state: "hidden" });
        }
        await panel.getByRole("button", { name: "分时", exact: true }).click();
        await panel.getByRole("button", { name: "分时", pressed: true }).waitFor();
        assert.equal(await plot.locator(".trend-curve").count(), 10);
        assert.equal(await plot.locator(".trend-curve path[d*='C']").count(), 0);
        assert.deepEqual(await endpoints(), before);
        assert.deepEqual(await expanded(), [selected]);
        const samples = Number(await plot.getAttribute("aria-valuemax"));
        assert.ok(samples >= days);
        assert.deepEqual(await daysOnAxis(), daily, "按天和分时应覆盖同一段历史");
        if (samples === 1) assert.equal(await panel.locator(".trend-count").count(), 10);
        await panel.getByRole("button", { name: "按天", exact: true }).click();
        await panel.getByRole("button", { name: "按天", pressed: true }).waitFor();
        assert.equal(await panel.locator(".trend-row[aria-expanded=true]").count(), 1);
        assert.deepEqual(await endpoints(), before);
        assert.deepEqual(await expanded(), [selected]);
        await end.click();
        assert.deepEqual(await expanded(), []);
        await plot.press("ArrowLeft");
        await panel.locator(".trend-plot-header time").waitFor();
        await plot.press("Escape");
        await panel.getByRole("button", { name: "自选阵容" }).click();
        const dialog = guest.getByRole("dialog", { name: "自选阵容" });
        const outside = dialog.locator(".trend-picker-name").nth(10);
        const name = await outside.evaluate(element => element.firstChild.textContent.trim());
        await dialog.getByRole("searchbox").fill(name);
        await dialog.getByRole("checkbox", { name }).first().waitFor();
        await dialog.getByRole("searchbox").clear();
        await dialog.getByRole("checkbox").first().check();
        const chosen = dialog.locator(".trend-chosen button").first();
        assert.equal(await chosen.innerText(),
          await dialog.locator(".trend-picker-name").first().evaluate(el => el.firstChild.textContent.trim()));
        await chosen.click();
        assert.equal(await dialog.locator("input:checked").count(), 0);
        await dialog.getByRole("checkbox").first().check();
        await dialog.getByRole("checkbox").nth(1).check();
        await dialog.getByRole("button", { name: "查看走势" }).click();
        await plot.locator(".trend-curve").nth(2).waitFor({ state: "detached" });
        assert.equal(await plot.locator(".trend-curve").count(), 2);
      }
      await panel.getByRole("button", { name: "登顶率", exact: true }).click();
      await panel.getByRole("button", { name: "登顶率", pressed: true }).waitFor();
      assert.equal(await plot.locator(".trend-curve").count(), width === 390 ? 2 : 10);
      const firstRow = panel.locator(".trend-row").first();
      await firstRow.click();
      const history = panel.locator(".trend-history");
      assert.equal(await firstRow.locator(".trend-value").innerText(), await history.locator("tbody td[data-active=true]").first().innerText());
      await assertNoHorizontalOverflow(guest, width);
      if (width === 390) {
        const heads = guest.getByRole("region", { name: "阵容发现" }).locator(".ld-head");
        // Some patches have no discoveries yet.
        if (await heads.count() > 1) {
          await heads.first().click();
          const next = heads.nth(1);
          await next.evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
          await next.click();
          assert.equal(await next.getAttribute("aria-expanded"), "true");
          assert.ok(await next.evaluate(button => {
            const rect = button.getBoundingClientRect();
            return rect.top >= 0 && rect.bottom <= innerHeight;
          }), "展开下一条变阵后，标题应留在视口内");
        }
      }
      await panel.getByRole("link", { name: "神器榜", exact: true }).click();
      await guest.waitForURL(url => url.hash === "#artifact-trends");
      assert.equal(await guest.getByRole("heading", { name: "四象限强度" }).count(), 0);
      await assertNoHorizontalOverflow(guest, width);
      const outOfBounds = await guest.locator([
        ".comp-trend-header", ".trend-grid", ".trend-history", ".artifact-trend-header", ".artifact-trend-list",
      ].join(",")).evaluateAll(nodes => nodes.filter(node => {
        const rect = node.getBoundingClientRect();
        return rect.left < 0 || rect.right > document.documentElement.clientWidth || node.scrollWidth > node.clientWidth + 1;
      }).map(node => node.getAttribute("aria-label") ?? node.textContent));
      assert.deepEqual(outOfBounds, [], width + "px 神器榜有内容移出视口");
    }
    await guest.setViewportSize(mobile);
    await goto(guest, "/heroes?unit=katarina");
    const builds = guest.locator(".conditional-gear");
    await builds.getByRole("heading", { name: "三件套", exact: true }).waitFor();
    // The default equipment lock comes from live guide data. Compare the unfiltered fixture.
    for (const lock of await builds.getByRole("button", { name: /^取消锁定/ }).all()) await lock.click();
    await builds.getByRole("cell", { name: "200", exact: true }).waitFor();
    const singles = guest.getByRole("region", { name: "单件装备" });
    const stars = guest.getByRole("combobox", { name: "星级" });
    assert.equal(await stars.count(), 1);
    await singles.getByRole("cell", { name: "+1.24", exact: true }).waitFor();
    const delta = singles.locator(".hero-item-placement-delta");
    assert.match(await delta.getAttribute("title"), /携带均名 3\.250 − 未携带均名 2\.125/);
    await stars.selectOption("3");
    await builds.getByRole("cell", { name: "300", exact: true }).waitFor();
    await singles.getByRole("cell", { name: "−2.00", exact: true }).waitFor();
    assert.match(await delta.getAttribute("title"), /携带均名 1\.000 − 未携带均名 3\.000/);
    await stars.selectOption("1");
    await singles.getByRole("status").filter({ hasText: "暂无达到 100 场的单件样本" }).waitFor();
    await builds.getByRole("cell", { name: "100", exact: true }).waitFor();
    await assertNoHorizontalOverflow(guest);

    await goto(guest, guidePath);
    await guest.getByRole("heading", { level: 1 }).waitFor();
    await assertNoHorizontalOverflow(guest);

    await goto(guest, "/guides/frontman-ashe?team=lv6");
    const phases = guest.getByRole("group", { name: "运营阶段", exact: true });
    const steps = phases.getByRole("button");
    const other = guest.locator("details.guide-extra-phases");
    assert.equal(await steps.count(), 3);
    assert.deepEqual(await steps.evaluateAll(buttons => buttons.map(button =>
      button.querySelector(".guide-step-label").textContent.slice(0,2))), ["六级", "八级", "九级"]);
    // A level label can stand alone. Visible step numbers must follow the main route.
    for (const [index,button] of (await steps.all()).entries()) {
      const number = button.locator(".guide-step-number");
      if (await number.count()) assert.equal(await number.innerText(), String(index + 1));
    }
    await other.locator("summary").click();
    const seventh = other.getByRole("button", { name: /七级.*双迅击/ });
    assert.equal(await other.getByRole("button").count(), 1);
    assert.equal(await seventh.locator(".guide-step-number").count(), 0);
    await seventh.click();
    await guest.waitForURL("**/guides/frontman-ashe?team=lv7");
    assert.equal(await steps.count(), 4);
    assert.equal(await steps.filter({ hasText: "七级" }).getAttribute("aria-pressed"), "true");
    await assertNoHorizontalOverflow(guest);
    const jazz = steps.filter({ hasText: "八级" });
    await jazz.click();
    await guest.waitForURL("**/guides/frontman-ashe?team=lv8");
    assert.equal(await jazz.getAttribute("aria-pressed"), "true");
    await assertNoHorizontalOverflow(guest);

    await steps.first().click();
    await guest.getByRole("button", { name: "阵容一图流", exact: true }).click();
    await guest.getByRole("button", { name: "完整攻略", exact: true }).click();
    const stages = guest.getByRole("group", { name: "过渡棋盘" }).getByRole("checkbox");
    assert.equal(await stages.count(), 3);
    for (const stage of await stages.all()) await stage.check();
    await guest.getByRole("button", { name: /预览 .*四主唱/ }).first().click();
    await assertNoHorizontalOverflow(guest);

    const owner = await site.newPage("mobile-owner", { viewport: mobile });
    await signIn(owner);
    await owner.getByText("还没有网页攻略。").waitFor();
    await assertNoHorizontalOverflow(owner);
  });
});
