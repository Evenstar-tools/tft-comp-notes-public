import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

// Server modules use extensionless relative imports (resolved by Next); map
// them to their .ts files for node --experimental-strip-types.
registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier) && context.parentURL?.includes("/server/"))
      return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const {
  checkLoginAllowed,
  clearLoginFailures,
  failureWindowMs,
  lockoutMs,
  loginClientKey,
  maxFailuresPerClient,
  recordLoginFailure,
  resetLoginThrottleMemory,
} = await import("../server/login-throttle.ts");
const { database, getDatabaseClient } = await import("../server/runtime-db.ts");

const now = 1_700_000_000_000;

async function withDatabase(url, run) {
  const prevUrl = process.env.DATABASE_URL;
  const prevToken = process.env.DATABASE_AUTH_TOKEN;
  let client;
  try {
    if (url === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = url;
    delete process.env.DATABASE_AUTH_TOKEN;
    resetLoginThrottleMemory();
    if (url) client = await getDatabaseClient();
    await run();
  } finally {
    client?.close();
    resetLoginThrottleMemory();
    if (prevUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevUrl;
    if (prevToken === undefined) delete process.env.DATABASE_AUTH_TOKEN;
    else process.env.DATABASE_AUTH_TOKEN = prevToken;
  }
}

async function exerciseClientLockout() {
  const key = "ip:client-a";
  for (let i = 0; i < maxFailuresPerClient - 1; i++) {
    await recordLoginFailure(key, now + i * 1000);
    assert.equal((await checkLoginAllowed(key, now + i * 1000)).allowed, true);
  }
  await recordLoginFailure(key, now + 5000);
  const blocked = await checkLoginAllowed(key, now + 6000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0 && blocked.retryAfterSeconds <= lockoutMs / 1000);
  assert.equal((await checkLoginAllowed("ip:client-b", now + 6000)).allowed, true, "other clients stay allowed");
  assert.equal((await checkLoginAllowed(key, now + 5000 + lockoutMs + 1)).allowed, true, "lockout expires");

  await recordLoginFailure(key, now + 7000);
  await clearLoginFailures(key, now + 7000);
  assert.equal((await checkLoginAllowed(key, now + 7000)).allowed, true, "success clears the client");
}

async function exerciseWindowReset() {
  const key = "ip:slow";
  for (let i = 0; i < maxFailuresPerClient - 1; i++) await recordLoginFailure(key, now);
  // A failure after the window starts a fresh count instead of locking.
  await recordLoginFailure(key, now + failureWindowMs + 1);
  assert.equal((await checkLoginAllowed(key, now + failureWindowMs + 2)).allowed, true);
}

async function exerciseIndependentClients() {
  for (let i = 0; i < 60; i++) await recordLoginFailure(`ip:other-${i}`, now);
  assert.equal((await checkLoginAllowed("ip:owner", now)).allowed, true);
}

async function exerciseConcurrentFailures() {
  const key = "ip:parallel";
  const thresholdTime = now + failureWindowMs - 1000;
  await recordLoginFailure(key, now);
  await Promise.all(Array.from({ length: maxFailuresPerClient }, () => recordLoginFailure(key, thresholdTime)));
  assert.deepEqual(await checkLoginAllowed(key, thresholdTime), { allowed: false, retryAfterSeconds: lockoutMs / 1000 });
  await recordLoginFailure(key, thresholdTime + 4000);
  // The lock survives the original counting window and expires on schedule.
  assert.equal((await checkLoginAllowed(key, thresholdTime + 4000)).retryAfterSeconds, lockoutMs / 1000 - 4);
  assert.equal((await checkLoginAllowed(key, thresholdTime + lockoutMs)).allowed, true);
}

test("login throttle without a database keeps separate clients and preserves the lockout window", async () => {
  await withDatabase(undefined, async () => {
    await exerciseClientLockout();
    await exerciseWindowReset();
    await exerciseIndependentClients();
    await exerciseConcurrentFailures();
  });
});

test("login throttle with a database stores shared counters in login_attempts", async () => {
  await withDatabase("file::memory:", async () => {
    await exerciseClientLockout();
    await exerciseWindowReset();
    await exerciseIndependentClients();
    await exerciseConcurrentFailures();

    // Counters live in the database, not in this instance's memory.
    resetLoginThrottleMemory();
    assert.equal((await checkLoginAllowed("ip:parallel", now + failureWindowMs)).allowed, false);
    const rows = await database().prepare("SELECT key FROM login_attempts WHERE key LIKE 'ip:%' LIMIT 1").all();
    assert.match(rows.results[0].key, /^ip:/);
  });
});

test("login client key prefers the EdgeOne edge address and never stores raw IPs", () => {
  const request = headers => new Request("https://example.test/api/session", { headers });
  const edge = loginClientKey(request({ "eo-connecting-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1" }));
  assert.equal(edge, loginClientKey(request({ "eo-connecting-ip": "203.0.113.9", "x-forwarded-for": "10.0.0.1" })));
  assert.notEqual(edge, loginClientKey(request({ "x-forwarded-for": "198.51.100.1" })));
  assert.equal(loginClientKey(request({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })),
    loginClientKey(request({ "x-forwarded-for": "10.0.0.1" })));
  assert.doesNotMatch(edge, /203\.0\.113\.9/);
});
