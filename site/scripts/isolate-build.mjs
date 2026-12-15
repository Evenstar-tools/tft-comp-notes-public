import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";

// A direct local "next start" has no test runner to own its writable directory.
// Multiple config loads within one process must all point at the same tree.
let localCopy;
export async function previewDistDir() {
  const name = process.env.TFT_E2E_BUILD;
  if (name !== undefined) {
    if (!/^runtime-[a-zA-Z0-9]{6}$/.test(name)) throw new Error("验收构建目录无效");
    return "out/" + name;
  }
  if (process.argv[2] !== "start" || !/^next(?:\.js)?$/i.test(basename(process.argv[1] ?? ""))) return;
  const localHost = /^(?:localhost|127\.0\.0\.1|\[?::1\]?)$/i;
  const boundLocally = process.argv.some((arg, i) =>
    (arg === "-H" || arg === "--hostname") && localHost.test(process.argv[i + 1] ?? ""));
  const origin = process.env.SITE_ORIGIN;
  const localOrigin = origin && URL.canParse(origin) && localHost.test(new URL(origin).hostname);
  if (!boundLocally && !localOrigin && !process.env.DATABASE_URL?.startsWith("file:") &&
      (origin || process.env.DATABASE_URL)) return;
  localCopy ??= isolateBuild(resolve(".next"), resolve("out")).then(directory => {
    process.once("exit", () => {
      try { rmSync(directory, { recursive: true, force: true, maxRetries: 3 }); }
      catch { console.warn("未清理本次验收目录", directory); }
    });
    return "out/" + basename(directory);
  });
  return localCopy;
}

// Next stores ISR responses beside server code. Disabling disk writes still
// lets the next process read HTML, RSC and API data from an older database.
export async function isolateBuild(source, parent) {
  const manifest = JSON.parse(await readFile(join(source, "prerender-manifest.json"), "utf8"));
  const staticRoutes = new Set(Object.keys(manifest.routes).map(route => route === "/" ? "index" : route.slice(1)));
  await mkdir(parent, { recursive: true });
  const target = await mkdtemp(join(parent, "runtime-"));
  try {
    await cp(source, target, {
      recursive: true,
      filter(path) {
        const file = relative(source, path).split(sep).join("/");
        if (["cache", "diagnostics", "types", "trace", "trace-build"].includes(file)) return false;
        if (!file.startsWith("server/app/")) return true;
        const page = file.slice("server/app/".length);
        const part = page.match(/^(.*?)\.segments(?:\/|$)/);
        if (part) return staticRoutes.has(part[1]);
        const response = page.match(/^(.*)\.(html|rsc|meta|body)$/);
        return !response || staticRoutes.has(response[1]);
      },
    });
    return target;
  } catch (error) {
    await rm(target, { recursive: true, force: true, maxRetries: 5 });
    throw error;
  }
}
