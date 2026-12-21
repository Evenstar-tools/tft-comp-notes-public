// Run against a disposable D1 instance only. The two viewports share no cookies.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { start, admin, guest } from "./runtime.mjs";
import { pilot, changesPath } from "../domain/position-pilot.ts";

const code = crypto.randomUUID();
const folder = "out/position-pilot/qa";
await mkdir(folder, { recursive: true });
const { mf, db } = await start({ code });
const browser = await chromium.launch({ args: ["--no-proxy-server"] });
const errors = [], samples = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const point = (page, n) => page.locator('[data-board-slot="' + n + '"]');
const result = (page, name) => page.getByText(name, { exact: false }).first().waitFor();
const shot = (page, name) => page.screenshot({ path: folder + "/" + name + ".png" });
const count = async () => (await db.prepare("SELECT COUNT(*) AS n FROM edits").first()).n;
const toBoard = guest + pilot.href;
const cell = '[data-guide-team-id="' + pilot.team + '"] [data-read-board-cell]';
async function screen(phone, owner = false) {
  const page = await browser.newPage({ serviceWorkers: "block", viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: phone, isMobile: phone });
  page.setDefaultTimeout(9500);
  page.on("pageerror", e => errors.push(e.message.slice(0, 130)));
  page.on("response", r => {
    if (r.status() >= 400 && ![409].includes(r.status())) errors.push(r.status() + " " + new URL(r.url()).pathname);
  });
  page.on("dialog", dialog => dialog.accept());
  if (owner) {
    await page.goto(admin + pilot.href);
    await page.locator("input[type=password]").fill(code);
    await button(page, "登录管理站").click();
    await page.locator("[data-board-slot]").first().waitFor();
  }
  return page;
}
async function move(page, from, to, drag = false) {
  const edit = button(page, "改站位");
  if (await edit.isVisible()) await edit.click();
  if (drag) {
    const a = await point(page, from).boundingBox(), b = await point(page, to).boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 14 });
    await page.mouse.up();
  } else {
    await point(page, from).click();
    await point(page, to).click();
  }
  await result(page, "未保存");
  assert.match(await page.locator(".deltas").innerText(), /金克丝/);
}
async function visible(page, position) {
  await page.waitForFunction(([selector, n]) => [...document.querySelectorAll(selector)].some(el => {
    const [slot, piece] = JSON.parse(el.dataset.readBoardCell);
    return slot === n && piece?.[0] === "jinx";
  }), [cell, position]);
}
async function cells(page) {
  return page.locator(cell).evaluateAll(nodes => nodes.map(node => JSON.parse(node.dataset.readBoardCell)));
}
async function width(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
try {
  const desktop = await screen(false, true), phone = await screen(true, true);
  const viewer = await screen(false);
  let queries = 0;
  viewer.on("request", req => { if (req.url().endsWith(changesPath)) queries++; });
  await viewer.goto(guest + "/guides/jazz-jinx?team=lv9-rell");
  await viewer.locator("[data-guide-team-id]").first().waitFor();
  const originalOther = await viewer.locator("[data-guide-team-id]").first().innerText();
  assert.equal(queries, 0);
  // Slow reads should leave the guide usable without flashing an outdated board or export.
  let resume;
  const held = new Promise(resolve => { resume = resolve; });
  await viewer.route("**/api/public/changes?*", async route => { await held; await route.continue(); });
  await viewer.goto(toBoard, { waitUntil: "domcontentloaded" });
  try {
    await result(viewer, "正在核对当前站位");
    assert.match(await viewer.locator("body").innerText(), /爵士金克丝/);
    assert.match(await viewer.locator(".guide-stage-brief").first().innerText(), /8\s*级.*金克丝/s);
    assert.equal((await cells(viewer)).length, 0);
    assert.equal(await button(viewer, "阵容一图流").count(), 0);
  } finally { resume(); }
  await visible(viewer, 21);
  await viewer.unroute("**/api/public/changes?*");
  assert.equal(queries, 1);
  const before = await cells(viewer);
  assert.equal(before.length, 28);
  await move(phone, 21, 22);
  await width(phone);
  await shot(phone, "mobile");
  await button(phone, "保存草稿").click();
  await result(phone, "草稿已保存");
  await viewer.reload();
  await visible(viewer, 21);
  assert.deepEqual(await cells(viewer), before);
  await move(desktop, 21, 26, true);
  await width(desktop);
  await shot(desktop, "desktop");
  await button(desktop, "保存并发布").click();
  await result(desktop, "请核对两个版本");
  assert.equal(await count(), 1);
  await button(desktop, "载入最新保存版").click();
  await result(desktop, "未发布草稿");
  await desktop.reload();
  await result(desktop, "未发布草稿");
  await desktop.context().setOffline(true);
  await button(desktop, "保存并发布").click();
  await button(desktop, "重试上次操作").waitFor();
  await desktop.context().setOffline(false);
  await desktop.route("**/api/public/changes?*", route => route.abort());
  await button(desktop, "重试上次操作").click();
  await result(desktop, "已保存，待核对");
  assert.equal(await count(), 2);
  await desktop.unroute("**/api/public/changes?*");
  await button(desktop, "重新核对").click();
  await result(desktop, "已生效");
  assert.equal(await count(), 2);
  await visible(viewer, 21); // an open board must not be forcibly refreshed
  await viewer.reload();
  await visible(viewer, 22);
  const expected = structuredClone(before);
  expected[22][1] = expected[21][1];
  expected[21][1] = null;
  assert.deepEqual(await cells(viewer), expected);
  assert.equal(queries, 3);
  await shot(viewer, "guest");
  await viewer.route("**/api/public/changes?*", route => route.abort());
  await viewer.reload();
  await visible(viewer, 22);
  await result(viewer, "暂时显示上次核对的公开站位");
  await viewer.unroute("**/api/public/changes?*");
  const fresh = await screen(true);
  await fresh.route("**/api/public/changes?*", route => route.abort());
  await fresh.goto(toBoard);
  await result(fresh, "临时显示上次部署版本");
  await visible(fresh, 21);
  await fresh.unroute("**/api/public/changes?*");
  await fresh.reload();
  await visible(fresh, 22);
  await width(fresh);
  await shot(fresh, "guest-mobile");
  await button(fresh, "阵容一图流").click();
  await fresh.locator(".guide-poster-image").waitFor();
  await fresh.waitForFunction(() => document.querySelector(".guide-poster-image")?.naturalWidth > 0);
  await button(fresh, "关闭一图流").click();
  await button(fresh, "带入编辑器").click();
  await fresh.locator('[data-board-slot="22"][aria-label*="金克丝"]').waitFor();
  await width(fresh);
  await desktop.locator("aside button").filter({ hasText: "部署底稿" }).click();
  await button(desktop, "确认恢复并发布").click();
  await result(desktop, "已生效");
  await viewer.reload();
  await visible(viewer, 21);
  assert.deepEqual(await cells(viewer), before);
  assert.equal(await count(), 3);
  await viewer.goto(guest + "/guides/jazz-jinx?team=lv9-rell");
  assert.equal(await viewer.locator("[data-guide-team-id]").first().innerText(), originalOther);
  assert.equal(queries, 5);
  await viewer.goto(guest + "/guides/hyperpop-ziggs?team=lv6");
  await viewer.locator("[data-guide-team-id]").first().waitFor();
  assert.equal(queries, 5);
  await viewer.goto(guest + "/guides/" + pilot.section + "?team=" + pilot.team);
  await visible(viewer, 21);
  assert.equal(new URL(viewer.url()).origin, guest);
  for (const page of [viewer, fresh]) {
    await page.goto(guest + "/");
    await page.getByRole("link", { name: "全部攻略", exact: true }).first().click();
    await page.getByRole("searchbox", { name: "搜索阵容" }).first().fill("金克丝");
    const link = page.locator('a[href*="jazz-jinx?team=lv8"]:visible').first();
    await link.waitFor();
    const from = new URL(await link.getAttribute("href"), guest).searchParams.get("from");
    await link.click();
    await visible(page, 21);
    await width(page);
    if (from) assert.equal(await page.getByRole("link", { name: "返回阵容列表" }).first().getAttribute("href"), from);
  }
  await button(phone, "退出").click();
  await phone.locator("input[type=password]").waitFor();
  assert.deepEqual(errors, []);
  console.log("Browser checks passed: move, draft, stale session, offline retry, verify, guest fallback, history, other board and search.");
  if (process.argv.includes("--measure")) {
    for (const mobile of [false, true]) {
      const editor = await screen(mobile, true);
      const reader = await screen(mobile);
      for (let i = 0; i < 20; i++) {
        const to = i % 2 ? 21 : 22;
        await move(editor, to === 21 ? 22 : 21, to);
        const ack = editor.waitForResponse(r => r.url() === admin + "/api/save");
        const t0 = performance.now();
        await button(editor, "保存并发布").click();
        const response = await ack;
        const written = performance.now();
        assert.equal(response.status(), 200);
        if (i === 0) await reader.goto(toBoard, { waitUntil: "commit" });
        else await reader.reload({ waitUntil: "commit" });
        await visible(reader, to);
        const seen = performance.now();
        await result(editor, "已生效");
        samples.push({ mobile, first: i === 0, savedMs: Math.round(written - t0), visibleMs: Math.round(seen - t0) });
      }
      const group = samples.filter(s => s.mobile === mobile);
      console.log({ mobile, first: group[0], pass: group.filter(s => s.visibleMs <= 3000).length,
        worst: Math.max(...group.map(s => s.visibleMs)) });
    }
    assert.deepEqual(errors, []);
  }
} finally {
  await writeFile(folder + "/run.json", JSON.stringify({ errors, samples }, null, 2), "utf8");
  await browser.close();
  await mf.dispose();
}
