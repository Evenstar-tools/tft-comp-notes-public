import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuide, openEditorPublish, publishEditorGuide } from "./support/boards.mjs";
import { editBar, goto, openGuideCopy, openPencil, saveGuideCopy, signIn } from "./support/browser.mjs";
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
    await guest.getByRole("main").getByText(copy).waitFor();
    const update = await openEditorPublish(savedOwner, board.id, true);
    await update.getByText(/标题和正文已上线/).waitFor();
    assert.equal(await publishEditorGuide(update, true), path);
    await goto(guest, path);
    await guest.getByRole("main").getByText(copy).waitFor();
  });
});
