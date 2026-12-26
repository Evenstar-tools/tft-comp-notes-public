import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { api, assertNoHorizontalOverflow, goto, guidePath, mobile, signIn } from "./support/browser.mjs";
import { preview } from "./support/boards.mjs";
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

async function expectBlankEditor(page) {
  await page.locator(".editor-lock:enabled").waitFor();
  await expectCell(page, 0, /空位/);
  assert.equal(await page.locator('[data-board-slot][aria-label*="空位"]').count(), 28);
  assert.equal(await page.getByRole("textbox", { name: "阵容名称" }).inputValue(), "未命名阵容");
  assert.equal(await stages(page).locator("[aria-pressed=true]").getAttribute("aria-label"), "后期");
  assert.equal(await page.getByRole("button", { name: /恢复草稿|丢弃草稿|使用已存副本|核对同名副本/ }).count(), 0);
  assert.equal(await page.locator(".editor-guide-source").count(), 0);
}

async function expectNoDraftCache(page) {
  const keys = await page.evaluate(() => [localStorage, sessionStorage].flatMap(store =>
    Object.keys(store).filter(key =>
      /^tft-(editor-draft|player-editor-draft|s19-unsynced-team|owner-legacy-draft|guide-board-(transfer|source))-/.test(key))));
  assert.deepEqual(keys, []);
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
    await page.getByRole("heading", { name: "阵容编辑器" }).waitFor();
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
    await page.getByText(/拖动棋子看站位 · MetaTFT/).waitFor();
    const hints = page.locator(".position-hint");
    for (const [selector, expected] of [[".board-surface", 27], ["[data-board-item-index]", 0]]) {
      await cell(page, 8).locator(selector).hover();
      await page.mouse.down();
      await cell(page, 21).locator(".board-surface").hover({ force: true, steps: 5 });
      await page.locator(".board-drag-ghost").waitFor();
      if (expected) {
        await cell(page, 21).locator(".position-hint").waitFor();
        assert.match(await cell(page, 21).getAttribute("aria-label"), /站位率.*历史胜率/);
      }
      assert.equal(await hints.count(), expected);
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await hints.first().waitFor({ state: "detached" });
      await expectCell(page, 8, /艾希 2星 装备：反曲之弓/);
    }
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
    await expectBlankEditor(page);
    await openSaved(page, variant);
    await expectCell(page, 0, /安妮 1星/);
    await expectCell(page, 8, /艾希 3星 装备：反曲之弓/);
    // A pending switch locks shortcuts and keeps the matching board, even after saving.
    await teamName.fill("临时改名");
    await page.getByRole("button", { name: "我的阵容", exact: true }).click();
    await page.getByLabel("搜索阵容库").fill("璐璐");
    await page.getByRole("button").filter({ has: page.getByText(name, { exact: true }) }).click();
    const confirmSwitch = page.getByRole("button", { name: "保存当前并切换" });
    await confirmSwitch.waitFor();
    await page.keyboard.press("Control+z");
    assert.equal(await teamName.inputValue(), "临时改名");
    await confirmSwitch.click();
    await expectCell(page, 0, /璐璐 1星/);
    assert.equal(await stages(page).locator("[aria-pressed=true]").getAttribute("aria-label"), "中期");
    await selectStage(page, "后期");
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

test("本机阵容：备份还原定阵条件，双标签只更新阵容库列表，刷新不恢复草稿", async t => {
  await withSite(t, "editor-recovery", async site => {
    const first = await site.newPage("guest");
    const second = await first.context().newPage();
    const boards = [["juggernaut-taliyah", "conditions"], ["heartsteel-ksante", "guideConditions"]].map(([id, field]) =>
      preview.sections.find(section => section.id === id).teams.find(team => team[field]?.length));
    assert.ok(boards[0].conditions && boards[1].guideConditions);
    const open = async page => {
      await goto(page, "/editor");
      await page.getByRole("heading", { name: "阵容编辑器" }).waitFor();
    };
    const importFile = async (page, file) => {
      await page.locator('input[type=file][aria-label="本机阵容备份文件"]').setInputFiles(file);
      await page.getByRole("status").filter({ hasText: /已导入 2 套阵容/ }).waitFor();
    };
    await open(first);
    await importFile(first, { name: "阵容.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ format: "tft-player-teams-v1", teams: boards })) });
    await first.getByRole("button", { name: "我的阵容", exact: true }).click();
    const downloading = first.waitForEvent("download");
    await first.getByRole("button", { name: "导出备份" }).click();
    const file = await downloading;
    const fresh = await site.newPage("fresh");
    await open(fresh);
    await importFile(fresh, await file.path());
    for (const team of boards) {
      const saved = await fresh.evaluate(id => JSON.parse(localStorage.getItem("tft-player-team-v1:" + id)), team.id);
      for (const field of ["pieces", "instrumentPositions", "conditions", "guideConditions", "stages"]) {
        assert.deepEqual(saved[field], team[field], team.name + field);
      }
    }
    await openSaved(first, boards[0].name);
    await open(second);
    await openSaved(second, boards[0].name);
    await selectStage(first, "中期");
    const saveSecond = async title => {
      await second.getByRole("textbox", { name: "阵容名称" }).fill(title);
      await second.getByRole("button", { name: "保存", exact: true }).click();
      await second.getByText("已保存到此浏览器", { exact: true }).waitFor();
      await second.getByRole("button", { name: "关闭提示" }).click();
    };
    await saveSecond("同步新版");
    const active = first.getByRole("textbox", { name: "阵容名称" });
    const library = first.getByRole("button", { name: "我的阵容", exact: true });
    await library.click();
    await first.getByText("同步新版", { exact: true }).waitFor();
    await library.click();
    assert.equal(await active.inputValue(), boards[0].name);
    assert.equal(await stages(first).locator('[aria-pressed=true]').getAttribute("aria-label"), "中期");
    await shelf(first).getByRole("button", { name: /^安妮，.*加入阵容$/ }).click();
    await expectCell(first, 0, /安妮 1星/);
    await saveSecond("保留另一页的修改");
    await expectCell(first, 0, /安妮 1星/);
    assert.equal(await active.inputValue(), boards[0].name);
    await second.getByRole("textbox", { name: "阵容名称" }).fill("标签二");
    await selectStage(second, "前期");
    await shelf(second).getByRole("button", { name: /^艾希，.*加入阵容$/ }).click();
    await expectCell(second, 0, /艾希 1星/);
    await first.getByRole("textbox", { name: "阵容名称" }).fill("标签一");
    await Promise.all([expectNoDraftCache(first), expectNoDraftCache(second)]);
    await Promise.all([first.reload(), second.reload()]);
    await Promise.all([expectBlankEditor(first), expectBlankEditor(second)]);

    // An old tab pointer and its draft must not take over a new editor.
    await first.evaluate(team => {
      const key = "tft-editor-draft-v2:guest:old:" + team.id;
      const draft = JSON.stringify({ team, stage: "early", at: Date.now(), dirty: true });
      localStorage.setItem(key, draft);
      sessionStorage.setItem(key, draft);
      sessionStorage.setItem("tft-editor-draft-v2:guest:active", key);
    }, boards[1]);
    await goto(first, "/editor");
    await expectBlankEditor(first);
    await openSaved(first, "保留另一页的修改");
    await selectStage(first, "中期");
    await expectCell(first, 0, /空位/);
    await selectStage(first, "前期");
    await expectCell(first, 0, /空位/);
  });
});

test("编辑器：游客与站主的入口和操作权限", async t => {
  await withSite(t, "editor-access", async site => {
    const page = await site.newPage("guest");
    await goto(page, "/editor");
    await page.getByRole("button", { name: "我的阵容", exact: true }).waitFor();
    for (const name of ["阵容库", "飞书棋盘图", "找转阵", "保存到云端", "存云端副本", "发布成攻略"]) {
      assert.equal(await page.getByRole("button", { name, exact: true }).count(), 0, name);
    }
    await goto(page, "/editor/owner");
    await page.getByLabel(/口令$/).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "阵容名称" }).count(), 0);

    await signIn(page);
    assert.equal((await api(page, "/api/session")).user.role, "owner");
    await goto(page, "/editor/owner");
    const button = label => page.getByRole("button", { name: label, exact: true });
    for (const label of ["阵容库", "找转阵", "保存到云端"]) await button(label).waitFor();
    assert.equal(await button("发布成攻略").count(), 0);
    await button("导出").click();
    await button("飞书棋盘图").waitFor();
    await button("导出").click();
    const publications = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/api/publication/board" && request.method() === "PUT") publications.push(request);
    });
    async function openOriginal() {
      await goto(page, guidePath);
      await button("编辑当前公开棋盘").click();
      await page.getByText("与当前公开棋盘一致").waitFor();
      for (const label of ["发布当前棋盘", "核对同名副本", "使用已存副本"]) {
        assert.equal(await button(label).count(), 0, label);
      }
      await expectNoDraftCache(page);
    }
    await openOriginal();
    const title = await page.getByRole("textbox", { name: "阵容名称" }).inputValue();
    await button("左右镜像").click();
    await button("发布当前棋盘").waitFor();
    await expectNoDraftCache(page);
    await page.reload();
    await expectBlankEditor(page);

    // An unrelated one-unit board with the same title must remain independent.
    await page.getByRole("textbox", { name: "阵容名称" }).fill(title);
    await shelf(page).getByRole("button", { name: /^艾希，.*加入阵容$/ }).click();
    assert.equal(await button("发布成攻略").isEnabled(), true);
    await selectStage(page, "中期");
    assert.equal(await button("发布成攻略").count(), 0);
    await selectStage(page, "后期");
    await button("发布成攻略").waitFor();
    await button("保存到云端").click();
    await page.getByText("已保存到云端", { exact: true }).waitFor();

    await openOriginal();
    await button("左右镜像").click();
    await button("发布当前棋盘").waitFor();
    await page.keyboard.press("Control+s");
    await page.getByText("云端副本已保存。", { exact: true }).waitFor();
    assert.equal(await button("存云端副本").isDisabled(), true);
    const { teams } = await api(page, "/api/teams");
    const matches = teams.filter(team => team.name === title);
    assert.equal(matches.length, 2);
    const unrelated = matches.find(team => team.pieces.length === 1);
    assert.ok(unrelated);
    assert.equal(publications.length, 0);

    await goto(page, "/editor/owner?team=" + unrelated.id);
    await expectCell(page, 0, /艾希 1星/);
    assert.equal(new URL(page.url()).searchParams.has("team"), false);
    assert.equal(await button("存云端副本").count(), 0);
    await page.reload();
    await expectBlankEditor(page);
    await openOriginal();
    await button("左右镜像").click();
    await button("发布当前棋盘").waitFor();
    await page.keyboard.press("Control+z");
    await button("发布当前棋盘").waitFor({ state: "hidden" });
    assert.equal(publications.length, 0);

    // A legacy guide uses non-UUID piece keys. Its saved copy and published
    // board must share valid IDs without making the untouched import dirty.
    const path = "/guides/choreo-ahri-alune?team=lv9-alune";
    await goto(page, path);
    await button("编辑当前公开棋盘").click();
    await page.getByText("与当前公开棋盘一致").waitFor();
    assert.equal(await button("发布当前棋盘").count(), 0);
    await button("左右镜像").click();
    await button("发布当前棋盘").click();
    await page.getByText("云端副本已保存，当前棋盘已发布。").waitFor();
    assert.equal(publications.length, 1);
    const { sectionId, team } = publications[0].postDataJSON();
    const original = preview.sections.find(entry => entry.id === "choreo-ahri-alune").teams.find(entry => entry.name === "九级 · 补蒙多");
    assert.equal(sectionId, "choreo-ahri-alune");
    assert.equal(team.id, original.id);
    const { team: published } = await api(page, "/api/publication/board?section=" + sectionId + "&team=" + team.id);
    assert.deepEqual(published.pieces, team.pieces);
    const ahri = original.pieces.find(piece => piece.unitId === "ahri");
    assert.equal(published.pieces.find(piece => piece.unitId === "ahri").position, ahri.position + 6 - 2 * (ahri.position % 7));
    assert.equal(await button("发布当前棋盘").count(), 0);
  });
});

