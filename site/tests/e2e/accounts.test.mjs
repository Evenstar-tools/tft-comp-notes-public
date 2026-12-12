import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuide, guideTitle } from "./support/boards.mjs";
import { api, goto, inviteAndJoin, manageTabs, signIn, signOut } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("账号：站主与成员登录、退出、一次性邀请及发布权限", async t => {
  await withSite(t, "accounts", async site => {
    const owner = await site.newPage("owner");
    await signIn(owner);
    assert.equal((await api(owner, "/api/session")).user.role, "owner");
    await manageTabs(owner).getByRole("button", { name: "成员", exact: true }).waitFor();
    await signOut(owner);
    await goto(owner, "/manage");
    await owner.getByRole("button", { name: "登录", exact: true }).waitFor();
    assert.equal(await manageTabs(owner).count(), 0);
    await signIn(owner);

    let publishedSlug;
    for (const [role, label, displayName] of [
      ["publisher", "发布", "小明"],
      ["viewer", "只读", "小林"],
      ["editor", "编辑", "小王"],
    ]) {
      const { member, link, password } = await inviteAndJoin(site, owner, role, "tester-" + role, displayName, label);
      const tabs = manageTabs(member);
      const webGuides = tabs.getByRole("button", { name: "网页攻略", exact: true });
      assert.equal(await tabs.getByRole("button", { name: "成员", exact: true }).count(), 0, label);
      await api(member, "/api/members", { status: 403 });

      if (role === "publisher") {
        await webGuides.waitFor();
        const { path } = await createGuide(member);
        publishedSlug = path.slice("/guides/".length);
        const guest = await site.newPage("guest");
        await goto(guest, path);
        await guest.getByRole("heading", { name: guideTitle, exact: true }).waitFor();
      } else {
        await webGuides.click();
        const panel = member.getByRole("region", { name: "网页攻略", exact: true });
        const openGuide = panel.getByRole("button", { name: "打开 " + guideTitle, exact: true });
        await openGuide.waitFor();
        assert.equal(await panel.getByRole("link", { name: "去编辑器新建", exact: true }).count(), 0, label);
        assert.equal(await panel.getByRole("button", { name: "从阵容库新建多棋盘攻略", exact: true }).count(), 0, label);
        await openGuide.click();
        await panel.getByRole("heading", { name: guideTitle, exact: true }).waitFor();
        const history = panel.getByRole("region", { name: "编辑历史" });
        await history.getByRole("button", { name: "历史", exact: true }).click();
        await history.getByRole("button", { name: /发布/ }).waitFor();
        assert.equal(await member.getByRole("button", { name: "发布上线", exact: true }).count(), 0, label);
        const { revision, draft } = await api(member, "/api/web-guides?slug=" + encodeURIComponent(publishedSlug));
        const reading = panel.getByRole("region", { name: "攻略草稿" });
        await reading.getByText(draft.summary, { exact: true }).waitFor();
        await reading.getByRole("heading", { name: /默认棋盘/ }).waitFor();
        await reading.getByText(/艾希 · .*主C/).waitFor();
        await panel.getByRole("region", { name: "发布前检查" }).waitFor();
        assert.equal(await reading.getByRole("textbox").count(), 0, label);
        await api(member, "/api/web-guides", {
          method: "POST", data: { action: "publish", slug: publishedSlug, revision, confirmWarnings: false }, status: 403,
        });

        await tabs.getByRole("button", { name: "飞书预览" }).click();
        await member.getByText("当前身份可以查看，发布、同步和恢复需要「发布」身份。").waitFor();
        assert.equal(await member.getByRole("button", { name: "同步飞书草稿" }).count(), 0);
      }

      if (role === "editor") {
        await signOut(member);
        await api(member, "/api/invitations?" + link.searchParams, { status: 404 });
        await signIn(member, { login: "TESTER-EDITOR", password });
        assert.equal((await api(member, "/api/session")).user.displayName, displayName);
      }
    }
  });
});
