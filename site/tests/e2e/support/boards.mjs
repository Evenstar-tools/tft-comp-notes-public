import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { api, goto } from "./browser.mjs";

export const preview = JSON.parse(readFileSync(new URL("../../../data/public-preview.json", import.meta.url), "utf8"));
export const asheBoards = preview.sections.find(section => section.id === "ocean-ashe-lulu").teams;
export const guideTitle = "演示艾希璐璐";
const summary = "艾希或安妮来得顺、能给璐璐合出启动装就进，六级慢搜追三。";

// Reuse actual legal boards as the starting point of the editor and member flows.
export async function seedBoard(page, source = asheBoards[0], options = {}) {
  const { name = guideTitle, id = randomUUID() } = options;
  const team = {
    id, name, category: "慢搜阵容", notes: source.notes, revision: 0,
    updatedAt: new Date().toISOString(), pieces: source.pieces, instrumentPositions: source.instrumentPositions,
  };
  return (await api(page, "/api/teams", { method: "PUT", data: team })).team;
}

export async function openEditorPublish(page, teamId, updating = false) {
  await goto(page, "/editor/owner?team=" + teamId);
  await page.getByRole("button", { name: "发布成攻略", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: updating ? "更新攻略" : "发布成攻略" });
  await dialog.getByRole("checkbox", { name: /接入每日战绩/ }).waitFor();
  return dialog;
}

export async function setEditorRole(dialog, unit, role) {
  const pick = dialog.getByRole("button", { name: new RegExp("^" + unit + "：") });
  for (let tries = 0; tries < 4; tries++) {
    if ((await pick.getAttribute("aria-label")).includes("：" + role + "，")) return;
    await pick.click();
  }
  assert.fail("棋子角色未切换到 " + unit + "：" + role);
}

export async function prepareEditorGuide(dialog, { title = guideTitle, alias = "演示冰露" } = {}) {
  await dialog.getByLabel("攻略标题").fill(title);
  await dialog.getByLabel("什么时候玩这套").fill(summary);
  await dialog.getByPlaceholder("例：六法、法师卡牌").fill(alias);
  await setEditorRole(dialog, "艾希", "主C");
  await setEditorRole(dialog, "安妮", "主坦");
  await setEditorRole(dialog, "璐璐", "副C");
}

export async function publishEditorGuide(dialog, updating = false) {
  const submit = dialog.getByRole("button", { name: updating ? "更新攻略" : "发布", exact: true });
  const warning = dialog.getByRole("checkbox", { name: "已核对上面的提示，照常发布" });
  const done = dialog.getByRole("link", { name: "打开攻略" });
  const issue = dialog.getByRole("region", { name: "发布前检查" });
  const failure = dialog.getByRole("alert");
  await submit.click();
  await done.or(issue).or(failure).first().waitFor();
  if (await warning.isVisible()) {
    await warning.check();
    await submit.click();
  } else if (await issue.isVisible()) {
    assert.fail(await issue.innerText());
  }
  await done.or(failure).first().waitFor();
  if (await failure.isVisible()) assert.fail(await failure.innerText());
  return done.getAttribute("href");
}

export async function createGuide(page, options) {
  const board = await seedBoard(page);
  const dialog = await openEditorPublish(page, board.id);
  await prepareEditorGuide(dialog, options);
  return { board, path: await publishEditorGuide(dialog) };
}

export async function openManagedGuide(page, title = guideTitle) {
  await goto(page, "/manage?tab=guides");
  await page.getByRole("button", { name: "打开 " + title, exact: true }).click();
  const form = page.getByRole("region", { name: "编辑网页攻略" });
  await form.getByRole("heading", { name: title, exact: true }).waitFor();
  return form;
}
