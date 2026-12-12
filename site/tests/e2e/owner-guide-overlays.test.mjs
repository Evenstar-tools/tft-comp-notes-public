import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { api, assertNoHorizontalOverflow, editBar, goto, inviteAndJoin, mobile, openPencil, signIn } from "./support/browser.mjs";
import { createGuide } from "./support/boards.mjs";
import { withSite } from "./support/server.mjs";

const path = "/guides/true-damage-akali?team=lv9";
const target = { sectionId: "true-damage-akali", teamId: "bace6643-9e7b-4b21-9ceb-36e58a535ee4" };
const editApi = `/api/owner/content?section=${target.sectionId}&team=${target.teamId}`;
const artifacts = process.env.TFT_OWNER_GUIDE_SCREENSHOTS;
const stageName = "真伤留牌";

async function capture(page, mode, name) {
  if (!artifacts) return;
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: join(artifacts, mode + "-" + name + ".png") });
}

async function assertDrawerFits(drawer) {
  const { width, content } = await drawer.locator(".owner-page-fields").evaluate(element => ({
    width: element.clientWidth, content: element.scrollWidth,
  }));
  assert.ok(content <= width, `抽屉内容横向溢出 ${content}/${width}`);
}

async function publish(page) {
  await editBar(page).getByRole("button", { name: "发布", exact: true }).click();
  const review = page.getByRole("dialog", { name: "确认发布" });
  await review.waitFor();
  const submit = review.getByRole("button", { name: "发布到公开站" });
  const warnings = await review.getByRole("checkbox").all();
  if (warnings.length) {
    await submit.click();
    assert.equal(await review.isVisible(), true);
    for (const warning of warnings) await warning.check();
  }
  await submit.click();
  await editBar(page).getByRole("status").filter({ hasText: "已发布" }).waitFor();
}

test("赛娜设为主线经过预览发布，游客默认盘、旧直链、搜索和恢复一致", async t => {
  await withSite(t, "guide-primary", async site => {
    const guidePath = "/guides/true-damage-senna";
    const oldPath = guidePath + "?team=lv7";
    const originalId = "cfd4c9e6-f92d-4fd6-819b-486ec2461c03";
    const promotedId = "bbba1636-14ed-42cf-85fd-7d5b02ceca7f";
    const target = { sectionId: "true-damage-senna", teamId: originalId };
    const editorApi = `/api/owner/content?section=${target.sectionId}&team=${target.teamId}`;
    const board = (page, id) => page.locator(`[data-guide-team-id="${id}"]`);
    const owner = await site.newPage("owner");
    const guest = await site.newPage("guest", { viewport: mobile, isMobile: true, hasTouch: true });
    await signIn(owner);
    await goto(guest, guidePath);
    const initialBoard = await guest.locator("[data-guide-team-id]").getAttribute("data-guide-team-id");
    await openPencil(owner, oldPath);
    const original = await api(owner, editorApi);
    const invalidStage = "2fb69b33-383b-428d-ab44-c370b784a0ea";
    await api(owner, "/api/owner/content", { method: "PUT", status: 400, data: {
      target, revision: original.revision, baseVersion: original.baseVersion,
      fields: { ...original.published, primaryTeamId: invalidStage }, publish: false,
    } });
    const { member } = await inviteAndJoin(site, owner, "editor", "line-guide-member", "阵容编辑员", "编辑");
    await openPencil(member, oldPath);
    assert.equal(await member.getByRole("button", { name: /^设为主线/ }).count(), 0);
    await api(member, "/api/owner/content", { method: "PUT", status: 403, data: {
      target, revision: original.revision, baseVersion: original.baseVersion,
      fields: { ...original.published, primaryTeamId: promotedId }, publish: false,
    } });
    await openPencil(owner, oldPath);
    await owner.getByRole("navigation", { name: "同套变种" }).getByRole("button", { name: /^设为主线.*(?:心钢|心之钢)/ }).click();
    await editBar(owner).getByRole("button", { name: "保存草稿", exact: true }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "云端草稿" }).waitFor();
    assert.equal((await api(owner, editorApi)).draft.primaryTeamId, promotedId);
    await editBar(owner).getByRole("button", { name: "预览草稿" }).click();
    await board(owner, promotedId).waitFor();
    await editBar(owner).getByRole("button", { name: "返回编辑" }).click();
    await goto(guest, guidePath);
    await board(guest, initialBoard).waitFor();
    await publish(owner);
    const exported = await api(owner, "/api/owner/export");
    assert.deepEqual(exported.content.guideOverlays.find(row => row.sectionId === target.sectionId).primaryTeamId,
      { source: originalId, content: promotedId, conflict: false, effective: promotedId });
    await goto(guest, guidePath);
    await board(guest, promotedId).waitFor();
    await assertNoHorizontalOverflow(guest);
    await goto(guest, oldPath);
    await board(guest, originalId).waitFor();
    const search = query => api(guest, "/api/search?q=" + encodeURIComponent(query));
    assert.ok((await search("真伤制作人赛娜")).groups.flatMap(group => group.hits)
      .some(hit => hit.href === guidePath + "?team=lv8-heartsteel"));
    assert.ok((await search("三真伤爵士")).groups.flatMap(group => group.hits)
      .some(hit => hit.href === guidePath + "?team=lv7-jazz"));
    await goto(guest, "/?sort=category");
    await guest.locator("#guide-card-true-damage-senna a[data-home-board='" + promotedId + "']").waitFor();

    await editBar(owner).locator("summary").click();
    await editBar(owner).getByRole("button", { name: "历史", exact: true }).click();
    const history = owner.getByRole("region", { name: "编辑历史" });
    await history.getByRole("button", { name: /变更前公开版/ }).click();
    await history.getByRole("button", { name: "恢复为草稿" }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "已恢复为草稿" }).waitFor();
    await owner.getByRole("dialog").getByRole("button", { name: "关闭编辑面板" }).click();
    await publish(owner);
    await goto(guest, guidePath);
    await board(guest, initialBoard).waitFor();
  });
});

