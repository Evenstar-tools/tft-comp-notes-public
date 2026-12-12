import assert from "node:assert/strict";
import { ownerCode } from "./server.mjs";

export const mobile = { width: 390, height: 844 };
export const guidePath = "/guides/ocean-ashe-lulu";
export const manageTabs = page => page.getByRole("group", { name: "发布管理栏目" });
export const editBar = page => page.locator('[aria-label="页面编辑操作"]');

export async function goto(page, path) {
  const response = await page.goto(path);
  assert.equal(response?.status(), 200, "打开 " + path);
  return response;
}

export async function api(page, path, { method = "GET", data, status = 200 } = {}) {
  const origin = new URL(page.url()).origin;
  const response = await page.request.fetch(path, { method, data, headers: { Origin: origin }, maxRedirects: 0 });
  const body = await response.text();
  assert.equal(response.status(), status, method + " " + path + "\n" + body.slice(0, 800));
  return JSON.parse(body);
}

export async function signIn(page, { password = ownerCode, login } = {}) {
  await goto(page, "/manage");
  if (login) await page.getByLabel("账号", { exact: true }).fill(login);
  await page.getByLabel(/口令$/).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await manageTabs(page).waitFor();
}

export async function signOut(page) {
  const tools = page.getByRole("navigation", { name: "编辑工具" });
  await tools.getByLabel("账号与更多").click();
  await tools.getByRole("button", { name: "退出登录" }).click();
  await page.waitForURL("**/editor");
  assert.equal((await api(page, "/api/session")).signedIn, false);
}

export async function inviteAndJoin(site, owner, role, login, displayName, roleLabel) {
  await goto(owner, "/manage?tab=members");
  await manageTabs(owner).getByRole("button", { name: "成员", exact: true }).waitFor();
  const panel = owner.getByRole("region", { name: "成员", exact: true });
  await panel.locator(".members-invite-form").getByRole("combobox").selectOption(role);
  await panel.getByRole("button", { name: "生成邀请链接" }).click();
  const link = new URL(await panel.getByLabel("邀请链接").inputValue());
  assert.equal(link.origin, site.origin);
  assert.equal(link.pathname, "/invite");

  const member = await site.newPage(login);
  await goto(member, link.href);
  await member.getByRole("heading", { name: "加入云顶之弈阵容笔记" }).waitFor();
  await member.getByText(roleLabel, { exact: true }).waitFor();
  const password = "member-pass-123";
  await member.getByLabel("显示名称", { exact: true }).fill(displayName);
  await member.getByLabel("账号", { exact: true }).fill(login);
  await member.getByLabel("口令", { exact: true }).fill(password);
  await member.getByLabel("再输一次口令", { exact: true }).fill(password);
  await member.getByRole("button", { name: "加入", exact: true }).click();
  await member.waitForURL("**/manage");
  await manageTabs(member).waitFor();
  const { user } = await api(member, "/api/session");
  assert.equal(user.role, role);
  assert.equal(user.displayName, displayName);
  return { member, link, password };
}

export async function openPencil(page, path) {
  await goto(page, path);
  const name = new URL(page.url()).pathname.startsWith("/guides/") ? "编辑攻略" : "编辑本页";
  await page.getByRole("button", { name, exact: true }).click();
  await editBar(page).getByRole("status").waitFor();
}

export async function openGuideCopy(page) {
  await page.getByRole("button", { name: "编辑攻略文案" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("全攻略进场说明").waitFor();
  return drawer;
}

export async function saveGuideCopy(page, text) {
  const drawer = await openGuideCopy(page);
  await drawer.getByLabel("全攻略进场说明").fill(text);
  await drawer.getByRole("button", { name: "保存草稿" }).click();
  await editBar(page).getByRole("status").filter({ hasText: "云端草稿 · 待发布" }).waitFor();
  await drawer.getByRole("button", { name: "关闭编辑面板" }).click();
}

export async function assertNoHorizontalOverflow(page, expectedWidth = mobile.width) {
  const { viewport, width, content, body } = await page.evaluate(async () => {
    await document.fonts.ready;
    const html = document.documentElement;
    return { viewport: innerWidth, width: html.clientWidth, content: html.scrollWidth, body: document.body.scrollWidth };
  });
  assert.equal(viewport, expectedWidth, page.url());
  assert.ok(Math.max(content, body) <= width, page.url() + " 横向溢出 " + JSON.stringify({ width, content, body }));
}
