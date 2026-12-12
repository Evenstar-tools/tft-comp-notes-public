import { randomUUID } from "node:crypto";
import { serializeContentFields, type ContentHistory, type ContentRevision, type ContentRevisionKind } from "@/domain/content-history";
import type { Actor } from "./auth/audit";
import { ApiError } from "./access-error";
import { database } from "./runtime-db";

export type ContentHistoryKey = { scope: string; target: string; draftKey: string };
type RevisionRow = { id: string; revision: number; kind: ContentRevisionKind; author_name: string; created_at: number; body: string };

export const webGuideHistoryKey = (slug: string): ContentHistoryKey => ({ scope: "web_guide", target: slug, draftKey: slug });

const targetFilter = "scope=? AND target=? AND draft_key=?";
const newestFirst = "ORDER BY created_at DESC, rowid DESC";
const limit = 50;

function entry<T extends object>(row: RevisionRow): ContentRevision<T> {
  return { id: row.id, revision: row.revision, kind: row.kind, authorName: row.author_name, at: row.created_at,
    fields: JSON.parse(row.body) as T };
}

export async function readContentHistory<T extends object>({ scope, target, draftKey }: ContentHistoryKey,
  params?: URLSearchParams): Promise<ContentHistory<T>> {
  const db = database();
  const cursor = params?.get("cursor");
  if (cursor != null && !/^\d{1,15}-\d{1,15}$/.test(cursor)) throw new ApiError(400, "历史分页位置无效");
  const boundary = cursor?.split("-").map(Number) ?? [];
  const kind = params?.get("kind") === "publish" ? " AND kind='publish'" : "";
  const earlier = cursor ? " AND (created_at,rowid)<(?,?)" : "";
  const [history, edited, published] = await Promise.all([
    db.prepare(`SELECT *,rowid AS ordinal FROM owner_content_revisions WHERE ${targetFilter}${kind}${earlier} ${newestFirst} LIMIT ?`)
      .bind(scope, target, draftKey, ...boundary, limit + 1).all<RevisionRow & { ordinal: number }>(),
    db.prepare(`SELECT author_name, created_at FROM owner_content_revisions WHERE ${targetFilter} AND kind IN ('draft','restore') ${newestFirst} LIMIT 1`)
      .bind(scope, target, draftKey).first<RevisionRow>(),
    db.prepare(`SELECT author_name, created_at FROM owner_content_revisions WHERE ${targetFilter} AND kind='publish' ${newestFirst} LIMIT 1`)
      .bind(scope, target, draftKey).first<RevisionRow>(),
  ]);
  const last = history.results[limit - 1];
  return { entries: history.results.slice(0, limit).map(entry<T>),
    ...(history.results.length > limit && { nextCursor: `${last.created_at}-${last.ordinal}` }), current: {
    lastEditedBy: edited?.author_name ?? null, lastEditedAt: edited?.created_at ?? null,
    lastPublishedBy: published?.author_name ?? null, lastPublishedAt: published?.created_at ?? null,
  } };
}

export async function readContentRevision<T extends object>({ scope, target, draftKey }: ContentHistoryKey, id: string) {
  const row = await database().prepare(`SELECT * FROM owner_content_revisions WHERE ${targetFilter} AND id=?`)
    .bind(scope, target, draftKey, id).first<RevisionRow>();
  return row ? entry<T>(row) : null;
}

export function contentRevisionWrites(
  { scope, target, draftKey }: ContentHistoryKey, revision: number, kind: ContentRevisionKind,
  fields: object, actor: Actor, at = Date.now(), baseline?: object,
) {
  const db = database();
  const body = serializeContentFields(fields);
  // Run immediately after the guarded content write. A competing write can
  // have the proposed revision too, so checking the revision alone is insufficient.
  return [
    db.prepare(`INSERT INTO owner_content_revisions (id,scope,target,draft_key,revision,kind,body,author_id,author_name,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE changes()=1 AND (
        ?<>'draft' OR ? IS NOT (SELECT body FROM owner_content_revisions WHERE ${targetFilter} ${newestFirst} LIMIT 1)
      )
      UNION ALL
      SELECT ?,?,?,?,?,'baseline',?,?,?,? WHERE changes()=1 AND ? IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM owner_content_revisions WHERE ${targetFilter} AND kind='baseline'
      )`).bind(randomUUID(), scope, target, draftKey, revision, kind, body, actor.userId, actor.displayName, at,
      kind, body, scope, target, draftKey,
      randomUUID(), scope, target, draftKey, revision - 1, baseline ? serializeContentFields(baseline) : null,
      actor.userId, actor.displayName, at - 1, baseline ? 1 : null, scope, target, draftKey),
    db.prepare(`DELETE FROM owner_content_revisions WHERE changes()>0 AND id IN (
      SELECT id FROM owner_content_revisions WHERE ${targetFilter} AND kind IN ('draft','restore') ${newestFirst} LIMIT -1 OFFSET ?
    )`).bind(scope, target, draftKey, limit),
  ];
}
