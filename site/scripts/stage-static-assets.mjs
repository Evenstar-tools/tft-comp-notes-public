// Stage one completed build for a separate static origin. Never copy server
// output, public documents, source maps or environment files.
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";

const build = (await readFile(".next/BUILD_ID", "utf8")).trim();
if (!/^[\w-]+$/.test(build)) throw new Error("无效的 Next 构建版本");
const root = "out/static";
await mkdir(root, { recursive: true });
const destination = join(root, build);
const staging = await mkdtemp("out/.staging-");
const types = new Set();

async function stage(source, target, allowed) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) {
      await stage(from, to, allowed);
    } else if (entry.isFile() && allowed.test(entry.name)) {
      await cp(from, to);
      types.add(entry.name.split(".").pop());
    }
  }
}

try {
  await stage(".next/static", join(staging, "_next/static"), /\.(js|css|webp)$/);
  for (const group of ["compact", "items", "datatft", "traits", "augment-icons"]) {
    await stage(join("public/assets", group), join(staging, "assets", group), /\.webp$/);
  }
  // This stylesheet URL is root-relative. Mount the selected build at the origin root.
  await cp("public/assets/items/radiant-border.png", join(staging, "assets/items/radiant-border.png"));
  if (!["js", "css", "webp"].every(type => types.has(type)) ||
      (await readFile(".next/BUILD_ID", "utf8")).trim() !== build) {
    throw new Error("构建不完整或已切换，请在生产构建完成后重试");
  }
  // An existing release must never be merged with another set of files.
  await rename(staging, destination);
  console.log("静态资源已就绪", destination);
} finally {
  await rm(staging, { recursive: true, force: true });
}
