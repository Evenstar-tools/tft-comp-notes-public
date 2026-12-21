import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { published } from "./storage.mjs";
import { admin, guest, start } from "./runtime.mjs";
import { candidate } from "./base.mjs";
import { changesPath, pilot, preflight } from "../domain/position-pilot.ts";

if (!process.stdout.isTTY) throw Error("请在本机交互终端运行，不要把登录口令重定向到日志。");
const path = "out/position-pilot/";
const manifest = JSON.parse(await readFile(path + "manifest.json", "utf8"));
const board = await candidate();
if (JSON.stringify(board) !== JSON.stringify(manifest)) throw Error("仓库底稿已更新，请执行 npm run pilot:build 重新预检。");
const code = randomBytes(18).toString("base64url");
const { mf, db } = await start({ code, store: ".wrangler/state/position-pilot", board });
const stop = async () => { await mf.dispose(); process.exit(0); };
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  const saved = await published(db);
  const res = await fetch(guest + changesPath, { signal: AbortSignal.timeout(4000), redirect: "error", cache: "no-store" });
  if (!res.ok) throw Error("游客接口未就绪。");
  const { change } = await res.json();
  if (!isDeepStrictEqual(saved, change) || !isDeepStrictEqual(change, await published(db))) {
    throw Error("已保存的版本与游客站位不一致，请重新核对后启动。");
  }
  const status = preflight(board.team, change, board.sheet);
  if (status === "conflict") console.warn("底稿存在冲突，请在管理站核对两版。暂不将这条改动用于其他棋盘。");
  console.log("云顶笔记 · 隔离副本，仅限本机");
  console.log("管理站", admin + pilot.href);
  console.log("游客站", guest + pilot.href);
  console.log("本次登录口令", code);
  console.log("关闭窗口或按 Ctrl+C 停止。保存的草稿和发布历史会保留。");
} catch (error) { await mf.dispose(); throw error; }
