import assert from "node:assert/strict";
import { test } from "node:test";
import { asheBoards, guideTitle, openEditorPublish, openManagedGuide, prepareEditorGuide, publishEditorGuide, seedBoard } from "./support/boards.mjs";
import { api, goto, manageTabs, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("网页攻略：编辑器校验与发布、短链和 UUID、战绩三态、更新保留其他棋盘", async t => {
  await withSite(t, "web-guide", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const main = await seedBoard(owner);
    const variant = await seedBoard(owner, asheBoards[1], { name: "演示八级四主宰" });
    const dialog = await openEditorPublish(owner, main.id);
    await prepareEditorGuide(dialog);

    // A missing tank must block publication. Restore the role to finish the same flow.
    await dialog.getByRole("button", { name: /^安妮：主坦/ }).click();
    await dialog.getByRole("button", { name: /^安妮：副C/ }).click();
    const submit = dialog.getByRole("button", { name: "发布", exact: true });
    await submit.click();
    const check = dialog.getByRole("region", { name: "发布前检查" });
    await check.getByText(/主坦/).first().waitFor();
    assert.equal(await submit.isDisabled(), true);
    assert.equal(await dialog.getByRole("link", { name: "打开攻略" }).count(), 0);
    await dialog.getByRole("button", { name: /^安妮：不标/ }).click();
    await dialog.getByRole("button", { name: /^安妮：主C/ }).click();
    const path = await publishEditorGuide(dialog);

    const guest = await site.newPage("guest");
    for (const team of ["lv6", main.id]) {
      await goto(guest, path + "?team=" + team);
      await guest.getByRole("heading", { name: guideTitle, exact: true }).waitFor();
      await guest.locator(`[data-guide-team-id="${main.id}"]`).waitFor();
    }
    await goto(guest, "/?sort=latest");
    const latestCard = guest.locator(".guide-result-main").first();
    assert.equal(await latestCard.getAttribute("data-home-board"), main.id);
    assert.equal(await latestCard.locator(".guide-new-branch").count(), 0);

    const form = await openManagedGuide(owner);
    await form.getByLabel("搜索阵容库").fill("寒冰");
    await form.getByLabel("加入棋盘").selectOption(variant.id);
    const extra = form.locator(".web-guide-board").filter({ hasText: variant.name });
    await extra.getByLabel("艾希 的角色").selectOption("carry");
    await extra.getByLabel("安妮 的角色").selectOption("tank");
    await extra.getByLabel("璐璐 的角色").selectOption("second");
    const daily = extra.getByRole("checkbox", { name: "每日战绩" });
    await daily.uncheck();
    await manageTabs(owner).getByRole("button", { name: /网页草稿/ }).click();
    assert.equal(await form.isVisible(), false);
    await manageTabs(owner).getByRole("button", { name: "网页攻略", exact: true }).click();
    await extra.waitFor();
    assert.equal(await daily.isChecked(), false);
    assert.equal(await form.getByRole("button", { name: "发布上线" }).isDisabled(), true);
    await form.getByRole("button", { name: "保存并检查" }).click();
    await form.getByRole("status").filter({ hasText: "已保存" }).waitFor();
    const confirm = form.getByRole("checkbox", { name: "已逐条核对上面的提示，按现状发布" });
    if (await confirm.isVisible()) await confirm.check();
    await form.getByRole("button", { name: "发布上线" }).click();
    await form.getByRole("link", { name: "打开攻略" }).waitFor();
    await form.getByRole("button", { name: /返回列表/ }).click();
    const listed = owner.getByRole("list", { name: "每张棋盘的战绩" });
    await listed.getByTitle(main.name).getByText("等待首次统计").waitFor();
    await listed.getByTitle(variant.name).getByText("未接入战绩").waitFor();

    // Use a board with a real fixed record from the build for the third chip state.
    // Leave this copy as a draft since the same board ID already has a repository guide.
    const sampled = await seedBoard(owner, asheBoards[0], { id: asheBoards[0].id, name: "已有统计的棋盘" });
    await api(owner, "/api/web-guides", { method: "POST", data: {
      action: "save", revision: null, guide: {
        slug: "e2e-board-with-stats", title: "已有统计的攻略草稿", category: "慢搜阵容", playstyle: "慢搜",
        summary: "艾希装备顺、能稳住血量时，六级追三星。", tips: [],
        boards: [{ teamId: sampled.id, carry: ["ashe"], tank: ["annie"], second: ["lulu"] }],
        primaryTeamId: sampled.id,
      },
    } });
    await goto(owner, "/manage?tab=guides");
    await owner.getByTitle(sampled.name).getByText(/(?:均名 [\d.]+|样本不足) · [\d.K]+ 场/).waitFor();

    const slug = path.split("/").at(-1);
    const draftPath = "/api/web-guides?slug=" + slug;
    const before = (await api(owner, draftPath)).draft;
    const libraryVariant = { ...variant, notes: "尚未发布的八级盘改动。" };
    await api(owner, "/api/teams", { method: "PUT", data: libraryVariant });
    const { teams } = await api(owner, "/api/teams");
    const libraryMain = teams.find(team => team.id === main.id);
    const updatedNotes = "六级保留经济追三星艾希，连败血低时先搜两星稳住。";
    await api(owner, "/api/teams", { method: "PUT", data: { ...libraryMain, notes: updatedNotes } });

    const update = await openEditorPublish(owner, main.id, true);
    assert.equal(await publishEditorGuide(update, true), path);
    const after = (await api(owner, draftPath)).draft;
    assert.equal(after.primaryTeamId, main.id);
    assert.equal(after.boards.length, 2);
    assert.equal(after.boards.find(board => board.team.id === main.id).team.notes, updatedNotes);
    assert.deepEqual(after.boards.find(board => board.team.id === variant.id), before.boards.find(board => board.team.id === variant.id));
    await goto(guest, path + "?team=lv8");
    await guest.locator(`[data-guide-team-id="${variant.id}"]`).waitFor();
    await goto(guest, "/?sort=latest");
    assert.equal(await latestCard.getAttribute("data-home-board"), variant.id);
    await latestCard.getByText("新变阵", { exact: true }).waitFor();
  });
});
