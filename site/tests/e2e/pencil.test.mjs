import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuide, openEditorPublish, publishEditorGuide } from "./support/boards.mjs";
import { assertNoHorizontalOverflow, editBar, goto, inviteAndJoin, mobile, openGuideCopy, openPencil, saveGuideCopy, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("攻略铅笔：云端草稿隔离、发布读回及编辑器重发保留正文", async t => {
  await withSite(t, "pencil", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const { path, board } = await createGuide(owner);
    const copy = "艾希装备先做羊刀与无尽，璐璐有启动装再进，六级慢搜追三。";
    await openPencil(owner, path);
    await saveGuideCopy(owner, copy);

    // Reopen from a fresh session so local recovery cannot stand in for the saved draft.
    const savedOwner = await site.newPage("second-owner");
    await signIn(savedOwner);
    await openPencil(savedOwner, path);
    const drawer = await openGuideCopy(savedOwner);
    assert.equal(await drawer.getByLabel("全攻略进场说明").inputValue(), copy);
    await drawer.getByRole("button", { name: "关闭编辑面板" }).click();

    const guest = await site.newPage("guest");
    await goto(guest, path);
    assert.equal(await guest.getByRole("main").getByText(copy).count(), 0);
    assert.equal(await guest.getByRole("button", { name: /编辑攻略|预览草稿/ }).count(), 0);
    await editBar(savedOwner).getByRole("button", { name: "发布", exact: true }).click();
    const review = savedOwner.getByRole("dialog");
    const compared = review.locator(".owner-page-comparison > div").filter({ hasText: "进场说明" });
    await compared.getByText("当前公开版").waitFor();
    await compared.getByText("本次发布").waitFor();
    await compared.getByText(copy, { exact: true }).waitFor();
    await review.getByRole("button", { name: "发布到公开站" }).click();
    await editBar(savedOwner).getByRole("status").filter({ hasText: "已发布" }).waitFor();

    await goto(guest, path);
    await guest.getByRole("region", { name: "节奏与解锁要点" }).getByText(copy).waitFor();
    await guest.setViewportSize(mobile);
    await guest.locator(".guide-stage-brief").getByText(copy).waitFor();
    assert.equal(await guest.getByRole("main").getByText(copy).filter({ visible: true }).count(), 1);
    await guest.setViewportSize({ width: 1440, height: 900 });
    const update = await openEditorPublish(savedOwner, board.id, true);
    await update.getByText(/标题和正文已上线/).waitFor();
    assert.equal(await publishEditorGuide(update, true), path);
    await goto(guest, path);
    await guest.getByRole("region", { name: "节奏与解锁要点" }).getByText(copy).waitFor();
  });
});

