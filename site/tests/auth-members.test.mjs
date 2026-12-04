import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const dataModule = source => "data:text/javascript," + encodeURIComponent(source);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/headers") return next(dataModule(
      "export const cookies = () => new Map(Object.entries(globalThis.membersTestCookies ?? {}).map(([k, v]) => [k, { value: v }]));",
    ), context);
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier) && context.parentURL?.includes("/server/"))
      return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const { can, permissionsOf, roles } = await import("../domain/roles.ts");
const { hashPassword, normalizeLoginName, verifyPassword } = await import("../server/auth/passwords.ts");
const members = await import("../server/auth/members.ts");
const { listAudit } = await import("../server/auth/audit.ts");
const { createSession, readSession, sessionCookieName } = await import("../server/auth/session.ts");
const { ensureOwnerUser } = await import("../server/auth/users.ts");
const { feishuUser, newFeishuLogin, readFeishuState, safeNext } = await import("../server/auth/feishu-login.ts");
const { database, getDatabaseClient } = await import("../server/runtime-db.ts");
const { requirePermission } = await import("../server/access.ts");

const now = 1_800_000_000_000;
let databases = 0;
async function withDatabase(run) {
  const saved = { url: process.env.DATABASE_URL, token: process.env.DATABASE_AUTH_TOKEN };
  process.env.DATABASE_URL = "file::memory:";
  // runtime-db caches its client by URL and token: a fresh token is a fresh database.
  process.env.DATABASE_AUTH_TOKEN = `members-${++databases}`;
  const client = await getDatabaseClient();
  try {
    const ownerId = await ensureOwnerUser(now);
    await run({ owner: { userId: ownerId, displayName: "站主" } });
  } finally {
    client.close();
    globalThis.membersTestCookies = undefined;
    for (const [key, value] of [["DATABASE_URL", saved.url], ["DATABASE_AUTH_TOKEN", saved.token]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
const tokenOf = link => link.token;

test("roles include the ones below them", () => {
  assert.deepEqual(roles, ["viewer", "editor", "reviewer", "publisher", "owner"]);
  assert.deepEqual(permissionsOf("viewer"), ["draft:read"]);
  assert.deepEqual(permissionsOf("editor"), ["draft:read", "draft:write"]);
  assert.deepEqual(permissionsOf("publisher"), ["draft:read", "draft:write", "publish", "export"]);
  assert.equal(can("owner", "members:manage"), true);
  assert.equal(can("publisher", "members:manage"), false);
  assert.equal(can(null, "draft:read"), false);
});

test("passwords are salted hashes and login names are normalized", async () => {
  const first = await hashPassword("correct horse");
  const second = await hashPassword("correct horse");
  assert.notEqual(first, second);
  assert.match(first, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword("correct horse", first), true);
  assert.equal(await verifyPassword("wrong horse", first), false);
  assert.equal(await verifyPassword("correct horse", "plain"), false);
  assert.equal(normalizeLoginName("  Xiao.Wang "), "xiao.wang");
  for (const bad of ["ab", "中文名", "-start", "a".repeat(33), 5]) assert.equal(normalizeLoginName(bad), null);
});

test("an invitation link joins once with a password and the role it was made for", async () => {
  await withDatabase(async ({ owner }) => {
    const invite = await members.inviteMember(owner, "editor", "小王", now);
    const described = await members.describeInvitation(tokenOf(invite), now);
    assert.deepEqual({ role: described.role, reset: described.reset }, { role: "editor", reset: false });

    await assert.rejects(members.acceptWithPassword({ token: tokenOf(invite), loginName: "x", displayName: "小王", password: "12345678" }, now),
      { status: 400 });
    await assert.rejects(members.acceptWithPassword({ token: tokenOf(invite), loginName: "xiaowang", displayName: "小王", password: "short" }, now),
      { status: 400 });
    const member = await members.acceptWithPassword({ token: tokenOf(invite), loginName: "XiaoWang", displayName: "小王", password: "pass-1234" }, now);
    assert.equal(await members.roleOfUser(member.userId), "editor");
    const stored = await members.userByLoginName("xiaowang");
    assert.equal(await verifyPassword("pass-1234", stored.passwordHash), true);
    assert.ok(!(await database().prepare("SELECT * FROM invitations").all()).results.some(row => row.id === tokenOf(invite)),
      "only the token hash is stored");

    await assert.rejects(members.acceptWithPassword({ token: tokenOf(invite), loginName: "other", displayName: "又一次", password: "pass-1234" }, now),
      { status: 404 }, "a link works once");
    const second = await members.inviteMember(owner, "viewer", null, now);
    await assert.rejects(members.acceptWithPassword({ token: tokenOf(second), loginName: "xiaowang", displayName: "重名", password: "pass-1234" }, now),
      { status: 409 }, "login names are unique");
    assert.ok(await members.describeInvitation(tokenOf(second), now), "a failed attempt leaves the link usable");
    assert.equal(await members.describeInvitation(tokenOf(second), now + members.invitationLifetimeMs), null, "links expire");
    await members.revokeInvitation(owner, (await members.listInvitations(now)).find(row => !row.usedAt).id, now);
    assert.equal(await members.describeInvitation(tokenOf(second), now), null, "revoked links stop working");

    const log = await listAudit();
    assert.deepEqual(log.map(entry => entry.action).sort(), ["invite.create", "invite.create", "invite.revoke", "member.join"]);
  });
});

test("a reset link sets a new password and signs the member out everywhere", async () => {
  await withDatabase(async ({ owner }) => {
    const invite = await members.inviteMember(owner, "publisher", null, now);
    const member = await members.acceptWithPassword({ token: invite.token, loginName: "lead", displayName: "主编", password: "first-pass" }, now);
    const session = await createSession(member.userId, null, now);
    const reset = await members.resetLink(owner, member.userId, now + 1);
    const described = await members.describeInvitation(reset.token, now + 2);
    assert.deepEqual({ reset: described.reset, loginName: described.loginName, displayName: described.displayName },
      { reset: true, loginName: "lead", displayName: "主编" });
    await members.acceptWithPassword({ token: reset.token, loginName: "lead", displayName: "ignored", password: "second-pass" }, now + 3);
    const stored = await members.userByLoginName("lead");
    assert.equal(await verifyPassword("second-pass", stored.passwordHash), true);
    assert.equal(stored.displayName, "主编");
    assert.equal(await readSession(session, now + 4), null);
    assert.equal(await members.roleOfUser(member.userId), "publisher", "a reset keeps the role");
  });
});

test("the owner account and the acting owner cannot be demoted or disabled; disabling signs out", async () => {
  await withDatabase(async ({ owner }) => {
    await assert.rejects(members.setMemberRole(owner, owner.userId, "viewer", now), { status: 409 });
    await assert.rejects(members.setMemberActive(owner, owner.userId, false, now), { status: 409 });
    const invite = await members.inviteMember(owner, "owner", null, now);
    const second = await members.acceptWithPassword({ token: invite.token, loginName: "coowner", displayName: "副站主", password: "co-owner-1" }, now);
    await assert.rejects(members.setMemberRole(second, second.userId, "viewer", now), { status: 409 }, "not oneself");
    await assert.rejects(members.setMemberRole(second, owner.userId, "viewer", now), { status: 409 }, "not the access-code account");

    const session = await createSession(second.userId, null, now);
    await members.setMemberRole(owner, second.userId, "viewer", now);
    assert.equal(await members.roleOfUser(second.userId), "viewer");
    await members.setMemberActive(owner, second.userId, false, now);
    assert.equal(await readSession(session, now + 1), null);
    assert.equal((await members.userByLoginName("coowner")).active, false);
    await members.setMemberActive(owner, second.userId, true, now);
    const list = await members.listMembers(now);
    assert.deepEqual(list.map(member => [member.displayName, member.role, member.breakglass, member.loginName]),
      [["站主", "owner", true, null], ["副站主", "viewer", false, "coowner"]]);
  });
});

test("requirePermission enforces each role", async () => {
  await withDatabase(async ({ owner }) => {
    const invite = await members.inviteMember(owner, "editor", null, now);
    const editor = await members.acceptWithPassword({ token: invite.token, loginName: "editor1", displayName: "编辑", password: "editor-123" }, now);
    globalThis.membersTestCookies = { [sessionCookieName]: await createSession(editor.userId, null) };
    assert.equal((await requirePermission(undefined, "draft:write")).role, "editor");
    await assert.rejects(requirePermission(undefined, "publish"), error => error.status === 403 && /编辑/.test(error.message));
    await assert.rejects(requirePermission(undefined, "members:manage"), { status: 403 });
    const write = new Request("http://127.0.0.1/api/teams", { method: "PUT", headers: { origin: "https://evil.example" } });
    await assert.rejects(requirePermission(write, "draft:write"), { status: 403 }, "same-origin check still applies");
  });
});

test("Feishu invitations, login lookup and binding keep one account per Feishu user", async () => {
  await withDatabase(async ({ owner }) => {
    const invite = await members.inviteMember(owner, "reviewer", null, now);
    const member = await members.acceptWithFeishu(invite.token, { openId: "ou_1", name: "飞书小李" }, now);
    assert.equal(member.displayName, "飞书小李");
    assert.equal(await members.roleOfUser(member.userId), "reviewer");
    assert.deepEqual(await members.userByFeishu("ou_1"), { userId: member.userId, displayName: "飞书小李", active: true });

    const again = await members.inviteMember(owner, "viewer", null, now);
    await assert.rejects(members.acceptWithFeishu(again.token, { openId: "ou_1", name: "x" }, now), { status: 409 });
    await members.bindFeishu(owner, { openId: "ou_owner" }, now);
    await members.bindFeishu(owner, { openId: "ou_owner" }, now);
    await assert.rejects(members.bindFeishu(owner, { openId: "ou_1" }, now), { status: 409 }, "taken by another member");
    await assert.rejects(members.bindFeishu(owner, { openId: "ou_other" }, now), { status: 409 }, "one Feishu account per member");
    await members.unbindFeishu(owner, member.userId, now);
    assert.equal(await members.userByFeishu("ou_1"), null);
  });
});

test("Feishu login state round-trips and only same-site return paths are kept", async () => {
  const saved = { id: process.env.FEISHU_APP_ID, secret: process.env.FEISHU_APP_SECRET, origin: process.env.SITE_ORIGIN };
  process.env.FEISHU_APP_ID = "cli_test";
  process.env.FEISHU_APP_SECRET = "secret";
  process.env.SITE_ORIGIN = "https://tftnotes.com";
  try {
    const request = new Request("http://127.0.0.1/api/auth/feishu/start");
    const login = newFeishuLogin(request, "invite", "token-1", "/manage?tab=account");
    const url = new URL(login.url);
    assert.equal(url.origin + url.pathname, "https://accounts.feishu.cn/open-apis/authen/v1/authorize");
    assert.equal(url.searchParams.get("redirect_uri"), "https://tftnotes.com/api/auth/feishu/callback");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    const state = readFeishuState(login.cookie);
    assert.equal(state.state, url.searchParams.get("state"));
    assert.deepEqual([state.mode, state.invite, state.next], ["invite", "token-1", "/manage?tab=account"]);
    assert.equal(readFeishuState("not-json"), null);
    for (const unsafe of ["https://evil.example", "//evil.example", "/\\evil", null]) assert.equal(safeNext(unsafe), "/manage");

    const calls = [];
    const fetcher = async (input, init) => {
      calls.push([String(input), init?.body ? JSON.parse(init.body) : init?.headers]);
      return Response.json(String(input).endsWith("/oauth/token") ? { code: 0, access_token: "u-token" }
        : { code: 0, data: { open_id: "ou_9", name: "测试" } });
    };
    assert.deepEqual(await feishuUser(request, "code-1", state.verifier, fetcher), { openId: "ou_9", name: "测试" });
    assert.equal(calls[0][1].code_verifier, state.verifier);
    assert.equal(calls[0][1].redirect_uri, "https://tftnotes.com/api/auth/feishu/callback");
    assert.equal(calls[1][1].Authorization, "Bearer u-token");
    await assert.rejects(feishuUser(request, "bad", "v", async () => Response.json({ code: 20003 })), { status: 502 });
  } finally {
    for (const [key, value] of [["FEISHU_APP_ID", saved.id], ["FEISHU_APP_SECRET", saved.secret], ["SITE_ORIGIN", saved.origin]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
