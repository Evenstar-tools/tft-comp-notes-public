import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { asheBoards, guideTitle, openEditorPublish, openManagedGuide, prepareEditorGuide, publishEditorGuide, seedBoard } from "./support/boards.mjs";
import { api, goto, manageTabs, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("网页攻略：编辑器校验与发布、短链和 UUID、战绩三态、更新保留其他棋盘", async t => {
  await withSite(t, "web-guide", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const main = await seedBoard(owner);
    const guest = await site.newPage("guest");
    const item = main.pieces.find(piece => piece.items.length).items[0];
    const inPublicEquipment = async () => {
      const response = await guest.request.get("/api/item-guide-uses/" + item);
      assert.equal(response.status(), 200);
      const result = await response.json();
      const uses = result.uses ?? JSON.parse(gunzipSync(Buffer.from(result.packed, "base64")));
      return uses.some(row => row.teamId === main.id);
    };
    assert.equal(await inPublicEquipment(), false);
    await goto(guest, "/?sort=latest");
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
    await check.getByText("已存攻略草稿，尚未发布").waitFor();
    assert.equal(await submit.isDisabled(), true);
    assert.equal(await dialog.getByRole("link", { name: "打开攻略" }).count(), 0);
    await dialog.getByRole("button", { name: /^安妮：不标/ }).click();
    await dialog.getByRole("button", { name: /^安妮：主C/ }).click();
    const actions = [];
    function recordAction(request) {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/web-guides")
        actions.push(request.postDataJSON().action);
    }
    owner.on("request", recordAction);
    const path = await publishEditorGuide(dialog);
    owner.off("request", recordAction);
    assert.deepEqual(actions, ["save", "publish"], "确认已核对的草稿时不重复保存");

    assert.equal(await inPublicEquipment(), true, "新发布的棋盘立即进入装备列表");
    for (const team of ["lv6", main.id]) {
      await goto(guest, path + "?team=" + team);
      await guest.getByRole("heading", { name: guideTitle, exact: true }).waitFor();
      await guest.locator(`[data-guide-team-id="${main.id}"]`).waitFor();
    }
    await goto(guest, "/?sort=latest");
    const latestCard = guest.locator(".guide-result-main").first();
    assert.equal(await latestCard.getAttribute("data-home-board"), main.id);
    assert.equal(await latestCard.locator(".guide-new-branch").count(), 0);

    await owner.route("**/api/teams", route => route.fulfill({ status: 200, contentType: "text/html", body: "library unavailable" }));
    const form = await openManagedGuide(owner);
    await form.getByText("当前版本已上线").waitFor();
    const publishGuide = form.getByRole("button", { name: "发布上线" });
    assert.equal(await publishGuide.count(), 0);
    const aliases = form.getByLabel("搜索外号");
    const savedName = await aliases.inputValue();
    await aliases.fill("临时测试");
    await aliases.fill(savedName);
    assert.equal(await form.getByRole("button", { name: "保存并检查" }).count(), 0);
    await form.getByRole("button", { name: "重试阵容库" }).waitFor();
    await owner.unroute("**/api/teams");
    await form.getByRole("button", { name: "重试阵容库" }).click();
    await form.getByLabel("搜索阵容库").fill("寒冰");
    await form.getByLabel("加入棋盘").selectOption(variant.id);
    const extra = form.locator(".web-guide-board").filter({ hasText: variant.name });
    await extra.getByLabel("艾希 的角色").selectOption("carry");
    await extra.getByLabel("安妮 的角色").selectOption("tank");
    await extra.getByLabel("璐璐 的角色").selectOption("second");
    const daily = extra.getByRole("checkbox", { name: "每日战绩" });
    await daily.uncheck();
    await manageTabs(owner).getByRole("button", { name: "发布历史" }).click();
    assert.equal(await form.isVisible(), false);
    await manageTabs(owner).getByRole("button", { name: "网页攻略", exact: true }).click();
    await extra.waitFor();
    assert.equal(await daily.isChecked(), false);
    assert.equal(await publishGuide.count(), 0);
    let saves = 0;
    let failList = true;
    await owner.route("**/api/web-guides", async route => {
      if (route.request().method() === "POST") saves++;
      else if (saves && failList) {
        failList = false;
        return route.fulfill({ status: 200, contentType: "text/html", body: "list unavailable" });
      }
      await route.continue();
    });
    await form.getByRole("button", { name: "保存并检查" }).click();
    await form.getByRole("status").filter({ hasText: "已提交，等待核对" }).waitFor();
    assert.equal(await aliases.isDisabled(), true);
    assert.equal(await form.getByRole("button", { name: "保存并检查" }).count(), 0);
    await form.getByRole("button", { name: "重新读取" }).click();
    await form.getByRole("status").filter({ hasText: "已保存" }).waitFor();
    await owner.unroute("**/api/web-guides");
    assert.equal(saves, 1);
    const confirm = form.getByRole("checkbox", { name: "已逐条核对上面的提示，按现状发布" });
    if (await confirm.isVisible()) await confirm.check();
    await publishGuide.click();
    await form.getByText("当前版本已上线").waitFor();
    assert.equal(await publishGuide.count(), 0);
    assert.equal(await form.getByRole("link", { name: "编辑攻略正文 ↗" }).getAttribute("href"), path + "?ownerEdit=1");
    await form.getByRole("button", { name: /返回列表/ }).click();
    await owner.getByRole("button", { name: "从阵容库新建攻略" }).waitFor();
    assert.equal(await owner.getByRole("group", { name: "网页攻略状态" }).count(), 0);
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
    await update.getByText("其余 1 张棋盘沿用已存版本").waitFor();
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

    const entry = (await api(owner, "/api/web-guides")).guides.find(guide => guide.slug === slug);
    const { revision, updatedAt, publicationId } = entry;
    await api(owner, "/api/web-guides", { method: "POST", data: { action: "unpublish", slug, revision, updatedAt, publicationId } });
    assert.equal(await inPublicEquipment(), false, "撤下后装备列表不可继续命中旧盘");
    await goto(guest, "/?sort=latest");
    await guest.locator(".guide-result-main").first().waitFor();
    assert.equal(await guest.locator(`[data-home-board="${variant.id}"]`).count(), 0);
    const removed = await guest.request.get(path + "?team=lv8");
    assert.equal(removed.status(), 404);
  });
});
