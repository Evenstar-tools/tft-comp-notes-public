import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuide, openManagedGuide } from "./support/boards.mjs";
import { api, editBar, goto, guidePath, inviteAndJoin, openGuideCopy, openPencil, saveGuideCopy, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

const pending = "当前构建没有「历史」入口（内容历史 PR #319），入口上线后自动运行";

test("攻略文案历史：两位编辑者、差异、恢复草稿、游客隔离和操作记录", async t => {
  await withSite(t, "guide-copy-history", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const { member } = await inviteAndJoin(site, owner, "publisher", "xiaoming", "小明", "发布");
    const guest = await site.newPage("guest");
    await goto(guest, guidePath);
    const original = await guest.getByRole("main").innerText();
    const ownerCopy = "前两件合出艾希输出装再进，六级卡利息追三。";
    const memberCopy = "璐璐有蓝霸符再进，血量低时六级搜稳。";
    await openPencil(owner, guidePath);
    await saveGuideCopy(owner, ownerCopy);
    await openPencil(member, guidePath);
    await saveGuideCopy(member, memberCopy);

    await openPencil(owner, guidePath);
    await editBar(owner).locator("summary").click();
    await editBar(owner).getByRole("button", { name: "历史", exact: true }).click();
    const history = owner.getByRole("region", { name: "编辑历史" });
    await history.getByRole("button", { name: /小明.*草稿/ }).waitFor();
    await history.getByRole("button", { name: /站主.*草稿/ }).click();
    const diff = history.locator(".content-history-diff");
    await diff.getByText(ownerCopy, { exact: true }).waitFor();
    await diff.getByText(memberCopy, { exact: true }).waitFor();
    // Member writes again while the owner's modal still shows the previous revision.
    const newest = "璐璐有蓝霸符再进，六级追三，连败先搜稳。";
    await saveGuideCopy(member, newest);
    await site.expectHttpError(owner, "/api/owner/content/history", "POST", 409,
      () => history.getByRole("button", { name: "恢复为草稿" }).click());
    await owner.getByRole("dialog").getByRole("button", { name: "读取最新版并比较" }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "已读取新版" }).waitFor();
    await editBar(owner).locator("summary").click();
    await editBar(owner).getByRole("button", { name: "历史", exact: true }).click();
    await history.getByRole("button", { name: /站主.*草稿/ }).click();
    await diff.getByText(newest, { exact: true }).waitFor();
    await history.getByRole("button", { name: "恢复为草稿" }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "已恢复为草稿" }).waitFor();
    if (await owner.getByRole("button", { name: "关闭编辑面板" }).isVisible()) {
      await owner.getByRole("button", { name: "关闭编辑面板" }).click();
    }
    const drawer = await openGuideCopy(owner);
    assert.equal(await drawer.getByLabel("全攻略进场说明").inputValue(), ownerCopy);
    await goto(guest, guidePath);
    assert.equal(await guest.getByRole("main").innerText(), original);

    const { entries } = await api(owner, "/api/audit");
    assert.ok(entries.some(entry => entry.actorName === "站主" && entry.action === "content.restore"));
    for (const actor of ["站主", "小明"]) {
      assert.ok(entries.some(entry => entry.actorName === actor && /草稿/.test(entry.summary)), actor);
    }
  });
});

test("网页攻略历史：发布管理保存、对比和恢复搜索外号", async t => {
  await withSite(t, "web-guide-history", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const original = "演示冰露";
    await createGuide(owner, { alias: original });
    const form = await openManagedGuide(owner);
    const history = form.getByRole("region", { name: "编辑历史" });
    const toggle = history.getByRole("button", { name: "历史", exact: true });
    if (!await toggle.count()) return t.skip(pending);

    const aliases = form.getByLabel("搜索外号");
    const next = "演示冰露新版";
    await aliases.fill(next);
    await form.getByRole("button", { name: "保存并检查" }).click();
    await form.getByRole("status").filter({ hasText: /已保存/ }).waitFor();
    await toggle.click();
    await history.getByRole("button", { name: /站主.*发布/ }).click();
    const diff = history.locator(".content-history-diff");
    await diff.getByText(original, { exact: true }).waitFor();
    await diff.getByText(next, { exact: true }).waitFor();
    await history.getByRole("button", { name: "恢复为草稿" }).click();
    await form.getByRole("status").filter({ hasText: "已恢复为草稿" }).waitFor();
    assert.equal(await aliases.inputValue(), original);
  });
});
