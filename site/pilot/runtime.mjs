import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { candidate } from "./base.mjs";

const output = "out/position-pilot";
const shared = { bundle: true, format: "esm", target: "es2022", minify: true, platform: "browser",
  external: ["cloudflare:workers","node:async_hooks"], logLevel: "error", define: { "process.env.NODE_ENV": '"production"' } };
const origin = { name: "built-site", setup(plugin) {
  plugin.onResolve({ filter: /cloudflare-worker\.mjs$/ }, () => ({ path: "./index.js", external: true }));
} };
const fallback = { name: "static-only", setup(plugin) {
  plugin.onResolve({ filter: /^vinext\/server\/fetch-handler$/ }, () => ({ path: "unavailable", namespace: "preview" }));
  plugin.onLoad({ filter: /.*/, namespace: "preview" }, () => ({
    contents: 'export default { fetch: () => new Response("该路径未进入试点", {status:404}) };',
  }));
} };

export async function compile(ui = true) {
  await mkdir(output, { recursive: true });
  const sources = ["admin", "guest"];
  if (ui) {
    const styles = await Promise.all(["app/globals.css", "app/interface.css", "app/guide-reading.css",
      "app/season.css", "pilot/app.css", "pilot/inspector.css","pilot/authoring.css","pilot/topics.css","pilot/review.css"].map(path => readFile(path, "utf8")));
    await writeFile(output + "/app.css", styles.join("\n").replace(/^@(import|source) .*?;$/gm, ""));
    await build({ ...shared, entryPoints: ["pilot/app.tsx"], outfile: output + "/app.js", jsx: "automatic" });
  }
  return Promise.all(sources.map(async name => {
    const result = await build({ ...shared, entryPoints: ["pilot/" + name + ".mjs"], write: false, plugins: [ui ? origin : fallback] });
    const script = result.outputFiles[0].text;
    await writeFile(output + "/" + name + ".mjs", script);
    return script;
  }));
}

const types = { ".css": "text/css", ".html": "text/html", ".js": "application/javascript",
  ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".avif": "image/avif" };
export function assets(admin, directory) {
  return async request => {
    const path = new URL(request.url).pathname;
    const root = directory ?? (admin && path === "/index.html" ? "pilot" :
      admin && ["/app.js", "/app.css"].includes(path) ? output : "out/position-preview/client");
    const filename = resolve(root, "." + path);
    const mime = types[extname(filename)];
    if (!mime || !filename.startsWith(resolve(root) + sep)) return new Response(null, { status: 404 });
    try {
      return new Response(await readFile(filename), { headers: { "Content-Type": mime, "Cache-Control": "no-store" } });
    } catch { return new Response(null, { status: 404 }); }
  };
}

export const guest = "http://127.0.0.1:19787", admin = "http://localhost:19786";
export async function start({ code, store = false, compiled, board, flags = {}, ui = true, sockets = true } = {}) {
  board ??= await candidate();
  const [owner, reader] = compiled ?? await compile(ui);
  const common = { modules: true, compatibilityFlags: ["nodejs_als"], compatibilityDate: "2026-12-20", outboundService: () => new Response(null, { status: 403 }) };
  // Browser trials use the actual site for application routes such as the player editor.
  // Storage-only tests use the small isolated reader without starting the app server.
  const modulesRoot = resolve("out/position-preview/server");
  const entry = ui ? { modulesRoot, modules: [
    { type: "ESModule", path: resolve(modulesRoot, "gate.mjs"), contents: reader },
    ...(await readdir(modulesRoot, { recursive: true })).filter(name =>
      name.endsWith(".js") && !name.startsWith(".wrangler")).map(path => ({
        type: "ESModule", path: resolve(modulesRoot, path),
      })),
  ] } : { script: reader };
  // Only the public editor's existing gear-stat reads may leave this local pair.
  async function gearStats(request) {
    const url = new URL(request.url);
    if (url.origin !== "https://api-hc.metatft.com" || request.method !== "GET" ||
        !/^\/(tft-explorer-api\/unit_builds|tft-stat-api)\//.test(url.pathname)) return new Response(null, { status: 403 });
    return fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json", Referer: "https://www.metatft.com/" } });
  }
  const options = convertV4MiniflareOptions({ host: "127.0.0.1", port: sockets ? 19787 : 0,
    workers: [
      { ...common, name: "guest", ...entry, outboundService: gearStats, bindings: { GUEST_ORIGIN: guest, ADMIN_ORIGIN: admin }, serviceBindings: {
        PUBLISHED: { name: "owner", entrypoint: "PublishedPositions" }, ASSETS: assets(false),
      } },
      { ...common, name: "owner", script: owner,
        unsafeDirectSockets: sockets ? [{ host: "127.0.0.1", port: 19786 }] : [],
        d1Databases: { DB: "position-test-only" }, serviceBindings: { ASSETS: assets(true) },
        bindings: { ADMIN_ORIGIN: admin, GUEST_ORIGIN: guest, BOARD: JSON.stringify(board),
          OWNER_ACCESS_CODE: code ?? "", SESSION_SECRET: randomBytes(36).toString("base64url"), ...flags },
      },
    ] });
  // Miniflare 5 configures persistence on the instance, outside per-worker legacy options.
  const mf = new Miniflare({ ...options, logRequests: false, ...(store && { resourcePersistencePath: resolve(store) }) });
  try {
    await mf.ready;
    const db = await mf.getD1Database("DB", "owner");
    const schema = await readFile("pilot/schema.sql", "utf8");
    await db.batch(schema.split(";").map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
    return { mf, db, board, owner: await mf.getWorker("owner"), reader: await mf.getWorker("guest") };
  } catch (error) { await mf.dispose(); throw error; }
}
