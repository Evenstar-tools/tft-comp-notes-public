import { Problem } from "../pilot/storage.mjs";
import { queryFor } from "./sample.mjs";

// Only the exact-roster collector's eight placement buckets can describe a new board.
export function createdSampleStatus({ sample, job, build }) {
  if (build && sample?.build === build && sample.flex === false && Number.isSafeInteger(sample.at) && sample.at > 0 &&
      Array.isArray(sample.counts) && sample.counts.length === 8 &&
      sample.counts.every(n => Number.isSafeInteger(n) && n >= 0)) {
    const games = sample.counts.reduce((a, b) => a + b, 0);
    if (Number.isSafeInteger(games)) return { state: games ? "ready" : "empty", games };
  }
  return { state: job ? (job.failed ? "retry" : "pending") : "unavailable", games: null };
}

// Server-owned board + checkedSheet layout + previous feed.boards[board.id]. No network I/O.
// There is no catalog baseline for a new guide, even when publishing the original seed.
export function planCreatedSample({ action, board, layout, meta, active }) {
  if (action === "draft") return null;
  if (!["publish", "restore", "resolve"].includes(action)) throw new Problem(400, "请核对发布操作。");
  if (!meta?.patch || !meta.ids || !meta.itemIds) throw new Problem(503, "查询目录暂不可用");
  if (!layout.pieces?.length || board.team?.flexSlots?.length ||
      layout.pieces.some(p => !board.catalog.units.includes(p.unitId)))
    throw new Problem(400, "请核对本赛季的固定上阵名单。");

  let query;
  try {
    query = queryFor({ team: {}, shared: [], ...board }, { conditions: [], ...layout }, meta);
  } catch (e) {
    throw new Problem(400, e.message);
  }
  const same = active?.signature === query.signature;
  const sample = same && createdSampleStatus({ sample: active.sample, build: board.build }).games !== null
    ? active.sample : null;
  return { changed: true, signature: query.signature, sample, query, queued: !same };
}

// Append AFTER the feed write in the same db.batch. Only a successful new query
// needs ctx.waitUntil(drain(db, id)). Preserve the retry budget on prose-only edits.
export function createdSampleStatements(db, { id, edition, version }, plan) {
  // A successful drain already removed the job atomically, including zero-game results.
  if (!plan || plan.sample) return [];
  if (typeof id !== "string" || !/^[\w-]{1,110}$/.test(id) || !Number.isSafeInteger(version) || version <= 0)
    throw new Problem(400, "请核对棋盘编号和版本。");
  const path = '$.boards."' + id + '"';
  const published = `SELECT 1 FROM feed WHERE edition=? AND json_extract(body,?)=?
    AND json_extract(body,?)=? AND json_extract(body,?) IS NULL`;
  const guard = [edition, path + ".version", version, path + ".signature", plan.signature, path + ".sample"];
  const query = JSON.stringify(plan.query);
  // Move only a pre-existing job to the new revision. No job means unavailable, not a new fetch.
  if (!plan.queued) return [db.prepare(`UPDATE collection SET rev=?
    WHERE id=? AND edition=? AND rev<? AND query=? AND EXISTS (${published})`)
    .bind(version, id, edition, version, query, ...guard)];

  return [db.prepare(`INSERT INTO collection(id,edition,rev,query,due)
    SELECT ?,?,?,?,? WHERE EXISTS (${published})
    ON CONFLICT(id) DO UPDATE SET rev=excluded.rev, query=excluded.query, due=excluded.due, attempt=0, failed=0
    WHERE collection.edition=excluded.edition AND collection.rev<excluded.rev`)
    .bind(id, edition, version, query, Date.now(), ...guard)];
}
