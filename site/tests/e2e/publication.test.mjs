import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { preview } from "./support/boards.mjs";
import { api, goto, manageTabs, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

async function seedLegacySnapshot(databaseUrl) {
  const db = createClient({ url: databaseUrl });
  const baseline = {
    id: randomUUID(), title: "本地基础快照", revision: 0,
    publishedAt: new Date().toISOString(), syncedAt: new Date().toISOString(),
    sections: [], season: preview.season, media: [], warnings: [],
  };
  try {
    await db.batch([
      { sql: "INSERT INTO snapshots (id,body,created_at) VALUES (?,?,?)", args: [baseline.id, JSON.stringify(baseline), baseline.publishedAt] },
      { sql: "INSERT INTO settings (key,value) VALUES ('published_id',?)", args: [baseline.id] },
    ], "write");
  } finally {
    db.close();
  }
  return baseline.id;
}

test("发布管理：仓库模式锁定整篇发布，快照模式同步、发布并回滚", async t => {
  await withSite(t, "publication", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    const heading = "飞书阵容笔记";
    const copy = "三阶段留强势过渡，四阶段再确定最终阵容。";
    const [sectionId] = await site.appendFeishu([{ block_type: 4, content: heading }, { block_type: 2, content: copy }]);
    const draftTab = manageTabs(owner).getByRole("button", { name: "飞书预览" });
    await draftTab.click();
    const sync = owner.getByRole("button", { name: "同步飞书草稿", exact: true });
    let submitted = 0;
    let failRead = false;
    await owner.route("**/api/publication", async route => {
      if (route.request().method() === "POST") {
        submitted++;
        failRead = true;
      } else if (failRead) {
        failRead = false;
        return route.fulfill({ status: 200, contentType: "text/html", body: "read unavailable" });
      }
      await route.continue();
    });
    await sync.click();
    await owner.getByRole("status").filter({ hasText: "已提交，等待核对" }).waitFor();
    assert.equal(await sync.isDisabled(), true);
    await owner.getByRole("button", { name: "重新读取", exact: true }).click();
    await owner.getByRole("status").filter({ hasText: "飞书草稿已同步" }).waitFor();
    assert.equal(submitted, 1);
    await owner.unroute("**/api/publication");
    await site.assertFakeFeishuRead();
    const { draft, liveSource } = await api(owner, "/api/publication");
    assert.equal(liveSource, "repository");
    await owner.getByRole("button", { name: new RegExp(heading) }).click();
    await owner.locator("#draft-preview").getByText(copy, { exact: true }).waitFor();
    assert.equal(await owner.getByRole("checkbox", { name: "发布 " + heading }).count(), 0);
    assert.equal(await owner.getByRole("button", { name: /^发布到公开站/ }).count(), 0);
    const blocked = await api(owner, "/api/publication", {
      method: "POST", data: { action: "publish", draftId: draft.id, sectionIds: [sectionId] }, status: 409,
    });
    assert.match(blocked.error, /以仓库内容为准/);

    const baselineId = await seedLegacySnapshot(site.databaseUrl);
    await goto(owner, "/manage?tab=feishu");
    await manageTabs(owner).getByRole("button", { name: "飞书待发布章节", pressed: true }).waitFor();
    await owner.getByRole("checkbox", { name: "发布 " + heading }).check();
    await owner.getByRole("button", { name: /^发布到公开站/ }).click();
    const published = owner.getByRole("status").filter({ hasText: "已发布所选章节" });
    const path = await published.getByRole("link", { name: heading }).getAttribute("href");
    assert.equal((await api(owner, "/api/publication")).live.previousId, baselineId);

    const guest = await site.newPage("guest");
    await goto(guest, path);
    await guest.getByRole("heading", { name: heading }).waitFor();
    await guest.getByText(copy, { exact: true }).waitFor();

    await goto(owner, "/manage?tab=history");
    await manageTabs(owner).getByRole("button", { name: "发布历史", pressed: true }).waitFor();
    await owner.getByLabel("选择要恢复的基础快照").selectOption(baselineId);
    const impact = owner.locator('[aria-label="恢复影响"]');
    await impact.getByText(heading, { exact: true }).waitFor();
    await owner.getByRole("button", { name: "确认恢复此快照" }).click();
    await owner.getByRole("status").filter({ hasText: "已恢复所选基础快照" }).waitFor();
    assert.equal((await api(owner, "/api/publication")).live.id, baselineId);
    const removed = await guest.request.get(path, { maxRedirects: 0 });
    assert.equal(removed.status(), 404);
  });
});
