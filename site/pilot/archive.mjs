// Offline export for the isolated trial. Sessions, rate limits and credentials are not portable.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { checkedSheet, isSheet } from "../domain/pilot-content.ts";
import { checkedLayout, scope } from "../domain/position-pilot.ts";

const prefix = Buffer.from("TFT-POS-1");
function keyFor(password, salt) {
  if (typeof password !== "string" || password.length < 20) throw Error("独立备份口令至少 20 位。");
  return scryptSync(password, salt, 32);
}
export async function backup(db, board, path, password) {
  const { results } = await db.prepare("SELECT * FROM edits WHERE scope=? ORDER BY rev").bind(scope).all();
  const bytes = Buffer.from(JSON.stringify({ board, edits: results }));
  const salt = randomBytes(16), nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(password, salt), nonce);
  cipher.setAAD(prefix);
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  await writeFile(path, Buffer.concat([prefix, salt, nonce, cipher.getAuthTag(), body]), { mode: 0o600, flag: "wx" });
  return results.length;
}
export async function restoreEmpty(db, path, password) {
  const file = await readFile(path);
  const data = file.subarray(prefix.length);
  if (!file.subarray(0, prefix.length).equals(prefix) || data.length <= 44) throw Error("无法识别的备份。");
  const decipher = createDecipheriv("aes-256-gcm", keyFor(password, data.subarray(0, 16)), data.subarray(16, 28));
  decipher.setAAD(prefix);
  decipher.setAuthTag(data.subarray(28, 44));
  const { board, edits } = JSON.parse(Buffer.concat([decipher.update(data.subarray(44)), decipher.final()]).toString("utf8"));
  if (board?.scope !== scope || !Array.isArray(edits)) throw Error("备份与棋盘不符。");
  if (await db.prepare("SELECT 1 FROM edits LIMIT 1").first()) throw Error("仅允许恢复到空试点库。");
  const batch = edits.map((r, index) => {
    if (r.scope !== scope || r.rev !== index + 1) throw Error("缺少历史版本。");
    const source = JSON.parse(r.source);
    if (isSheet(source)) checkedSheet(JSON.parse(r.layout), source, board.catalog);
    else checkedLayout(JSON.parse(r.layout), source);
    return db.prepare("INSERT INTO edits(scope,rev,operation,action,source,layout,target,created) VALUES(?,?,?,?,?,?,?,?)")
      .bind(r.scope, r.rev, r.operation, r.action, r.source, r.layout, r.target, r.created);
  });
  if (batch.length) await db.batch(batch);
  return board;
}
