import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { candidate } from "./base.mjs";
import { pilot } from "../domain/position-pilot.ts";
import { compile } from "./runtime.mjs";

const env = { ...process.env, TFT_POSITION_PREVIEW: "1" };
if (env.DATABASE_URL || env.OWNER_SESSION_SECRET || env.OWNER_ACCESS_CODE) {
  throw Error("请在无站主凭据、无数据库的公开快照工作树构建。");
}
const board = await candidate();
function run(...args) {
  execFileSync(process.execPath, args, { stdio: "inherit", env });
}
run("node_modules/vite/bin/vite.js", "build");
run("node_modules/next/dist/bin/next", "typegen");
run("--experimental-strip-types", "scripts/cloudflare-reads.mjs");
const html = await readFile("out/position-preview/client/_tft/read/guide/jazz-jinx/lv8.html", "utf8");
if (!html.includes("正在核对当前站位") || !html.includes("爵士金克丝") || !html.includes("guide-stage-brief") ||
    html.includes("data-read-board-cell=") || (await candidate()).baseline !== board.baseline) {
  throw Error("试点入口或底稿已变更，未通过预检。");
}
await compile();
await writeFile("out/position-pilot/manifest.json", JSON.stringify(board), "utf8");
console.log("本地测试副本已生成", pilot.href);
