import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoHorizontalOverflow, editBar, goto, mobile, openPencil, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

const path = "/?view=tier-wall";
const row = (page, tier) => page.locator(`.comp-tier-row[data-tier="${tier}"]`);
const names = (page, tier) => row(page, tier).locator(".comp-tier-name").allInnerTexts();
const handle = (page, name) => page.getByRole("button", { name: "拖动调整" + name + "的梯队", exact: true });

async function openGuestWall(page) {
  await goto(page, path);
  await row(page, "t1").locator("li").first().waitFor();
}

test("梯队速览：站内切换不重载，直链、刷新和历史返回保留费用视图", async t => {
  await withSite(t, "tier-wall-cost-link", async site => {
    const guest = await site.newPage("guest");
    const costPath = path + "&layout=cost";
    await guest.addInitScript(() => {
      window.addEventListener("guide-navigation-change", () => {
        document.documentElement.dataset.homeNavigationReady = "true";
      }, { once: true });
    });
    async function assertCostView() {
      await guest.locator('html[data-home-navigation-ready="true"]').waitFor();
      assert.equal(new URL(guest.url()).searchParams.get("layout"), "cost");
      await guest.getByRole("button", { name: "按费用", exact: true, pressed: true }).waitFor();
    }
    await goto(guest, "/");
    await guest.locator('html[data-home-navigation-ready="true"]').waitFor();
    const samples = guest.locator(".home-patch-card .home-patch-mean");
    const dialog = guest.locator("dialog.home-sample-detail");
    assert.equal(await dialog.count(), 0);
    for (const index of [0, 1]) {
      const button = samples.nth(index);
      const mean = await button.locator("b").innerText();
      await button.click();
      await dialog.waitFor();
      assert.equal(await dialog.count(), 1);
      assert.ok((await dialog.innerText()).includes(mean));
      if (index === 0) await guest.keyboard.press("Escape");
      else await dialog.getByRole("button", { name: "关闭" }).click();
      await dialog.waitFor({ state: "detached" });
    }
    const mode = name => guest.getByRole("button", { name, exact: true });
    const recommendation = guest.getByRole("group", { name: "推荐方式" });
    if (await recommendation.count()) {
      await mode("推荐规则").click();
      await dialog.getByText("评分细节").click();
      await guest.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      for (const [label, key, text] of [["稳前四", "top4", "前四"], ["冲第一", "win", "登顶"]]) {
        await mode(label).click();
        await guest.waitForURL(url => url.searchParams.get("rec") === key);
        assert.match(await samples.first().innerText(), new RegExp(text + ".*%"));
        const href = await guest.locator(".home-patch-card-link").first().evaluate(a => a.href);
        assert.ok(new URL(href).searchParams.get("from").includes("rec=" + key));
      }
      await guest.reload();
      await guest.getByRole("button", { name: "冲第一", pressed: true }).waitFor();
      await mode("站主编排").click();
      await guest.waitForURL(url => url.searchParams.get("rec") === "manual");
      await mode("综合推荐").click();
      await guest.waitForURL(url => !url.searchParams.has("rec"));
    }
    const openedAt = await guest.evaluate(() => performance.timeOrigin);
    const tab = name => guest.getByRole("link", { name, exact: true });
    await tab("梯队速览").click();
    await row(guest, "t1").waitFor();
    await guest.getByRole("button", { name: "按费用", exact: true }).click();
    await assertCostView();
    await tab("本版推荐").click();
    await guest.locator(".home-patch-card-link").first().waitFor();
    await guest.goBack();
    await assertCostView();
    await guest.goForward();
    await guest.locator(".home-patch-card-link").first().waitFor();
    await tab("梯队速览").click();
    await row(guest, "t1").waitFor();
    assert.equal(await guest.evaluate(() => performance.timeOrigin), openedAt, "切换梯队应复用当前文档");

    await goto(guest, costPath);
    await assertCostView();
    await guest.reload();
    await assertCostView();
    await guest.locator('[data-core-cost="4"]').getByRole("link", { name: /^四主宰男枪，/ }).click();
    await guest.getByRole("link", { name: "返回阵容列表", exact: true }).click();
    await assertCostView();
    await guest.getByRole("button", { name: "按梯队", exact: true }).click();
    await guest.waitForURL("**" + path);
    await row(guest, "t1").waitFor();
  });
});

async function center(locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  assert.ok(box, "目标不可见");
  return box;
}

