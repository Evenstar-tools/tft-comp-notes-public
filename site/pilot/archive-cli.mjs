import { resolve, relative, isAbsolute } from "node:path";
import { stat } from "node:fs/promises";
import { backup, restoreEmpty } from "./archive.mjs";
import { start } from "./runtime.mjs";
import { published, state } from "./storage.mjs";
import { preflight } from "../domain/position-pilot.ts";

const [action, file] = process.argv.slice(2);
const password = process.env.TFT_POSITION_BACKUP_PASSWORD;
delete process.env.TFT_POSITION_BACKUP_PASSWORD;
if (!file || !["backup", "restore-check"].includes(action) || !password || password.length < 20)
  throw Error("需要 backup 或 restore-check、独立备份路径和至少 20 位的 TFT_POSITION_BACKUP_PASSWORD。");
const relativeFile = relative(resolve(".."), resolve(file));
if (!relativeFile.startsWith("..") && !isAbsolute(relativeFile)) throw Error("请使用仓库外的私有路径。");
const store = ".wrangler/state/position-pilot";
if (action === "backup") await stat(store);
const { mf, db, board } = await start({ store: action === "backup" ? store : false, sockets: false, ui: false });
try {
  if (action === "backup") {
    const total = await backup(db, board, file, password);
    console.log("加密备份已写入，历史操作数", total);
  } else {
    const saved = await restoreEmpty(db, file, password);
    const recovered = await state(db, saved);
    const current = preflight(board.team, await published(db), board.sheet);
    console.log("隔离恢复完成。版本", recovered.revision, "公开版", recovered.current.version, "底稿核对", current);
    if (current === "conflict") process.exitCode = 2;
  }
} finally { await mf.dispose(); }
