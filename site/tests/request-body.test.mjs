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

const { readJsonBody } = await import("../server/request-body.ts");

const post = (body, headers = {}) => new Request("https://example.test/api", { method: "POST", body, headers });

test("readJsonBody parses JSON, maps malformed or empty bodies to null", async () => {
  assert.deepEqual(await readJsonBody(post('{"a":1}'), 100), { a: 1 });
  assert.equal(await readJsonBody(post("{not json"), 100), null);
  assert.equal(await readJsonBody(post(""), 100), null);
});

test("readJsonBody rejects bodies over the limit by header and by actual size", async () => {
  await assert.rejects(readJsonBody(post("{}", { "content-length": "5000" }), 4096), { status: 413 });
  // Multi-byte characters count by UTF-8 bytes, not string length.
  await assert.rejects(readJsonBody(post(JSON.stringify({ text: "阵".repeat(40) })), 100), { status: 413 });
});

test("readJsonBody stops reading once a streaming body exceeds its limit", async () => {
  const chunk = new TextEncoder().encode("ab");
  let reads = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      reads += 1;
      controller.enqueue(chunk);
      if (reads === 3) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  }, { highWaterMark: 0 });
  const request = new Request("https://example.test/api", { method: "POST", body, duplex: "half" });

  await assert.rejects(readJsonBody(request, 3), { status: 413 });
  assert.equal(reads, 2);
  assert.equal(cancelled, true);
});

test("readJsonBody accepts a JSON body exactly at the byte limit", async () => {
  const body = new TextEncoder().encode(JSON.stringify({ text: "阵" }));
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(body.subarray(0, 10));
      controller.enqueue(body.subarray(10));
      controller.close();
    },
  });
  const request = new Request("https://example.test/api", { method: "POST", body: stream, duplex: "half" });

  assert.deepEqual(await readJsonBody(request, body.byteLength), { text: "阵" });
});