// Presses the grip, lets edge auto-scroll bring the target into reach, then drops on its leading edge (or centre).
async function drag(page, name, target, { touch = false, before = true } = {}) {
  const grip = await center(handle(page, name));
  let x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
  const cdp = touch ? await page.context().newCDPSession(page) : undefined;
  const touchAt = (type, px, py) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y: py, id: 1 }] });
  const moveTo = async (nx, ny, steps = 8) => {
    for (let step = 1; step <= steps; step++) {
      const px = x + (nx - x) * step / steps, py = y + (ny - y) * step / steps;
      if (touch) await touchAt("touchMove", px, py);
      else await page.mouse.move(px, py);
    }
    x = nx; y = ny;
  };
  if (touch) await touchAt("touchStart", x, y);
  else { await page.mouse.move(x, y); await page.mouse.down(); }
  const { height } = page.viewportSize();
  const reachable = box => box && box.y >= 90 && box.y + Math.min(box.height, 60) <= height - 90;
  const dropGroup = await target.evaluate(node => node.closest("[data-drop-group]")?.getAttribute("data-drop-group"));
  assert.ok(dropGroup, "缺少目标梯队");
  let box;
  for (let attempt = 0; attempt < 300; attempt++) {
    box = await target.boundingBox();
    if (reachable(box)) {
      // Leave the edge before measuring the final drop, otherwise auto-scroll can move the next row under the pointer.
      await moveTo(x, height / 2, 1);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      box = await target.boundingBox();
      if (reachable(box)) break;
    }
    await moveTo(x, box && box.y < 90 ? 20 : height - 20, 2);
    await page.waitForTimeout(30);
  }
  assert.ok(reachable(box), "落点不可见");
  await moveTo(before ? box.x + 4 : box.x + box.width / 2, box.y + Math.min(box.height, 60) / 2);
  await page.locator(`[data-drop-group="${dropGroup}"][data-drop-target="true"]`).waitFor({ timeout: 3000 });
  if (touch) { await touchAt("touchEnd"); await cdp.detach(); }
  else await page.mouse.up();
}