test("真伤攻略：解锁组别、过渡盘、游客直链、导出及历史恢复", async t => {
  await withSite(t, "guide-overlays", async site => {
    t.diagnostic("隔离生产预览 " + site.origin);
    const owner = await site.newPage("owner");
    await signIn(owner);
    await openPencil(owner, path);
    const original = await api(owner, editApi);
    await api(owner, "/api/owner/content", { method: "PUT", status: 400, data: {
      target, revision: original.revision, baseVersion: original.baseVersion,
      fields: { ...original.published, stageBoards: [] }, publish: false,
    } });
    const selectUnlock = owner.getByRole("button", { name: "编辑解锁组别", exact: true });
    await selectUnlock.click();
    const unlock = owner.getByRole("dialog", { name: "编辑解锁组别" });
    await unlock.getByLabel("合奏组", { exact: true }).selectOption("5");
    await unlock.getByRole("button", { name: "从合奏组合插入" }).click();
    const added = unlock.getByRole("button", { name: /^合奏第 5 组/ }).first();
    await added.getByText(/还缺.*非唯一羁绊/).waitFor();
    await assertDrawerFits(unlock);
    await capture(owner, "desktop", "01-unlock-edit");
    await unlock.getByRole("button", { name: "按规划器补全" }).click();
    await added.getByText(/满足.*非唯一羁绊/).waitFor();
    await capture(owner, "desktop", "02-validation");
    await unlock.getByRole("button", { name: "保存草稿" }).click();
    await unlock.getByRole("status").filter({ hasText: "云端草稿" }).waitFor();
    await unlock.getByRole("button", { name: "关闭编辑面板" }).click();

    await owner.getByRole("button", { name: "新增过渡盘", exact: true }).click();
    const stage = owner.getByRole("dialog", { name: "编辑过渡盘" });
    await stage.getByLabel("新增过渡盘人口").selectOption("7");
    await capture(owner, "desktop", "03a-stage-setup");
    await stage.getByRole("button", { name: "开始摆盘" }).click();
    await stage.getByLabel("盘名", { exact: true }).fill(stageName);
    await stage.getByRole("button", { name: /第.*格 蒙多医生/ }).click();
    await stage.getByRole("button", { name: "3 星", exact: true }).click();
    assert.equal(await stage.getByRole("checkbox", { name: "接入每日战绩" }).isChecked(), false);
    await assertDrawerFits(stage);
    await capture(owner, "desktop", "03-stage-board");
    await stage.getByRole("button", { name: "应用到本页" }).click();
    await stage.getByRole("button", { name: "保存草稿" }).click();
    await stage.getByRole("status").filter({ hasText: "云端草稿" }).waitFor();
    await stage.getByRole("button", { name: "关闭编辑面板" }).click();
    const guest = await site.newPage("guest");
    await goto(guest, path);
    assert.equal(await guest.getByRole("list", { name: "合奏第 5 组" }).count(), 0);
    await publish(owner);
    const exported = await api(owner, "/api/owner/export");
    const saved = exported.content.guideOverlays.find(entry => entry.sectionId === target.sectionId);
    const [board] = saved.stages;
    assert.equal(board.parentTeamId, target.teamId);
    assert.equal(board.slug, "lv7");
    assert.equal(board.effective.stats, false);
    assert.equal(board.effective.team.pieces.find(piece => piece.unitId === "dr-mundo").stars, 3);
    assert.ok(saved.unlockExample.effective.lineups.some(row => row.label === "合奏第 5 组" && row.unitIds.length === 9));
    await goto(guest, path);
    const publishedLineup = guest.getByRole("list", { name: "合奏第 5 组" });
    await publishedLineup.waitFor();
    assert.equal(await publishedLineup.getByRole("img").count(), 9);
    await guest.getByRole("button", { name: /真伤留牌/ }).waitFor();
    await capture(guest, "desktop", "04-public-result");
    await goto(guest, "/guides/true-damage-akali?team=" + board.slug);
    await guest.locator(`[data-guide-team-id="${board.teamId}"]`).waitFor();

    const small = await site.newPage("mobile-owner", { viewport: mobile, isMobile: true, hasTouch: true });
    await signIn(small);
    await openPencil(small, path);
    await small.getByRole("button", { name: "编辑解锁组别", exact: true }).click();
    const smallUnlock = small.getByRole("dialog", { name: "编辑解锁组别" });
    await smallUnlock.getByRole("button", { name: /^合奏第 5 组/ }).first().click();
    await assertDrawerFits(smallUnlock);
    await capture(small, "mobile", "01-unlock-edit");
    await smallUnlock.getByLabel("合奏组", { exact: true }).selectOption("1");
    await smallUnlock.getByRole("button", { name: "从合奏组合插入" }).click();
    await smallUnlock.getByRole("button", { name: /^合奏第 1 组/ }).first().getByText(/还缺/).waitFor();
    await capture(small, "mobile", "02-validation");
    await smallUnlock.getByRole("button", { name: "关闭编辑面板" }).click();
    await small.getByRole("button", { name: "新增过渡盘", exact: true }).click();
    const smallStage = small.getByRole("dialog", { name: "编辑过渡盘" });
    await smallStage.getByLabel("新增过渡盘人口").waitFor();
    await capture(small, "mobile", "03a-stage-setup");
    await smallStage.getByRole("button", { name: "开始摆盘" }).click();
    await assertDrawerFits(smallStage);
    await capture(small, "mobile", "03-stage-board");
    const mobileGuest = await site.newPage("mobile-guest", { viewport: mobile, isMobile: true, hasTouch: true });
    await goto(mobileGuest, path);
    await assertNoHorizontalOverflow(mobileGuest);
    await mobileGuest.getByRole("list", { name: "合奏第 5 组" }).waitFor();
    await mobileGuest.getByRole("button", { name: /真伤留牌/ }).scrollIntoViewIfNeeded();
    await capture(mobileGuest, "mobile", "04a-public-stage");
    await mobileGuest.getByRole("list", { name: "合奏第 5 组" }).scrollIntoViewIfNeeded();
    await capture(mobileGuest, "mobile", "04-public-result");

    await editBar(owner).locator("summary").click();
    await editBar(owner).getByRole("button", { name: "历史", exact: true }).click();
    const history = owner.getByRole("region", { name: "编辑历史" });
    await history.getByRole("button", { name: /变更前公开版/ }).click();
    await history.getByRole("button", { name: "恢复为草稿" }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "已恢复为草稿" }).waitFor();
    await owner.getByRole("dialog").getByRole("button", { name: "关闭编辑面板" }).click();
    await goto(guest, path);
    await guest.getByRole("list", { name: "合奏第 5 组" }).waitFor();
    await publish(owner);
    await goto(guest, path);
    assert.equal(await guest.getByRole("list", { name: "合奏第 5 组" }).count(), 0);
    assert.equal(await guest.getByRole("button", { name: /真伤留牌/ }).count(), 0);
  });
});

