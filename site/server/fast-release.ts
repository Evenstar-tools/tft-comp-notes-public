import { cache } from "react";
import { gzipSync } from "node:zlib";
import { getDatabaseClient, readPublishedRows } from "./runtime-db.ts";
import { bundledFamily, sameFastScope, verifyFastRelease, type FastFamily } from "../domain/fast-release.ts";

type Pointer = { family: FastFamily; version: string; trendTime: string };
const prefix = "public-fast:v1:" + bundledFamily.build + ":";
const activeKey = prefix + "active";
const previousKey = prefix + "previous";
const lastKey = prefix + "last";
const trendKey = (version: string) => prefix + "trend:" + version;
export const fastEnabled = () => Boolean(process.env.DATABASE_URL && /^[A-Za-z0-9_-]{32,128}$/.test(process.env.TFT_FAST_RELEASE_TOKEN ?? ""));

async function setting(key: string) {
  const { value } = await readPublishedRows<{ value: string | null }>(
    "SELECT (SELECT value FROM settings WHERE key=?) AS value", [key]);
  return value ?? undefined;
}

function usable(raw: unknown) {
  if (typeof raw !== "string" || !raw) return;
  const row = JSON.parse(raw) as Pointer;
  return sameFastScope(row.family) && Date.parse(row.family.updatedAt!) > Date.parse(bundledFamily.updatedAt!)
    ? row : undefined;
}

// A request sees either the full new pair or the last good one. Don't cache a
// database error as an empty override: let ISR retain its last successful render.
export const activeFast = cache(async (): Promise<Pointer | undefined> => {
  if (!fastEnabled()) return;
  return usable(await setting(activeKey));
});

export async function readFastTrends(version: string) {
  if (!fastEnabled() || !/^\d{13}$/.test(version)) return;
  return setting(trendKey(version));
}

// Only release-specific keys are writable here. No publication, board or owner
// editing rows participate in the transaction. The previous pair stays readable.
export async function activateFast(value: unknown, now = Date.now()) {
  if (!fastEnabled()) throw new Error("独立快更未启用");
  const rollback = (value as { rollback?: unknown } | null)?.rollback;
  if (rollback !== undefined && (typeof rollback !== "string" || !/^\d{13}$/.test(rollback) || Object.keys(value as object).length !== 1)) {
    throw new Error("回退目标无效");
  }
  const pack = rollback === undefined ? verifyFastRelease(value, now) : undefined;
  const version = pack ? String(Date.parse(pack.family.updatedAt!)) : "";
  const packed = pack ? gzipSync(JSON.stringify(pack.trends)).toString("base64") : undefined;
  const tx = await (await getDatabaseClient()).transaction("write");
  try {
    const read = async (key: string) => (await tx.execute({
      sql: "SELECT value FROM settings WHERE key=?", args: [key],
    })).rows[0]?.value;
    const put = (key: string, data: string) => tx.execute({
      sql: "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      args: [key, data],
    });
    const prior = usable(await read(activeKey));
    const previous = usable(await read(previousKey));
    let selected: Pointer | undefined;
    if (pack && packed) {
      const trendTime = pack.trends.batches.at(-1)!.capturedAt;
      const next = { version, trendTime, family: pack.family };
      if (version === prior?.version) {
        if (await read(trendKey(version)) !== packed || JSON.stringify(prior) !== JSON.stringify(next)) {
          throw new Error("同一批次内容不一致");
        }
      } else {
        // A delivery retry must never reinstate a withdrawn release.
        const last = await read(lastKey);
        if (Number(version) <= Number(last ?? 0) || (prior && Date.parse(trendTime) <= Date.parse(prior.trendTime))) {
          throw new Error("快更回退被拒绝");
        }
        await put(trendKey(version), packed);
        await put(previousKey, prior ? JSON.stringify(prior) : "");
        await put(activeKey, JSON.stringify(next));
        await put(lastKey, version);
        // Full deployments can make both earlier pointers obsolete. Expire
        // the blobs as well, strictly within this build's own namespace.
        await tx.execute({
          sql: "DELETE FROM settings WHERE key GLOB ? AND key NOT IN (?, ?)",
          args: [prefix + "trend:*", trendKey(version), prior ? trendKey(prior.version) : ""],
        });
      }
      selected = next;
    } else {
      if (!prior || prior.version !== rollback) throw new Error("回退目标已变化");
      if (previous && !await read(trendKey(previous.version))) throw new Error("前一批趋势包缺失");
      await put(activeKey, previous ? JSON.stringify(previous) : "");
      await put(previousKey, "");
      await tx.execute({ sql: "DELETE FROM settings WHERE key=?", args: [trendKey(prior.version)] });
      selected = previous;
    }
    await tx.commit();
    return { version: selected?.version ?? null, updatedAt: (selected?.family ?? bundledFamily).updatedAt };
  } finally {
    if (!tx.closed) await tx.rollback();
  }
}