test("本机改盘：分享修改后的图片，取消后保留预览，复制链接在新会话打开官方原盘", async t => {
  await withSite(t, "editor-local-poster", async site => {
    const page = await site.newPage("local-board", { viewport: mobile });
    // Observe the name drawn on the actual poster, independently of the guide board DOM.
    const trackTaric = () => {
      const proto = CanvasRenderingContext2D.prototype;
      const draw = proto.fillText;
      proto.fillText = function (text, x, ...args) {
        if (text === "塔里克" && this.textAlign === "center") window.taricX = x;
        return draw.call(this, text, x, ...args);
      };
    };
    await page.addInitScript(trackTaric);
    await page.addInitScript(() => {
      Object.defineProperties(navigator, {
        clipboard: { value: { writeText: async url => { window.copiedLink = url; } } },
        canShare: { value: () => true },
        share: { value: async ({ files }) => {
          window.sharedImage = files[0];
          throw new DOMException("取消分享", "AbortError");
        } },
      });
    });
    const readBoard = p => p.locator(".read-board [data-read-board-cell]").evaluateAll(cells =>
      cells.map(cell => JSON.parse(cell.dataset.readBoardCell)));
    const poster = p => p.locator(".guide-poster-image");
    const button = name => page.getByRole("button", { name, exact: true });
    await goto(page, guidePath);
    await button("带入编辑器").waitFor();
    const original = await readBoard(page);
    assert.equal(original.length, 28);
    const moved = structuredClone(original);
    const from = moved.findIndex(([, piece]) => piece?.[0] === "taric");
    const to = moved.findLastIndex(([, piece, alternate, instrument], index) =>
      Math.floor(index / 7) === Math.floor(from / 7) && !piece && !alternate && !instrument);
    assert.ok(from >= 0 && to > from);
    moved[to][1] = moved[from][1];
    moved[from][1] = null;
    await button("带入编辑器").click();
    await expectCell(page, from, /塔里克/);
    await cell(page, from).click();
    await cell(page, to).click();
    await expectCell(page, to, /塔里克/);
    await page.keyboard.press("Control+s");
    await page.locator(".save-state.is-saved").waitFor();
    if (await button("棋盘来源").isVisible()) await button("棋盘来源").click();
    await page.getByRole("link", { name: "返回原棋盘" }).click();
    const myBoard = button("查看我的站位");
    await myBoard.waitFor();
    assert.deepEqual(await readBoard(page), original);
    await button("带入编辑器").click();
    await expectCell(page, from, /塔里克/);
    await expectCell(page, to, /空位/);
    await expectNoDraftCache(page);
    await page.reload();
    await expectBlankEditor(page);

    await goto(page, guidePath);
    await myBoard.click();
    assert.deepEqual(await readBoard(page), moved);
    await button("查看官方原盘").click();
    assert.deepEqual(await readBoard(page), original);
    await myBoard.click();
    assert.deepEqual(await readBoard(page), moved);

    await button("阵容一图流").click();
    await poster(page).waitFor();
    const src = await poster(page).getAttribute("src");
    await button("分享图片").click();
    assert.equal(await poster(page).getAttribute("src"), src);
    assert.equal(await page.locator(".poster-share-error").count(), 0);
    assert.ok(await page.evaluate(async url => {
      const preview = new Uint8Array(await (await fetch(url)).arrayBuffer());
      const file = new Uint8Array(await window.sharedImage.arrayBuffer());
      return window.sharedImage.type === "image/png" && file.length > 0 &&
        file.length === preview.length && file.every((byte, i) => byte === preview[i]);
    }, src));

    await button("复制官方原盘链接").click();
    await page.getByText("已复制官方原盘链接").waitFor();
    const link = new URL(await page.evaluate(() => window.copiedLink));
    assert.equal(link.origin, site.origin);
    const fresh = await site.newPage("fresh-visitor");
    await fresh.addInitScript(trackTaric);
    await goto(fresh, link.href);
    await poster(fresh).waitFor();
    assert.deepEqual(await readBoard(fresh), original);
    assert.equal(await fresh.locator(".guide-player-board").count(), 0);
    assert.ok(await page.evaluate(() => window.taricX) > await fresh.evaluate(() => window.taricX));
    await fresh.getByRole("button", { name: "复制链接", exact: true }).waitFor();

    await goto(page, guidePath);
    await myBoard.click();
    await button("带入编辑器").click();
    await expectCell(page, to, /塔里克/);
    await expectCell(page, from, /空位/);
    await expectNoDraftCache(page);
  });
});

