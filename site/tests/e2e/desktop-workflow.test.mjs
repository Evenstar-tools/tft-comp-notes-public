import assert from "node:assert/strict";
import { test } from "node:test";
import { goto, assertNoHorizontalOverflow } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("桌面跨页查资料保留对照对象，搜索只打开当前分类，窄屏恢复全量结果", async t => {
  await withSite(t, "desktop-workflow", async site => {
    const page = await site.newPage("reader", { viewport: { width: 1366, height: 768 } });
    await goto(page, "/traits?trait=beach-pop");
    await page.locator(".hc-trigger").waitFor();
    for (const name of ["艾希", "塔里克"]) {
      const portrait = page.locator(".trait-lookup-members").getByRole("link", { name, exact: true }).locator("img").first();
      await portrait.click({ modifiers: ["Shift"] });
      await page.getByRole("article", { name: name + "常规资料" }).waitFor();
    }
    await goto(page, "/items?view=completed");
    await page.getByText(/共同羁绊.*海之歌/).waitFor();
    await assertNoHorizontalOverflow(page, 1366);

    await goto(page, "/guides/frontman-ashe?team=lv6");
    await page.getByRole("button", { name: "对比当前盘" }).click();
    const dialog = page.getByRole("dialog", { name: "对比阵容" });
    await dialog.getByLabel("搜索目标盘").fill("主宰寒冰");
    await dialog.locator(".gc-choices button").filter({ hasText: "主宰寒冰" }).first().click();
    const target = dialog.getByLabel("目标盘人口和变阵");
    await target.selectOption(await target.locator("option").filter({ hasText: /^6 人口/ }).first().getAttribute("value"));
    await dialog.getByText("保留 2 人").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });

    await goto(page, "/manage");
    await page.locator(".login-invitation summary").click();
    await page.locator(".invitation-link input").fill("https://example.invalid/invite?token=fake");
    await page.getByRole("button", { name: "打开邀请" }).click();
    await page.getByText(/链接不完整/).waitFor();
    await goto(page, "/heroes");
    await page.getByRole("article", { name: "艾希常规资料" }).waitFor();
    await page.keyboard.press("Control+k");
    const search = page.getByRole("dialog", { name: "站内搜索" });
    await search.locator(".desktop-recent").filter({ hasText: /主唱寒冰.*6 人口/ }).waitFor();
    assert.equal(await search.locator(".desktop-recent a[href^='/manage']").count(), 0);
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
