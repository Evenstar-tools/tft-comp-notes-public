import assert from "node:assert/strict";
import { test } from "node:test";
import { goto, inviteAndJoin, editBar, signIn, assertNoHorizontalOverflow, mobile } from "./support/browser.mjs";
import { ownerCode, withSite } from "./support/server.mjs";

test("游客不查会话，搜索站主才加载登录配置，退出后不再探测", async t => {
  await withSite(t, "session-on-demand", async site => {
    const page = await site.newPage("guest");
    let reads = 0;
    page.on("request", req => {
      if (req.method() === "GET" && new URL(req.url()).pathname === "/api/session") reads++;
    });
    await goto(page, "/items");
    // The static shell can load before React installs the desktop shortcut.
    await page.locator(".site-search-trigger[aria-keyshortcuts]").waitFor();
    await page.keyboard.press("Control+k");
    const search = page.getByRole("dialog", { name: "站内搜索" });
    await search.getByRole("searchbox").waitFor();
    assert.equal(reads, 0);
    await search.getByRole("searchbox").fill("站主");
    await search.getByLabel(/口令$/).fill(ownerCode);
    assert.equal(reads, 1);
    await search.getByRole("button", { name: "登录", exact: true }).click();
    await page.waitForURL("**/editor/owner");
    const tools = page.getByRole("navigation", { name: "编辑工具" });
    await tools.getByRole("link", { name: "发布管理" }).waitFor();
    await page.context().clearCookies({ name: "tft_check_session" });
    await goto(page, "/items");
    await tools.getByLabel("账号与更多").click();
    assert.doesNotMatch(await page.evaluate(() => document.cookie), /tft_(owner_)?session=/);
    await tools.getByRole("button", { name: "退出登录" }).click();
    await page.waitForURL("**/editor");
    const afterLogout = reads;
    await goto(page, "/");
    await page.getByRole("searchbox", { name: "搜索阵容" }).waitFor();
    assert.equal(reads, afterLogout);
    assert.doesNotMatch(await page.evaluate(() => document.cookie), /tft_check_session=/);
  });
});

test("编辑器按身份进入，攻略切盘保留编辑页，另存副本不会绑定发布目标", async t => {
  await withSite(t, "owner-routing", async site => {
    const owner = await site.newPage("owner", { viewport: { width: 1366, height: 768 } });
    const path = "/guides/frontman-ashe?team=lv6";
    await signIn(owner);
    await goto(owner, path);
    const tools = owner.getByRole("navigation", { name: "编辑工具" });
    await tools.getByRole("link", { name: "发布管理" }).waitFor();
    assert.equal(await tools.getByRole("link", { name: "阵容编辑器" }).getAttribute("href"), "/editor/owner");
    assert.equal(await tools.getByRole("button", { name: "退出登录" }).count(), 0);
    await owner.getByRole("button", { name: "编辑攻略", exact: true }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "与公开版一致" }).waitFor();
    await owner.getByRole("group", { name: "运营阶段" }).getByRole("button").filter({ hasText: "八级" }).click();
    await owner.waitForURL(url => url.searchParams.get("team") === "lv8" && url.searchParams.get("ownerEdit") === "1");
    await owner.reload();
    await editBar(owner).getByText(/主唱寒冰.*八级/).waitFor();
    await assertNoHorizontalOverflow(owner, 1366);

    await owner.setViewportSize({ width: 320, height: 740 });
    const menu = owner.locator(".task-menu");
    await menu.locator("summary").click();
    const actions = menu.locator(".task-mobile-tools");
    await actions.getByRole("link", { name: "发布管理" }).waitFor();
    assert.deepEqual(await actions.locator("a,button").evaluateAll(nodes => nodes
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent)), []);
    await menu.locator("summary").press("Escape");
    await owner.setViewportSize({ width: 1366, height: 768 });

    await goto(owner, path);
    await owner.getByLabel("更多棋盘操作").click();
    await owner.getByRole("button", { name: "另存云端副本" }).click();
    await owner.waitForURL(url => url.pathname === "/editor/owner");
    await owner.getByText("仅编辑副本", { exact: true }).waitFor();
    assert.equal(await owner.getByRole("button", { name: "发布当前棋盘" }).count(), 0);

    const { member } = await inviteAndJoin(site, owner, "viewer", "member-read", "只读用户", "只读");
    await goto(member, "/editor/owner");
    await member.getByRole("heading", { name: "只读编辑器" }).waitFor();
    await goto(member, path);
    await member.getByRole("button", { name: "预览草稿" }).click();
    await editBar(member).getByRole("status").filter({ hasText: "草稿预览" }).waitFor();
    assert.equal(await member.getByRole("button", { name: /编辑攻略|编辑当前公开棋盘|保存草稿|返回编辑/ }).count(), 0);
    await member.setViewportSize(mobile);
    await assertNoHorizontalOverflow(member);
  });
});
