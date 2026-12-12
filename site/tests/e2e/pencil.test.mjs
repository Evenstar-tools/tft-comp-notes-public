import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuide, openEditorPublish, publishEditorGuide } from "./support/boards.mjs";
import { assertNoHorizontalOverflow, editBar, goto, mobile, openGuideCopy, openPencil, saveGuideCopy, signIn } from "./support/browser.mjs";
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
    assert.equal(await guest.getByRole("button", { name: "编辑本页" }).count(), 0);
    await editBar(savedOwner).getByRole("button", { name: "发布", exact: true }).click();
    const review = savedOwner.getByRole("dialog");
    await review.getByText(copy, { exact: true }).waitFor();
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
    await goto(guest, "/");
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
    await goto(guest, "/");
    await mark(guest, initialTier).waitFor();

    const phone = await site.newPage("owner-mobile", { viewport: mobile, hasTouch: true });
    await signIn(phone);
    await openPencil(phone, "/");
    await mark(phone, "S").waitFor();
    await button(phone).tap();
    await assertNoHorizontalOverflow(phone);
    await menu(phone).getByRole("button", { name: "无评级", exact: true }).tap();
    await mark(phone, "S").waitFor({ state: "hidden" });
    await button(phone).tap();
    assert.equal(await menu(phone).getByRole("button", { name: "无评级", exact: true }).getAttribute("aria-pressed"), "true");
    await menu(phone).getByRole("button", { name: "S+", exact: true }).tap();
    await mark(phone, "S+").waitFor();
    await editBar(phone).getByRole("button", { name: "发布", exact: true }).click();
    await phone.getByRole("dialog").getByRole("button", { name: "发布到公开站", exact: true }).click();
    await editBar(phone).getByRole("status").filter({ hasText: "已发布" }).waitFor();

    await goto(guest, "/");
    await mark(guest, "S+").waitFor();
    assert.equal(await button(guest).count(), 0);
  });
});
