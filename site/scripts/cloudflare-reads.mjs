// Build public reads from the same Worker that will serve fallback requests.
// No production database or session data belongs in the static assets.
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { unstable_dev } from "wrangler";
import { cloudflareGuideRoutes, libraryReads } from "../domain/cloudflare-reads.mjs";
import { publicHomeQueries, publicReadPath, publicSlug } from "../domain/public-read.ts";

const json = async file => JSON.parse(await readFile(file, "utf8"));
const direct = new Set(await json(".home-guides/routes.json"));
const guides = cloudflareGuideRoutes(direct);
const terms = await json(".home-guides/terms.json");
const dist = process.env.TFT_POSITION_PREVIEW === "1" ? "out/position-preview" : "dist";
const config = dist + "/server/wrangler.json";
const built = await json(config);
if (process.env.DATABASE_URL || built.vars?.DATABASE_URL) throw Error("请在无数据库的公开构建环境运行");
// TFT_RENDERING bypasses ASSETS. Don't watch the output directory while
// writing hundreds of assets: local worker reloads can interrupt in-flight renders.
const renderConfig = dist + "/server/wrangler-render-" + process.pid + ".json";
await writeFile(renderConfig, JSON.stringify({ ...built, assets: undefined }), { flag: "wx" });
let worker;

let saved = 0;
async function save(input, name, term, mayRedirect = false) {
  try { return await renderRead(input,name,term,mayRedirect); }
  catch(error) {
    if (error.cause?.code !== "UND_ERR_SOCKET" && error.name!=="TimeoutError") throw error;
    // The local renderer can close a keep-alive socket mid-stream. No file has been written yet.
    return renderRead(input,name,term,mayRedirect);
  }
}
async function renderRead(input, name, term, mayRedirect) {
  const res = await worker.fetch(input, { redirect: "manual",signal:AbortSignal.timeout(45000) });
  // A family can redirect to a sibling. Omit its file so the original URL,
  // including the validated return link, reaches the application in that case.
  if (mayRedirect && [307, 308].includes(res.status) && res.headers.has("location")) return;
  if (!res.ok || res.headers.has("set-cookie")) throw Error(input + " unexpected status or cookie: " + res.status);
  const text = await res.text();
  if (mayRedirect && text.includes("NEXT_REDIRECT")) return;
  if (name.endsWith(".json")) {
    const result = JSON.parse(text);
    if (name === "session.json") {
      if (result.signedIn !== false || result.loginConfigured || result.databaseConfigured || result.user) throw Error(input);
    } else if (name === "trait-guides.json") {
      if (!result.packed) throw Error(input);
    } else if (term ? result.query !== term || !Array.isArray(result.groups) : !result.boards?.length) throw Error(input);
  } else if (!text.includes("</html>") || text.includes("NEXT_REDIRECT") || text.includes("NEXT_HTTP_ERROR_FALLBACK;404")) {
    throw Error(input + " missing public HTML");
  }
  const filename = dist + "/client/_tft/" + name;
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, text);
  saved++;
  return text;
}

try {
  worker = await unstable_dev(dist + "/server/" + built.main, {
    config: renderConfig, ip: "127.0.0.1", port: 0, inspectorPort: 0, local: true, persist: false,
    vars: { TFT_RENDERING: "1" }, envFiles: [], logLevel: "error",
    experimental: { disableDevRegistry: true, disableExperimentalWarning: true, watch: false, showInteractiveDevSession: false },
  });
  await save("/api/guides/catalog", "catalog.json");
  await save("/api/guides/compare", "compare.json");
  await save("/guides/notes-preview-00000000","read/created.html");
  await save("/editor", "read/tools/editor.html");
  await save("/editor?import=roster", "read/tools/roster.html");
  await save("/api/session", "session.json");
  await save("/api/trait-guides", "trait-guides.json");
  const updates = await save("/updates", "read/tools/updates.html");
  const entries = new Set([...updates.matchAll(/href="\/updates\?entry=([^"#&]+)/g)].map(match => match[1]));
  if (!entries.size) throw Error("Missing public update links");
  for (const entry of entries) {
    if (!publicSlug.test(entry)) throw Error("Unexpected entry " + entry);
    await save("/updates?entry=" + entry, "updates/" + entry + ".html");
  }
  for (const [i, term] of terms.entries()) {
    await save("/api/search/common/" + encodeURIComponent(term), "search/" + i + ".json", term);
  }
  for (const [path, key] of libraryReads) await save(path, "library/" + key + ".html");
  const pages = ["/combos", "/traits/medley"];
  for (const query of Object.values(publicHomeQueries)) pages.push("/?" + new URLSearchParams(query));
  for (const route of guides) {
    const [id, team] = route.split("/");
    pages.push("/guides/" + id + (team ? "?team=" + team : ""));
  }
  let tiers=[];
  async function render(page) {
    const url = new URL(page, "http://localhost");
    const dest = publicReadPath(url.pathname, url.searchParams, guides);
    if (!dest) throw Error("Unexpected public path " + page);
    const family = dest.startsWith("/read/guide/") && !direct.has(dest.slice("/read/guide/".length));
    const html=await save(page, dest.slice(1) + ".html", undefined, family);
    if (url.pathname.startsWith("/guides/") && !url.search) {
      // An explicit unmatched team disables sibling selection. Use Guide's own
      // fallback without embedding a visitor-supplied team in the shared file.
      const fallback = await save(page + "?team=", "read/unlisted/" + url.pathname.slice(8) + ".html");
      if (!fallback.includes("data-guide-team-id=")) throw Error("Missing fallback board " + page);
    }
    if(url.searchParams.get("view")==="tier-wall"){
      const ids=html.match(/data-tier-boards="([a-z0-9,:-]+)"/)?.[1];
      if(ids)tiers=ids.split(",").map(s=>s.split(":"));
    }
  }
  // Bound the number of simultaneous HTML streams on small build machines.
  for (let i = 0; i < pages.length; i += 10) {
    await Promise.all(pages.slice(i, i + 10).map(render));
  }
  if (process.env.TFT_POSITION_PREVIEW !== "1") {
    const { writeBoards } = await import("../management/catalog.mjs");
    const catalog = await writeBoards(dist + "/client/_tft/source");
    await writeFile(dist+"/client/_tft/source/tiers.json",JSON.stringify(tiers));
    const { exportAiGuides } = await import("./ai-guides.mjs");
    const { currentGuideSeason } = await import("./export-family-catalog.mjs");
    await exportAiGuides(dist + "/client", catalog, currentGuideSeason);
    const { writeHomeView } = await import("./home-workspace.mjs");
    await writeHomeView(dist + "/client/_tft/source", catalog.pub);
  }
  console.log("Cloudflare public reads:", saved);
} finally {
  try { await worker?.stop(); } finally { await unlink(renderConfig); }
}
