import assert from "node:assert/strict";
import { test } from "node:test";
import currentPatch from "../../data/current-patch.json" with { type: "json" };
import selectionHistory from "../../data/augment-results.json" with { type: "json" };
import { assertNoHorizontalOverflow, goto, mobile } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("装备和纹章可以滚动剔除第六项之后的棋子", async t => {
  await withSite(t, "wearer-exclusion-scroll", async site => {
    const guest = await site.newPage("scroll-guest");
    for (const path of ["/items?view=special", "/emblems"]) {
      await goto(guest, path);
      await guest.waitForLoadState("networkidle");
      const input = guest.getByRole("combobox", { name: /^剔除棋子/ });
      await input.click();
      const list = guest.getByRole("listbox", { name: "可剔除棋子" });
      const option = list.getByRole("option").nth(11);
      await option.waitFor();
      const name = (await option.innerText()).trim();
      await list.hover();
      await guest.mouse.wheel(0, 360);
      await guest.waitForFunction(() => {
        const list = document.querySelector('[aria-label="可剔除棋子"]');
        return list && list.scrollTop > 0;
      });
      await option.click();
      await input.press("Escape");
      await guest.getByRole("button", { name: "恢复" + name, exact: true }).waitFor();
      assert.ok(new URL(guest.url()).searchParams.get("exclude"));
    }
  });
});

test("游客从全部攻略的最新分栏看到编舞师阿狸拉露恩的原生体系均名", async t => {
  await withSite(t, "archive-family-mean", async site => {
    const guest = await site.newPage("archive-guest");
    await goto(guest, "/");
    await guest.getByRole("link", { name: "全部攻略", exact: true }).click();
    await guest.getByRole("navigation", { name: "攻略分类" }).getByRole("link", { name: "最新", exact: true }).click();
    const rating = guest.locator("#guide-card-choreo-ahri-alune .guide-placement");
    await rating.getByText("体系均名", { exact: true }).waitFor();
    assert.match(await rating.textContent(), /体系均名 \d\.\d{2}\s*[\d.]+K 场/);
    const source = await rating.getAttribute("title");
    assert.match(source, /游戏原生体系 · 构建 \d+/);
    assert.doesNotMatch(source, /白金以上|近 \d+ 天/);
  });
});

test("S19 正式服可从合奏打开攻略并对照英雄强化，选取战绩只在有数据时显示", {
  skip: currentPatch.seasonId !== "s19-live",
}, async t => {
  await withSite(t, "ranked-reference", async site => {
    const guest = await site.newPage("ranked-reference-guest", { viewport: mobile });

    await goto(guest, "/traits/medley?group=28");
    const fit = guest.locator(".medley-fit-card").first();
    await fit.getByLabel("完整终盘阵容").waitFor();
    assert.match(await fit.locator(".medley-roster-items img").first().getAttribute("src"), /^\/assets\/items\//);
    await assertNoHorizontalOverflow(guest);
    await fit.getByRole("link", { name: /^查看阵容：/ }).click();
    await guest.waitForURL("**/guides/**");
    await guest.locator("[data-guide-team-id]").first().waitFor();

    await goto(guest, "/augments?id=DA_Annie19_HeroAugment");
    await guest.getByRole("link", { name: /正式服强化效果/ }).waitFor();
    await guest.getByRole("link", { name: "对照常规技能" }).click();
    await guest.waitForURL("**/heroes?**");
    const skills = guest.getByRole("group", { name: "技能形态" });
    const enhanced = skills.getByRole("button", { name: "强化后", exact: true, pressed: true });
    await enhanced.waitFor();
    const ability = guest.locator(".hero-skill .ability-text");
    const enhancedAbility = await ability.textContent();
    await skills.getByRole("button", { name: "常规", exact: true }).click();
    await skills.getByRole("button", { name: "常规", exact: true, pressed: true }).waitFor();
    assert.notEqual(await ability.textContent(), enhancedAbility);
    await assertNoHorizontalOverflow(guest);

    const patch = currentPatch.metaTftPatch.patch + (currentPatch.metaTftPatch.bPatch ?? "");
    const hasPicks = Object.values(selectionHistory).some(snapshot =>
      snapshot.season === 19 && snapshot.realm === "live" && snapshot.patch === patch &&
      snapshot.rows.some(row => row.games !== 0 && (!currentPatch.launchTransition || row.games >= 100) &&
        [row.mean, row.top4, row.win].some(Number.isFinite)));
    await goto(guest, "/augments");
    const tabs = guest.getByRole("navigation", { name: "海克斯查询" });
    if (hasPicks) {
      await tabs.getByRole("link", { name: "选取战绩", exact: true }).click();
      await guest.getByRole("navigation", { name: "赛季与服务器" })
        .locator('[aria-current="page"]').filter({ hasText: "S19 正式服" }).waitFor();
    } else {
      assert.equal(await tabs.count(), 0);
      await goto(guest, "/augments?view=stats&q=安妮");
      await guest.getByRole("searchbox", { name: "搜索海克斯" }).waitFor();
      assert.equal(await guest.getByRole("searchbox", { name: "搜索海克斯" }).inputValue(), "安妮");
      assert.equal(await guest.getByText(/暂无选取战绩/).count(), 0);
      await assertNoHorizontalOverflow(guest);
    }
    await goto(guest, "/augments?view=stats&season=18&realm=live");
    await tabs.getByText("选取战绩", { exact: true }).waitFor();
    await guest.getByRole("region", { name: "强化选取数据" }).getByRole("row").nth(1).waitFor();
    await assertNoHorizontalOverflow(guest);
  });
});
