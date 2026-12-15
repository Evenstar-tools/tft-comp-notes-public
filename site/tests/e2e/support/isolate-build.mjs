import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join, relative, sep } from "node:path";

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
