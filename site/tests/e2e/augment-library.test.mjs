import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoHorizontalOverflow, goto, mobile } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("海克斯跨搜索对照可刷新，放宽回合后保留英雄筛选且不重新展开旧卡", async t => {
  await withSite(t, "augment-compare", async site => {
    const guest = await site.newPage("augments", { viewport: mobile });
    await goto(guest, "/augments?kind=hero");
    const search = guest.getByRole("searchbox", { name: "搜索海克斯" });
    const add = guest.getByRole("button", { name: /^加入对照/ });
    await search.fill("安妮 法爆");
    await add.click();
    await search.fill("凯南 正义");
    await add.click();
    await search.clear();
    const card = guest.getByRole("button", { name: /^他是电 他是光/ });
    await card.click();
    const order = await guest.locator(".aug-inspect").allTextContents();
    await guest.reload();
    await guest.getByRole("button", { name: /^查看对照 2/ }).click();
    const dialog = guest.getByRole("dialog", { name: "海克斯对照" });
    await dialog.getByRole("heading", { name: /我看不到舞台/ }).waitFor();
    await dialog.getByRole("heading", { name: "他是电 他是光" }).waitFor();
    await guest.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await card.getAttribute("aria-expanded"), "true");
    assert.deepEqual(await guest.locator(".aug-inspect").allTextContents(), order);
    await guest.getByRole("button", { name: "3-2", exact: true }).click();
    await guest.getByRole("button", { name: /^不限回合/ }).click();
    await guest.getByRole("button", { name: "英雄专属", pressed: true }).waitFor();
    assert.equal(await card.getAttribute("aria-expanded"), "false");
    await assertNoHorizontalOverflow(guest);
  });
});
