import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { api, assertNoHorizontalOverflow, goto, mobile, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

const name = "端到端阵容";
const variant = name + " · 变种";
const desktop = { width: 1440, height: 900 };
const cell = (page, position) => page.locator(`[data-board-slot="${position}"]`);
const shelf = page => page.getByRole("region", { name: "英雄选择" });
const stages = page => page.getByRole("group", { name: "棋盘阶段" });
const beachPop = (page, count) => page.getByRole("button", { name: "海之歌", exact: true })
  .and(page.locator(`[aria-description^="当前${count}个，"]`));

async function selectStage(page, label) {
  const button = stages(page).getByRole("button", { name: label, exact: true });
  await button.click();
  await button.and(page.locator('[aria-pressed="true"]')).waitFor();
}

async function expectCell(page, position, label) {
  await cell(page, position).and(page.getByRole("button", { name: label })).waitFor();
}

async function openSaved(page, title) {
  const library = page.getByRole("button", { name: "我的阵容", exact: true });
  await library.click();
  await page.getByRole("button").filter({ has: page.getByText(title, { exact: true }) }).click();
  await page.getByLabel("阵容名称", { exact: true }).filter({ visible: true }).and(page.locator(`[value="${title}"]`)).waitFor();
}

async function capture(page, viewport) {
  const phase = process.env.TFT_EDITOR_SCREENSHOT_PHASE;
  if (!phase) return;
  assert.ok(["before", "after"].includes(phase));
  const directory = new URL("../../test-results/e2e/split/", import.meta.url);
  await mkdir(directory, { recursive: true });
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    document.activeElement?.blur();
    window.scrollTo(0, 0);
    await document.fonts.ready;
  });
  await page.screenshot({ path: fileURLToPath(new URL(`${phase}-${viewport.width}x${viewport.height}.png`, directory)), animations: "disabled" });
}