test("网页攻略：发布身份可添加组别与过渡盘，数据查询登记和移除", async t => {
  await withSite(t, "web-guide-overlays", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const { path, board } = await createGuide(owner);
    const { member } = await inviteAndJoin(site, owner, "publisher", "overlay-publisher", "攻略发布者", "发布");
    await openPencil(member, path);
    await member.getByRole("button", { name: "编辑解锁组别", exact: true }).click();
    const unlock = member.getByRole("dialog", { name: "编辑解锁组别" });
    await unlock.getByRole("button", { name: "新建解锁示例" }).click();
    await unlock.getByLabel("合奏组", { exact: true }).selectOption("5");
    await unlock.getByRole("button", { name: "从合奏组合插入" }).click();
    await unlock.getByRole("button", { name: "删除第 1 组" }).click();
    await unlock.getByRole("button", { name: "关闭编辑面板" }).click();
    await member.getByRole("button", { name: "新增过渡盘", exact: true }).click();
    const stage = member.getByRole("dialog", { name: "编辑过渡盘" });
    await stage.getByLabel("新增过渡盘人口").selectOption(String(board.pieces.length));
    await stage.getByRole("button", { name: "开始摆盘" }).click();
    await stage.getByLabel("盘名", { exact: true }).fill("网页攻略过渡");
    await stage.getByRole("checkbox", { name: "接入每日战绩" }).check();
    await stage.getByRole("button", { name: "应用到本页" }).click();
    await stage.getByRole("button", { name: "关闭编辑面板" }).click();
    await publish(member);
    const exportData = await api(member, "/api/owner/export");
    const sectionId = path.split("/").at(-1);
    assert.ok(exportData.webGuides.some(guide => guide.id === sectionId));
    const [stageEdit] = exportData.content.guideOverlays.find(guide => guide.sectionId === sectionId).stages;
    const query = await api(member, "/api/guides/board-query");
    assert.ok(query.boards.some(board => board.teamId === stageEdit.teamId && board.webGuide));
    const guest = await site.newPage("guest");
    await goto(guest, path);
    await guest.getByRole("list", { name: "合奏第 5 组" }).waitFor();
    await member.getByRole("button", { name: "管理过渡盘", exact: true }).click();
    await stage.getByRole("button", { name: /级 · 网页攻略过渡/ }).click();
    await stage.getByLabel("盘名", { exact: true }).fill("网页攻略过渡改名");
    await stage.getByRole("button", { name: "应用到本页" }).click();
    await stage.getByRole("button", { name: "关闭编辑面板" }).click();
    await publish(member);
    const latest = await api(member, "/api/owner/export");
    const [renamed] = latest.content.guideOverlays.find(guide => guide.sectionId === sectionId).stages;
    assert.equal(renamed.teamId, stageEdit.teamId);
    assert.equal(renamed.slug, stageEdit.slug);
    await member.getByRole("button", { name: "管理过渡盘", exact: true }).click();
    await stage.getByRole("button", { name: /^移除过渡盘 .*网页攻略过渡/ }).click();
    await stage.getByRole("button", { name: "关闭编辑面板" }).click();
    await publish(member);
    assert.ok(!(await api(member, "/api/guides/board-query")).boards.some(board => board.teamId === stageEdit.teamId));
  });
});