test("首页铅笔：直接点卡片评级并保存、清除和发布", async t => {
  await withSite(t, "home-inline-rating", async site => {
    const guest = await site.newPage("guest");
    await goto(guest, "/?rec=manual");
    await guest.getByRole("button", { name: "综合推荐", pressed: true }).waitFor();
    const rated = guest.locator('.home-patch-card[data-tier^="A"]').first();
    await rated.waitFor();
    const id = await rated.getAttribute("id");
    const initialTier = await rated.getAttribute("data-tier");
    const card = page => page.locator(`[id="${id}"]`);
    const button = page => card(page).getByRole("button", { name: /^编辑.*的评级$/ });
    const menu = page => page.getByRole("dialog", { name: /的强度评级$/ });
    const mark = (page, tier) => card(page).getByRole("img", { name: "强度评级 " + tier, exact: true });
    assert.equal(await button(guest).count(), 0);

    const owner = await site.newPage("owner");
    await signIn(owner);
    await openPencil(owner, "/");
    await owner.getByRole("button", { name: "添加推荐阵容", exact: true }).waitFor();
    assert.equal(await editBar(owner).getByRole("button", { name: "添加阵容" }).count(), 0);
    await editBar(owner).locator("summary").click();
    await editBar(owner).getByRole("button", { name: "管理推荐" }).click();
    await owner.getByRole("dialog", { name: "本版推荐" }).getByRole("button", { name: "关闭编辑面板" }).click();
    const filter = owner.getByRole("group", { name: "按评级筛选推荐阵容" });
    await filter.getByRole("button", { name: "仅看 A 级" }).click();
    await button(owner).press("Enter");
    await menu(owner).getByRole("button", { name: initialTier, exact: true }).waitFor();
    await owner.keyboard.press("Escape");
    await menu(owner).waitFor({ state: "hidden" });
    assert.equal(await button(owner).evaluate(element => element === document.activeElement), true);

    const homeUrl = owner.url();
    await button(owner).click();
    await menu(owner).getByRole("button", { name: "S", exact: true }).click();
    await mark(owner, "S").waitFor();
    assert.equal(owner.url(), homeUrl);
    assert.equal(await filter.getByRole("button", { name: "全部", exact: true }).getAttribute("aria-pressed"), "true");
    await editBar(owner).getByRole("button", { name: "保存草稿", exact: true }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "云端草稿 · 待发布" }).waitFor();
    await goto(guest, "/?rec=manual");
    await card(guest).getByRole("img", { name: "数据评级 " + initialTier, exact: true }).waitFor();

    const phone = await site.newPage("owner-mobile", { viewport: mobile, hasTouch: true });
    await signIn(phone);
    await goto(phone, "/manage?tab=web");
    const search = phone.getByRole("searchbox", { name: "查找草稿、攻略和变种" });
    const resume = phone.getByRole("link", { name: /^继续编辑 首页/ });
    await resume.waitFor();
    await search.fill("不匹配这一份草稿");
    await resume.waitFor({ state: "hidden" });
    await search.fill("首页");
    await resume.click();
    await editBar(phone).getByRole("status").waitFor();
    await mark(phone, "S").waitFor();
    await button(phone).tap();
    await assertNoHorizontalOverflow(phone);
    await menu(phone).getByRole("button", { name: "无评级", exact: true }).tap();
    await mark(phone, "S").waitFor({ state: "hidden" });
    await button(phone).tap();
    assert.equal(await menu(phone).getByRole("button", { name: "无评级", exact: true }).getAttribute("aria-pressed"), "true");
    await menu(phone).getByRole("button", { name: "S+", exact: true }).tap();
    await mark(phone, "S+").waitFor();
    await phone.getByRole("button", { name: "添加推荐阵容", exact: true }).click();
    const add = phone.getByRole("dialog", { name: "添加阵容" });
    await add.getByRole("searchbox").fill("双电子泽丽");
    await add.getByRole("button", { name: /双电子泽丽/ }).click();
    await add.getByLabel("推荐分组").selectOption("featured");
    await add.getByRole("button", { name: "加入推荐草稿" }).click();
    const featured = page => page.locator(".home-patch-card").filter({ hasText: "双电子泽丽" });
    await featured(phone).waitFor();
    await editBar(phone).getByRole("button", { name: "发布", exact: true }).click();
    await phone.getByRole("dialog").getByRole("button", { name: "发布到公开站", exact: true }).click();
    await editBar(phone).getByRole("status").filter({ hasText: "已发布" }).waitFor();

    await goto(guest, "/");
    await mark(guest, "S+").waitFor();
    assert.equal(await card(guest).count(), 1);
    await featured(guest).waitFor();
    assert.equal(await featured(guest).count(), 1);
    await guest.getByRole("button", { name: "冲第一" }).click();
    await mark(guest, "S+").waitFor({ state: "hidden" });
    await guest.getByRole("button", { name: "综合推荐" }).click();
    await mark(guest, "S+").waitFor();
    assert.equal(await button(guest).count(), 0);
  });
});

