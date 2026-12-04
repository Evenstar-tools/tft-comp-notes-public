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

    for (const [role, label, displayName] of [
      ["viewer", "只读", "小林"],
      ["editor", "编辑", "小王"],
      ["publisher", "发布", "小明"],
    ]) {
      const { member, link, password } = await inviteAndJoin(site, owner, role, "tester-" + role, displayName, label);
      const tabs = manageTabs(member);
      assert.equal(await tabs.getByRole("button", { name: "成员", exact: true }).count(), 0, label);
      await api(member, "/api/members", { status: 403 });

      if (role === "publisher") {
        await tabs.getByRole("button", { name: "网页攻略", exact: true }).waitFor();
        const { path } = await createGuide(member);
        const guest = await site.newPage("guest");
        await goto(guest, path);
        await guest.getByRole("heading", { name: guideTitle, exact: true }).waitFor();
      } else {
        // Every member may read the web guide list; only 「发布」 gets the create and publish controls.
        await tabs.getByRole("button", { name: "网页攻略", exact: true }).click();
        const guides = member.getByRole("region", { name: "网页攻略", exact: true });
        await guides.waitFor();
        assert.equal(await guides.getByRole("button", { name: /新建|发布/ }).count(), 0, label);
        await tabs.getByRole("button", { name: "飞书待发布章节" }).click();
        await member.getByText("当前身份可以查看，发布、同步和恢复需要「发布」身份。").waitFor();
        assert.equal(await member.getByRole("button", { name: "同步飞书草稿" }).count(), 0);
        await api(member, "/api/web-guides", {
          method: "POST", data: { action: "publish", slug: "e2e-role-check", revision: 1, confirmWarnings: false }, status: 403,
        });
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
