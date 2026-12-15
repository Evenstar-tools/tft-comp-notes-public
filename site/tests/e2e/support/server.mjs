import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { isolateBuild } from "../../../scripts/isolate-build.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

export const ownerCode = "owner-pass-123";
const siteDir = fileURLToPath(new URL("../../../", import.meta.url));
const preload = new URL("./fake-feishu.mjs", import.meta.url).href;
const artifacts = join(siteDir, "test-results", "e2e");
const host = "127.0.0.1";

async function freePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, host, resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(origin, processState, signal) {
  const deadline = Date.now() + 30_000;
  let lastFailure;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (processState.error) throw processState.error;
    if (processState.exit) throw new Error("next start 已退出 " + processState.exit);
    try {
      const response = await fetch(origin + "/api/session", { signal: AbortSignal.timeout(1000), redirect: "error" });
      if (response.ok) {
        const session = await response.json();
        assert.equal(session.databaseConfigured, true);
        assert.equal(session.loginConfigured, true);
        return;
      }
      lastFailure = new Error("GET /api/session HTTP " + response.status);
    } catch (error) {
      lastFailure = error;
    }
    await delay(100, undefined, { signal });
  }
  throw new Error("next start 等待就绪超时 " + origin, { cause: lastFailure });
}

export async function withSite(t, name, run) {
  const temp = await mkdtemp(join(tmpdir(), "tft-e2e-"));
  const stateFile = join(temp, "feishu.json");
  const logFile = join(temp, "next.log");
  const databaseUrl = pathToFileURL(join(temp, "tft.db")).href;
  const pages = [];
  const pageErrors = [];
  const consoleErrors = [];
  const expectedHttpErrors = new WeakMap();
  const processState = {};
  let browser, child, closed, build;
  const stop = () => child?.kill();
  try {
    build = await isolateBuild(join(siteDir, ".next"), join(siteDir, "out"));
    const port = await freePort();
    const origin = "http://" + host + ":" + port;
    const log = await open(logFile, "w");
    try {
      child = spawn(process.execPath, ["--import", preload, "node_modules/next/dist/bin/next", "start", "-H", host, "-p", String(port)], {
        cwd: siteDir,
        env: {
          ...process.env,
          NODE_ENV: "production",
          NODE_OPTIONS: "",
          NEXT_TELEMETRY_DISABLED: "1",
          TFT_E2E_BUILD: basename(build),
          SITE_ORIGIN: origin,
          OWNER_ACCESS_CODE: ownerCode,
          OWNER_SESSION_SECRET: "tft-e2e-local-session-secret",
          DATABASE_URL: databaseUrl,
          DATABASE_AUTH_TOKEN: "",
          MEDIA_DIRECTORY: join(temp, "media"),
          S3_ENDPOINT: "",
          EDGEONE_BLOB_STORE: "",
          FEISHU_APP_ID: "fake",
          FEISHU_APP_SECRET: "fake",
          FEISHU_DOCUMENT_ID: "fakedoc",
          FEISHU_LOGIN_ENABLED: "false",
          FAKE_FEISHU_STATE: stateFile,
        },
        stdio: ["ignore", log.fd, log.fd],
        windowsHide: true,
      });
      closed = new Promise(resolve => child.once("close", resolve));
      child.once("error", error => { processState.error = error; });
      child.once("exit", (code, signal) => { processState.exit = String(signal ?? code); });
      process.once("exit", stop);
      t.signal.addEventListener("abort", stop, { once: true });
    } finally {
      await log.close();
    }
    await waitForServer(origin, processState, t.signal);
    browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE " + host] });
    const newPage = async (label, options) => {
      const context = await browser.newContext({
        baseURL: origin,
        viewport: { width: 1440, height: 900 },
        serviceWorkers: "block",
        ...options,
      });
      context.setDefaultTimeout(15_000);
      context.setDefaultNavigationTimeout(20_000);
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      context.on("page", page => {
        const pageLabel = label + "-" + pages.length;
        pages.push({ label: pageLabel, page });
        page.on("pageerror", error => pageErrors.push(pageLabel + " " + page.url() + "\n" + error.stack));
        page.on("console", message => {
          if (message.type() === "error") {
            // Chromium logs a resource failure for a deliberately conflicting write.
            // Consume only the registered response, on its own page and endpoint.
            const expected = expectedHttpErrors.get(page);
            if (expected && message.location().url === expected.url &&
              message.text().startsWith("Failed to load resource: the server responded with a status of " + expected.status + " ")) {
              expectedHttpErrors.delete(page);
              return;
            }
            consoleErrors.push(pageLabel + " " + (message.location().url || page.url()) + " " + message.text());
          }
        });
      });
      return context.newPage();
    };
    await run({
      origin, databaseUrl, newPage,
      async expectHttpError(page, path, method, status, trigger) {
        const url = new URL(path, origin).href;
        expectedHttpErrors.set(page, { url, status });
        const [response] = await Promise.all([
          page.waitForResponse(r => r.url() === url && r.request().method() === method),
          trigger(),
        ]);
        assert.equal(response.status(), status, method + " " + path);
      },
      async appendFeishu(blocks) {
        const author = await readFile(stateFile + ".author", "utf8");
        const response = await fetch(author + "/append", {
          method: "POST", body: JSON.stringify({ blocks }), redirect: "error",
        });
        assert.equal(response.status, 200);
        return response.json();
      },
      async assertFakeFeishuRead() {
        const state = JSON.parse(await readFile(stateFile, "utf8"));
        assert.ok(state.documentReads > 0, "应用同步飞书后应写入假飞书状态文件");
      },
    });
    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] }, "浏览器页面和控制台错误");
  } catch (error) {
    await mkdir(artifacts, { recursive: true });
    const output = await mkdtemp(join(artifacts, name + "-"));
    const diagnostics = await Promise.allSettled([
      ...pages.filter(({ page }) => !page.isClosed()).map(({ label, page }) =>
        page.screenshot({ path: join(output, label + ".png"), timeout: 5000 })),
      copyFile(logFile, join(output, "next.log")),
    ]);
    for (const result of diagnostics) {
      if (result.status === "rejected") t.diagnostic("诊断文件保存失败 " + result.reason.message);
    }
    const log = await readFile(logFile, "utf8").catch(() => "");
    t.diagnostic("Next 日志末尾");
    for (const line of (log.trimEnd() || "无输出").split(/\r?\n/).slice(-30)) t.diagnostic(line);
    for (const message of [...pageErrors, ...consoleErrors]) t.diagnostic(message);
    t.diagnostic("失败诊断 " + output);
    throw error;
  } finally {
    try {
      await browser?.close();
    } finally {
      stop();
      process.off("exit", stop);
      t.signal.removeEventListener("abort", stop);
      await closed;
      await Promise.all([temp, build].filter(Boolean).map(path =>
        rm(path, { recursive: true, force: true, maxRetries: 5 })));
    }
  }
}