test("公告编辑保留抽屉打开前的修改，只读成员只看云端草稿和历史", async t => {
  await withSite(t, "announcement-edit", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const { member } = await inviteAndJoin(site, owner, "viewer", "reader", "只读测试", "只读");
    await goto(owner, "/updates");
    await owner.getByRole("button", { name: "编辑公告", exact: true }).click();
    const bar = editBar(owner);
    const title = "本周环境观察 · 云端草稿";
    const local = "本周环境观察 · 未保存";
    const panel = owner.getByRole("dialog");
    const openTitle = () => owner.getByRole("button", { name: "编辑公告标题" }).click();
    await openTitle();
    const input = panel.getByLabel("标题", { exact: true });
    const original = await input.inputValue();
    await input.fill(title);
    await panel.getByRole("button", { name: "关闭编辑面板" }).click();
    await owner.getByRole("button", { name: "编辑环境观察" }).click();
    await panel.getByRole("textbox", { name: /^观察正文/ }).fill("这一项稍后撤销");
    await panel.getByRole("button", { name: "撤销本次" }).click();
    await bar.getByRole("status").filter({ hasText: "1 项未保存" }).waitFor();
    await bar.getByRole("button", { name: "预览草稿" }).click();
    await bar.getByRole("status").filter({ hasText: /草稿预览.*未保存/ }).waitFor();
    await owner.getByRole("heading", { name: title, exact: true }).waitFor();
    assert.equal(await owner.getByText("这一项稍后撤销").count(), 0);
    await bar.getByRole("button", { name: "保存草稿" }).click();
    await bar.getByRole("status").filter({ hasText: "云端草稿 · 待发布" }).waitFor();
    await bar.getByRole("button", { name: "发布公告" }).click();
    const diff = panel.locator(".owner-page-comparison");
    await diff.getByText(original, { exact: true }).waitFor();
    await diff.getByText(title, { exact: true }).waitFor();
    await owner.keyboard.press("Escape");
    await bar.getByRole("button", { name: "返回编辑" }).click();
    await openTitle();
    await input.fill(local);
    await owner.keyboard.press("Escape");

    // Simulate an unscoped, pre-upgrade copy left in this tab before an account switch.
    const legacy = await owner.evaluate(() => {
      const current = Object.keys(sessionStorage).find(key => key.startsWith("tftnotes:owner-page:") && key.includes(":edit:update:"));
      const value = sessionStorage.getItem(current);
      const old = current.split(":").slice(0, 3).join(":") + current.slice(current.indexOf(":update:"));
      sessionStorage.setItem(old, value);
      sessionStorage.removeItem(current);
      return { key: old, value };
    });
    await owner.reload();
    await bar.getByRole("button", { name: "找回本标签页旧草稿" }).click();
    await owner.getByRole("heading", { name: local, exact: true }).waitFor();
    assert.equal(await owner.evaluate(key => sessionStorage.getItem(key), legacy.key), null);
    await owner.reload();
    await bar.getByRole("status").filter({ hasText: /已找回.*未保存/ }).waitFor();

    await goto(member, "/updates");
    await member.evaluate(({ key, value }) => sessionStorage.setItem(key, value), legacy);
    await member.getByRole("button", { name: "预览草稿", exact: true }).click();
    await member.getByRole("heading", { name: title, exact: true }).waitFor();
    assert.equal(await member.getByRole("button", { name: /编辑公告|返回编辑|放弃|保存草稿|发布公告|找回本标签页/ }).count(), 0);
    await editBar(member).getByRole("button", { name: "历史", exact: true }).click();
    const history = member.getByRole("region", { name: "编辑历史" });
    await history.getByRole("button", { name: /站主.*草稿/ }).first().click();
    assert.equal(await history.getByRole("button", { name: "恢复为草稿" }).count(), 0);
    assert.equal(await member.evaluate(key => sessionStorage.getItem(key), legacy.key), legacy.value);
  });
});