test("凑羁绊：带入合奏组并逐一分配两枚相同纹章，刷新后开空盘", async t => {
  await withSite(t, "combo-emblems", async site => {
    const guest = await site.newPage("combo-guest", { viewport: mobile, hasTouch: true });
    await goto(guest, "/combos?hand=elise,katarina,camille,jax,lucian,nasus,jinx,locke,shyvana&medley=2&emblems=rock,rock&unlocked=jinx");
    await guest.locator('a[href*="combo="]').first().tap();
    const status = guest.locator(".combo-check");
    const selectors = status.getByRole("combobox");
    await status.getByText("已开 8 项 · 目标 9").waitFor();
    assert.equal(await selectors.count(), 2);
    const holder = await selectors.first().selectOption({ index: 1 });
    await guest.getByText("已佩戴，还需分配 1 枚纹章").waitFor();
    assert.equal(await selectors.count(), 1);
    assert.equal(await selectors.locator("option").evaluateAll((options, value) => options.some(o => o.value === value), holder[0]), false);
    await selectors.first().selectOption({ index: 1 });
    await guest.getByText("纹章已全部分配").waitFor();
    await status.getByText("已开 9 项 · 目标 9").waitFor();
    await status.getByText("合奏第 2 组").waitFor();
    assert.equal(await selectors.count(), 0);
    await assertNoHorizontalOverflow(guest);
    await expectNoDraftCache(guest);
    await guest.reload();
    await expectBlankEditor(guest);
    assert.equal(await status.count(), 0);
  });
});