test("编辑器：选棋、站位、配装、羁绊、快捷键、阶段与变种、本机保存和响应式布局", async t => {
  await withSite(t, "editor", async site => {
    const page = await site.newPage("guest", { viewport: desktop });
    await goto(page, "/editor");
    await page.getByRole("heading", { name: "阵容构建器" }).waitFor();
    const teamName = page.getByRole("textbox", { name: "阵容名称" });
    await teamName.fill(name);

    await shelf(page).getByRole("button", { name: /^艾希，.*加入阵容$/ }).click();
    await expectCell(page, 0, /艾希 1星/);
    const traits = page.getByRole("list", { name: "羁绊计数" });
    await beachPop(traits, 1).waitFor();
    await cell(page, 8).click();
    await expectCell(page, 0, /空位/);
    await expectCell(page, 8, /艾希 1星/);
    await page.keyboard.press("Control+z");
    await expectCell(page, 0, /艾希 1星/);
    await page.keyboard.press("Control+Shift+z");
    await expectCell(page, 8, /艾希 1星/);

    const piece = page.getByRole("region", { name: "棋盘上的棋子" });
    await piece.getByRole("button", { name: "2 星", exact: true }).click();
    await expectCell(page, 8, /艾希 2星/);
    await piece.getByLabel("搜索装备").fill("反曲之弓");
    await piece.getByRole("button", { name: "反曲之弓", exact: true }).click();
    await expectCell(page, 8, /艾希 2星 装备：反曲之弓/);
    await cell(page, 8).click();
    await cell(page, 8).and(page.locator('[data-trait-focus="related"]')).waitFor();
    await beachPop(traits.locator('[data-trait-focus="related"]'), 1).waitFor();
    await page.keyboard.press("3");
    await expectCell(page, 8, /艾希 3星 装备：反曲之弓/);

    await shelf(page).getByRole("button", { name: /^塔里克，.*加入阵容$/ }).click();
    await expectCell(page, 0, /塔里克 1星/);
    await beachPop(traits, 2).waitFor();
    await page.keyboard.press("Delete");
    await expectCell(page, 0, /空位/);
    await beachPop(traits, 1).waitFor();

    await shelf(page).getByRole("button", { name: "羁绊网", exact: true }).click();
    const grid = shelf(page).getByRole("region", { name: /羁绊网，可横向/ });
    await grid.getByRole("button", { name: /^艾希，.*最高3星$/ }).click();
    await grid.locator("th[scope=row].is-active").getByRole("button", { name: "海之歌羁绊资料" }).waitFor();
    await grid.locator("th[scope=col].is-active").getByRole("button", { name: "迅击鼓手羁绊资料" }).waitFor();
    await grid.locator("td.in-band.is-intersection").getByRole("button", { name: /^艾希，/ }).waitFor();
    await shelf(page).getByRole("button", { name: "列表", exact: true }).click();

    await selectStage(page, "前期");
    await expectCell(page, 8, /空位/);
    await shelf(page).getByRole("button", { name: /^安妮，.*加入阵容$/ }).click();
    await expectCell(page, 0, /安妮 1星/);
    await selectStage(page, "中期");
    await expectCell(page, 0, /空位/);
    await shelf(page).getByRole("button", { name: /^璐璐，.*加入阵容$/ }).click();
    await expectCell(page, 0, /璐璐 1星/);
    await selectStage(page, "后期");
    await expectCell(page, 8, /艾希 3星 装备：反曲之弓/);
    await page.keyboard.press("Control+s");
    await page.locator(".save-state.is-saved").waitFor();

    await page.getByRole("button", { name: "我的阵容", exact: true }).click();
    await page.getByRole("button", { name: "复制为变种" }).click();
    assert.equal(await teamName.inputValue(), variant);
    await shelf(page).getByRole("button", { name: /^安妮，.*加入阵容$/ }).click();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.locator(".save-state.is-saved").waitFor();

    await page.reload();
    await openSaved(page, variant);
    await expectCell(page, 0, /安妮 1星/);
    await expectCell(page, 8, /艾希 3星 装备：反曲之弓/);
    await openSaved(page, name);
    await expectCell(page, 0, /空位/);
    await selectStage(page, "前期");
    await expectCell(page, 0, /安妮 1星/);
    await selectStage(page, "中期");
    await expectCell(page, 0, /璐璐 1星/);
    await selectStage(page, "后期");
    await expectCell(page, 8, /艾希 3星 装备：反曲之弓/);

    await assertNoHorizontalOverflow(page, desktop.width);
    await capture(page, desktop);
    await page.setViewportSize(mobile);
    await assertNoHorizontalOverflow(page);
    await capture(page, mobile);
    await selectStage(page, "前期");
    await expectCell(page, 0, /安妮 1星/);
  });
});

test("编辑器：游客工作区与站主工作区的入口和操作权限", async t => {
  await withSite(t, "editor-access", async site => {
    const page = await site.newPage("guest");
    await goto(page, "/editor");
    await page.getByRole("button", { name: "我的阵容", exact: true }).waitFor();
    for (const name of ["阵容库", "飞书", "找转阵", "存云端副本", "发布成攻略"]) {
      assert.equal(await page.getByRole("button", { name, exact: true }).count(), 0, name);
    }
    await goto(page, "/editor/owner");
    await page.getByLabel(/口令$/).waitFor();
    assert.equal(await page.getByRole("heading", { name: "阵容构建器" }).count(), 0);

    await signIn(page);
    assert.equal((await api(page, "/api/session")).user.role, "owner");
    await goto(page, "/editor/owner");
    for (const name of ["阵容库", "飞书", "找转阵", "存云端副本", "发布成攻略"]) {
      await page.getByRole("button", { name, exact: true }).waitFor();
    }
    await shelf(page).getByRole("button", { name: /^艾希，.*加入阵容$/ }).click();
    assert.equal(await page.getByRole("button", { name: "发布成攻略", exact: true }).isEnabled(), true);
  });
});
