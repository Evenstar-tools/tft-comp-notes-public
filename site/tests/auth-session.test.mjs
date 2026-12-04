import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Server modules use extensionless relative imports (resolved by Next). The
// mocked next/headers serves whatever cookies the current test sets.
const dataModule = source => "data:text/javascript," + encodeURIComponent(source);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/headers") return next(dataModule(
      "export const cookies = () => new Map(Object.entries(globalThis.authTestCookies ?? {}).map(([k, v]) => [k, { value: v }]));",
    ), context);
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier) && context.parentURL?.includes("/server/"))
      return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const {
  createSession, readSession, revokeSession, sessionAbsoluteMs, sessionCookieName, sessionIdleMs, sessionTouchMs,
} = await import("../server/auth/session.ts");
const { ensureOwnerUser, legacyOwnerId } = await import("../server/auth/users.ts");
const { database, getDatabaseClient } = await import("../server/runtime-db.ts");
const { currentUser, requireOwner } = await import("../server/access.ts");
const { newOwnerSession, ownerCookieName } = await import("../server/owner-session.ts");

const now = 1_800_000_000_000;

let databases = 0;
async function withDatabase(run) {
  const saved = { url: process.env.DATABASE_URL, token: process.env.DATABASE_AUTH_TOKEN, code: process.env.OWNER_ACCESS_CODE };
  process.env.DATABASE_URL = "file::memory:";
  // runtime-db caches its client by URL and token; a fresh token gives each
  // test its own in-memory database (file: URLs ignore the token).
  process.env.DATABASE_AUTH_TOKEN = `test-${++databases}`;
  process.env.OWNER_ACCESS_CODE = "auth-session-test";
  const client = await getDatabaseClient();
  try {
    await run();
  } finally {
    client.close();
    globalThis.authTestCookies = undefined;
    for (const [key, value] of [["DATABASE_URL", saved.url], ["DATABASE_AUTH_TOKEN", saved.token], ["OWNER_ACCESS_CODE", saved.code]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const sessionRow = token => database().prepare("SELECT * FROM sessions").all().then(({ results }) => {
  assert.equal(results.length, 1);
  assert.ok(!JSON.stringify(results).includes(token.slice(3)), "the raw token is never stored");
  return results[0];
});

test("ensureOwnerUser keeps the existing owner id and is idempotent", async () => {
  await withDatabase(async () => {
    assert.equal(await ensureOwnerUser(now), legacyOwnerId);
    assert.equal(await ensureOwnerUser(now + 1), legacyOwnerId);
    const users = await database().prepare("SELECT id,display_name,status,created_at FROM users").all();
    assert.deepEqual(users.results.map(row => ({ ...row })), [
      { id: legacyOwnerId, display_name: "站主", status: "active", created_at: now },
    ]);
    const identities = await database().prepare("SELECT provider,subject,user_id FROM user_identities").all();
    assert.deepEqual(identities.results.map(row => ({ ...row })), [{ provider: "breakglass", subject: "owner", user_id: legacyOwnerId }]);
  });
  await withDatabase(async () => {
    // An imported site with another owner id keeps it, so its teams stay owned.
    await database().prepare("INSERT INTO settings (key,value) VALUES ('owner_id','imported-owner')").run();
    assert.equal(await ensureOwnerUser(now), "imported-owner");
  });
});

test("sessions slide with use, expire when idle or past the absolute limit, and can be revoked", async () => {
  await withDatabase(async () => {
    const owner = await ensureOwnerUser(now);
    const token = await createSession(owner, "Mozilla/5.0 test", now);
    assert.match(token, /^v2\.[A-Za-z0-9_-]{43}$/);
    const row = await sessionRow(token);
    assert.equal(row.user_agent, "Mozilla/5.0 test");
    assert.equal((await database().prepare("SELECT last_login_at FROM users").first()).last_login_at, now);

    assert.deepEqual(await readSession(token, now + 1000), { userId: owner, displayName: "站主" });
    // Within the touch interval nothing is written.
    assert.equal((await sessionRow(token)).last_seen_at, now);
    // After it, the idle deadline moves forward.
    const later = now + sessionTouchMs;
    await readSession(token, later);
    assert.equal((await sessionRow(token)).expires_at, later + sessionIdleMs);
    assert.equal(await readSession(token, later + sessionIdleMs), null, "idle sessions expire");

    for (const invalid of [undefined, "", "v1.abc", token + "x", "v2." + "A".repeat(43)])
      assert.equal(await readSession(invalid, now), null);

    assert.equal(await revokeSession(token, now + 2000), true);
    assert.equal(await readSession(token, now + 3000), null);
    assert.equal(await revokeSession(token, now + 4000), false);
  });
});

test("an active session stops at the absolute limit and when the user is disabled", async () => {
  await withDatabase(async () => {
    const owner = await ensureOwnerUser(now);
    const token = await createSession(owner, null, now);
    let at = now;
    while (at + sessionIdleMs / 2 < now + sessionAbsoluteMs) {
      at += sessionIdleMs / 2;
      assert.ok(await readSession(token, at), "kept alive by use");
    }
    assert.equal(await readSession(token, now + sessionAbsoluteMs), null);

    const fresh = await createSession(owner, null, now);
    await database().prepare("UPDATE users SET status='disabled' WHERE id=?").bind(owner).run();
    assert.equal(await readSession(fresh, now + 1000), null);
  });
});

test("a new sign-in removes expired and revoked sessions", async () => {
  await withDatabase(async () => {
    const owner = await ensureOwnerUser(now);
    const revoked = await createSession(owner, null, now);
    await revokeSession(revoked, now);
    await createSession(owner, null, now);
    await createSession(owner, null, now + sessionIdleMs + 1);
    const rows = await database().prepare("SELECT created_at FROM sessions").all();
    assert.deepEqual(rows.results.map(row => row.created_at), [now + sessionIdleMs + 1]);
  });
});

test("requireOwner accepts the owner's server session and earlier signed cookies", async () => {
  await withDatabase(async () => {
    const owner = await ensureOwnerUser();
    globalThis.authTestCookies = { [sessionCookieName]: await createSession(owner, null) };
    assert.deepEqual(await requireOwner(), { userId: owner, displayName: "站主", role: "owner" });

    // A session of another account is not the owner.
    await database().prepare("INSERT INTO users (id,display_name,status,created_at) VALUES ('member','成员','active',?)").bind(now).run();
    globalThis.authTestCookies = { [sessionCookieName]: await createSession("member", null) };
    await assert.rejects(requireOwner(), { status: 401 });
    assert.equal(await currentUser(), null);

    // Owners signed in before the switch keep their signed v1 cookie until it expires.
    globalThis.authTestCookies = { [ownerCookieName]: newOwnerSession() };
    assert.deepEqual(await requireOwner(), { userId: owner, displayName: "站主", role: "owner" });

    globalThis.authTestCookies = {};
    await assert.rejects(requireOwner(), { status: 401 });
  });
});
