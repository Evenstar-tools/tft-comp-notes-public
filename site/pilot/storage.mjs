import { scope, checkedLayout, reconcile } from "../domain/position-pilot.ts";
import { isSheet, checkedSheet, expandSheet, mergeSheet, needsSample, sameSheet, sampleKey } from "../domain/pilot-content.ts";

function merge(old, layout, board) {
  return isSheet(old) ? mergeSheet(old, layout, board.sheet, board.catalog) : reconcile(old, layout, board.base);
}

// The indexed public head is also the work queue. Drafts and superseded releases cannot create jobs.
export async function pendingSample(db, board) {
  const change = await published(db);
  if (!change || !isSheet(change.base)) return null;
  const sheet = merge(change.base, change.layout, board);
  if (!sheet || !needsSample(board.sheet, sheet, board.catalog)) return null;
  return { scope, version: change.version, signature: sampleKey(sheet, board.catalog) };
}

export async function matchesSample(db, board, submitted) {
  const live = await pendingSample(db, board);
  return !!live && submitted?.scope === scope && submitted.version === live.version && submitted.signature === live.signature;
}

export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function publicRow(row) {
  if (!row || row.action === "draft") return null;
  const base = JSON.parse(row.source);
  return { scope, version: row.rev, base, layout: (isSheet(base) ? checkedSheet : checkedLayout)(JSON.parse(row.layout), base) };
}

export async function published(db) {
  return publicRow(await db.prepare(
    "SELECT rev,action,source,layout FROM edits WHERE scope=? AND action <> 'draft' ORDER BY rev DESC LIMIT 1"
  ).bind(scope).first());
}

function view(row, board) {
  const old = JSON.parse(row.source), layout = JSON.parse(row.layout);
  const merged = merge(old, layout, board);
  return { version: row.rev, created: row.created, action: row.action, target: row.target,
    layout: merged ?? layout, conflict: !merged };
}

export async function state(db, board) {
  const [head, history] = await db.batch([
    db.prepare("SELECT * FROM edits WHERE scope=? ORDER BY rev DESC LIMIT 1").bind(scope),
    db.prepare("SELECT * FROM edits WHERE scope=? AND action <> 'draft' ORDER BY rev DESC LIMIT 40").bind(scope),
  ]);
  const latest = head.results[0];
  const versions = history.results.map(row => view(row, board));
  const current = versions[0] ?? { version: 0, layout: board.base };
  return { board, revision: latest?.rev ?? 0, current, versions,
    draft: latest?.action === "draft" ? view(latest, board) : null };
}

const conflict = () => new Problem(409, "这张盘已更新。已保留你的修改，请核对两版再保存。");
function sameOperation(row, input) {
  if (row.action !== input.action || row.rev !== input.revision + 1 ||
      row.target !== (input.target ?? null) || input.layout && row.layout !== JSON.stringify(input.layout)) throw conflict();
  return { version: row.rev, action: row.action, repeated: true };
}

export async function save(db, board, input) {
  const { action, revision, operation, baseline, target } = input;
  const restore = action === "restore";
  const valid = ["draft", "publish", "restore", "resolve"].includes(action) && input.scope === scope &&
    typeof operation === "string" && /^[0-9a-f-]{36}$/.test(operation) &&
    Number.isSafeInteger(revision) && revision >= 0 &&
    Object.keys(input).every(k => ["scope", "operation", "baseline", "revision", "action", restore ? "target" : "layout"].includes(k));
  if (!valid || restore && (!Number.isSafeInteger(target) || target < 0)) throw new Problem(400, "请求无效。");
  if (baseline !== board.baseline) throw conflict();
  const lookup = () => db.prepare("SELECT * FROM edits WHERE scope=? AND operation=?").bind(scope, operation).first();
  let layout;
  if (!restore) {
    try { layout = isSheet(input.layout) ? checkedSheet(input.layout, board.sheet, board.catalog) : checkedLayout(input.layout, board.base); }
    catch (error) { throw new Problem(400, error instanceof TypeError ? "编辑内容格式不符。" : error.message); }
    input = { ...input, layout };
  }
  const previous = await lookup();
  if (previous) return sameOperation(previous, input);
  const latest = await db.prepare("SELECT * FROM edits WHERE scope=? ORDER BY rev DESC LIMIT 1").bind(scope).first();
  if ((latest?.rev ?? 0) !== revision) {
    const seen = await lookup();
    if (seen) return sameOperation(seen, input);
    throw conflict();
  }
  const release = latest?.action === "draft" ? await published(db) : publicRow(latest);
  const live = release ? merge(release.base, release.layout, board) : board.base;
  if (!live && action !== "resolve") throw conflict();
  if (restore) {
    if (target === 0) layout = board.base;
    else {
      const record = await db.prepare("SELECT * FROM edits WHERE scope=? AND rev=? AND action <> 'draft'").bind(scope, target).first();
      if (!record) throw new Problem(404, "找不到发布记录。");
      const old = view(record, board);
      if (old.conflict) throw conflict();
      layout = old.layout;
    }
  }
  const draft = latest?.action === "draft" ? view(latest, board) : null;
  if (!restore && !isSheet(layout) && (isSheet(live) || isSheet(draft?.layout))) throw conflict();
  const same = (a, b) => sameSheet(expandSheet(a, board.sheet), expandSheet(b, board.sheet));
  if (action === "draft" && !draft?.conflict && same(draft?.layout ?? live, layout) ||
      action !== "draft" && !draft && live && same(live, layout)) {
    return { version: revision, action, unchanged: true };
  }
  // One append IS the complete transaction. The public pointer and history are indexed views
  // of this row. A failed comparison cannot leave a second write behind.
  const result = await db.prepare(`INSERT INTO edits(scope,rev,operation,action,source,layout,target,created)
    SELECT ?,?,?,?,?,?,?,? WHERE COALESCE((SELECT MAX(rev) FROM edits WHERE scope=?),0)=?`)
    .bind(scope, revision + 1, operation, action, JSON.stringify(isSheet(layout) ? board.sheet : board.base),
      JSON.stringify(layout), target ?? null, Date.now(), scope, revision).run();
  if (result.meta.changes !== 1) {
    const seen = await lookup();
    if (seen) return sameOperation(seen, input);
    throw conflict();
  }
  return { version: revision + 1, action };
}
