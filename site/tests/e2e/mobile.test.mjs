import { test } from "node:test";
import { assertNoHorizontalOverflow, goto, guidePath, manageTabs, mobile, signIn } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("手机 390px：首页、攻略与发布管理无横向溢出", async t => {
  await withSite(t, "mobile", async site => {
    const guest = await site.newPage("mobile-guest", { viewport: mobile });
    await goto(guest, "/");
    await guest.getByRole("main").getByRole("link", { name: "本版推荐", exact: true }).waitFor();
    await assertNoHorizontalOverflow(guest);

    await goto(guest, guidePath);
    await guest.getByRole("heading", { level: 1 }).waitFor();
    await assertNoHorizontalOverflow(guest);

    const owner = await site.newPage("mobile-owner", { viewport: mobile });
    await signIn(owner);
    await owner.getByText("暂无已保存的网页草稿。").waitFor();
    await assertNoHorizontalOverflow(owner);
    await manageTabs(owner).getByRole("button", { name: "网页攻略" }).click();
    await owner.getByText("还没有网页攻略。").waitFor();
    await assertNoHorizontalOverflow(owner);
  });
});
