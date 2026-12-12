import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoHorizontalOverflow, goto, mobile } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("海克斯按英雄和装备搜索，刷新时保留展开项，放宽回合后保留英雄筛选且不重新展开旧卡", async t => {
  await withSite(t, "augment-search", async site => {
    const guest = await site.newPage("augments", { viewport: mobile });
    await goto(guest, "/augments?kind=hero");
    const search = guest.getByRole("searchbox", { name: "搜索海克斯" });
    await search.fill("安妮 法爆");
    await guest.getByRole("button", { name: /我看不到舞台/ }).waitFor();
    await search.fill("凯南 正义");
    const card = guest.getByRole("button", { name: /^他是电 他是光/ });
    await guest.locator(".aug-preset").filter({ hasText: "六护卫" }).waitFor();
    await search.clear();
    await card.click();
    const order = await guest.locator(".aug-inspect").allTextContents();
    await guest.reload();
    await card.waitFor();
    assert.equal(await card.getAttribute("aria-expanded"), "true");
    assert.deepEqual(await guest.locator(".aug-inspect").allTextContents(), order);
    await guest.getByRole("button", { name: "3-2", exact: true }).click();
    await guest.getByRole("button", { name: /^不限回合/ }).click();
    await guest.getByRole("button", { name: "英雄专属", pressed: true }).waitFor();
    assert.equal(await card.getAttribute("aria-expanded"), "false");
    await assertNoHorizontalOverflow(guest);
  });
});