test("梯队速览：站主把未上榜阵容拖进梯队、换位、拖回，编辑保存后发布，游客读回", async t => {
  await withSite(t, "tier-wall-placements", async site => {
    const guest = await site.newPage("guest");
    await openGuestWall(guest);
    assert.equal(await row(guest, "unranked").count(), 0);
    assert.equal(await guest.getByRole("button", { name: /^拖动调整/ }).count(), 0);
    const guestT0 = await names(guest, "t0");
    const traps = row(guest, "trap");
    const preview = await names(guest, "trap");
    assert.ok(preview.length <= 5);
    const toggle = traps.locator("button[aria-expanded]");
    if (await toggle.count()) {
      await toggle.click();
      const all = await names(guest, "trap");
      assert.ok(all.length > preview.length);
      const means = await traps.locator(".comp-tier-mean").allInnerTexts();
      assert.deepEqual(preview.map(name => means[all.indexOf(name)]), means.slice(-5));
      await toggle.click();
      assert.deepEqual(await names(guest, "trap"), preview);
    }

    const owner = await site.newPage("owner");
    await signIn(owner);
    await openPencil(owner, path);
    // The edit bar also renders while the owner draft is still loading.
    const ready = editBar(owner).getByRole("status").filter({ hasText: "与公开版一致" });
    const tabs = owner.getByRole("navigation", { name: "阵容分栏" });
    await ready.waitFor();
    await tabs.getByRole("link", { name: "本版推荐", exact: true }).click();
    await owner.locator(".home-patch-card-link").first().waitFor();
    assert.equal(new URL(owner.url()).searchParams.get("ownerEdit"), "1");
    await owner.reload();
    await editBar(owner).getByRole("status").waitFor();
    const editDocument = await owner.evaluate(() => performance.timeOrigin);
    await tabs.getByRole("link", { name: "梯队速览", exact: true }).click();
    await owner.waitForURL(url => url.searchParams.get("view") === "tier-wall" && url.searchParams.get("ownerEdit") === "1");
    await ready.waitFor();
    const unranked = row(owner, "unranked");
    await unranked.getByRole("heading", { name: /未上榜/ }).waitFor();
    assert.equal(new URL(owner.url()).searchParams.get("ownerEdit"), "1");
    assert.equal(await owner.evaluate(() => performance.timeOrigin), editDocument, "评级工具加载时切换梯队应保留当前编辑页面");
    const [joining, staying] = await names(owner, "unranked");
    assert.ok(joining && staying, "需要至少两套未上榜阵容");
    const automaticT1 = await names(owner, "t1");
    const originalMeans = await unranked.locator("li").evaluateAll(tiles =>
      tiles.slice(0, 2).map(tile => tile.querySelector(".comp-tier-mean")?.textContent ?? null));

    // Desktop: drag an unranked comp to the front of T1, reorder inside T1, then send a T0 comp back to unranked.
    await drag(owner, joining, row(owner, "t1").locator("li").first());
    assert.deepEqual(await names(owner, "t1"), [joining, ...automaticT1]);
    assert.ok(!(await names(owner, "unranked")).includes(joining));
    const third = automaticT1[1];
    await drag(owner, third, row(owner, "t1").locator("li").first());
    assert.deepEqual(await names(owner, "t1"), [third, joining, ...automaticT1.filter(name => name !== third)]);
    const leaving = guestT0.at(-1);
    await drag(owner, leaving, unranked.locator("h3"), { before: false });
    assert.ok((await names(owner, "unranked")).includes(leaving));
    assert.ok(!(await names(owner, "t0")).includes(leaving));

    // The existing condition editor also moves the comp: put it third in T1 and give it a condition.
    await owner.getByRole("button", { name: "编辑" + joining + "的条件", exact: true }).click();
    const drawer = owner.getByRole("dialog");
    assert.equal(await drawer.getByLabel("所在梯队").inputValue(), "t1");
    assert.equal(await drawer.getByLabel("排位").inputValue(), "2");
    await drawer.getByLabel("排位").selectOption("3");
    await drawer.getByLabel("条件标记").fill("拖入测试");
    assert.equal((await names(owner, "t1")).indexOf(joining), 2);
    await drawer.getByRole("button", { name: "保存草稿", exact: true }).click();
    await editBar(owner).getByRole("status").filter({ hasText: "云端草稿 · 待发布" }).waitFor();
    await drawer.getByRole("button", { name: "收起", exact: true }).click();
    const draftT1 = await names(owner, "t1");
    // Keyboard users reach the same tier controls from the grip.
    await handle(owner, staying).press("Enter");
    await drawer.getByLabel("所在梯队").waitFor();
    assert.equal(await drawer.getByLabel("所在梯队").inputValue(), "unranked");
    await drawer.getByRole("button", { name: "收起", exact: true }).click();

    await openGuestWall(guest);
    assert.deepEqual(await names(guest, "t0"), guestT0);
    assert.ok(!(await names(guest, "t1")).includes(joining));

    // Phone: reopen the cloud draft, drag by touch, check the layout fits, then publish.
    const phone = await site.newPage("owner-mobile", { viewport: mobile, hasTouch: true, isMobile: true });
    await signIn(phone);
    await openPencil(phone, path);
    await row(phone, "unranked").locator("li").first().waitFor();
    assert.deepEqual(await names(phone, "t1"), draftT1);
    await assertNoHorizontalOverflow(phone);
    const heroes = await names(phone, "hero-augment");
    const heroRow = row(phone, "hero-augment");
    await drag(phone, staying, heroes.length ? heroRow.locator("li").first() : heroRow, { touch: true });
    assert.deepEqual(await names(phone, "hero-augment"), [staying, ...heroes]);
    await assertNoHorizontalOverflow(phone);
    await editBar(phone).getByRole("button", { name: "发布", exact: true }).click();
    const review = phone.getByRole("dialog");
    await review.getByText("排位 · T1 第 3 位", { exact: true }).waitFor();
    await review.getByText("排位 · 移出梯队", { exact: true }).waitFor();
    await review.getByRole("button", { name: "发布到公开站", exact: true }).click();
    await editBar(phone).getByRole("status").filter({ hasText: "已发布" }).waitFor();

    await openGuestWall(guest);
    assert.deepEqual(await names(guest, "t1"), draftT1);
    assert.equal((await names(guest, "hero-augment"))[0], staying);
    assert.ok(!(await names(guest, "t0")).includes(leaving));
    assert.equal(await row(guest, "unranked").count(), 0);
    assert.equal(await guest.getByRole("button", { name: /^拖动调整/ }).count(), 0);
    const tile = row(guest, "t1").locator("li").nth(2);
    await tile.getByText("拖入测试").waitFor();
    const statusLabel = /未核定|无样本|暂无.*样本/;
    for (const [moved, name, mean] of [
      [tile, joining, originalMeans[0]],
      [row(guest, "hero-augment").locator("li").first(), staying, originalMeans[1]],
    ]) {
      const link = moved.getByRole("link");
      assert.doesNotMatch(await link.innerText(), statusLabel);
      assert.doesNotMatch(await link.getAttribute("aria-label"), statusLabel);
      await link.hover();
      const details = guest.locator(".comp-overview-tooltip");
      await details.getByText(name, { exact: true }).waitFor();
      assert.doesNotMatch(await details.innerText(), statusLabel);
      assert.deepEqual(await moved.locator(".comp-tier-mean").allTextContents(), mean ? [mean] : []);
      assert.deepEqual(await details.locator("dd").first().allTextContents(), mean ? [mean] : []);
    }
    await assertNoHorizontalOverflow(phone);
  });
});
