import { readPublishedRows } from "./runtime-db.ts";

export type PublicationReadVersion = { board_id: string | null; owner_revision: number };
export type StoredPublicationRow = { body: string; has_document: number };
type PublishedGuideRows = PublicationReadVersion & {
  body: string | null;
  has_document: number | null;
  owner_rows: string | null;
  legacy_bindings: string | null;
};

// Read the version and its public rows atomically. A warm worker checks the
// version on every request without fetching snapshots, bindings or edits again.
// Counting rows also catches a new empty override that clears inherited content.
export function readPublishedGuideRows(previous?: PublicationReadVersion): Promise<PublishedGuideRows> {
  return readPublishedRows(`
    WITH revisions AS (
      SELECT (SELECT value FROM settings WHERE key='published_id') AS board_id,
             (SELECT COALESCE(SUM(published_revision + 1), 0) FROM owner_content) AS owner_revision
    ), publication AS (
      SELECT *, NOT (board_id IS ? AND owner_revision IS ?) AS changed FROM revisions
    )
    SELECT board_id, owner_revision,
           CASE WHEN changed THEN (SELECT body FROM snapshots WHERE id=board_id) END AS body,
           CASE WHEN changed THEN EXISTS (
             SELECT 1 FROM settings WHERE key IN ('document_draft','edgeone_import_mode')
           ) END AS has_document,
           CASE WHEN changed THEN (
             SELECT json_group_array(json_object('scope', scope, 'target', target, 'published', published))
             FROM owner_content
           ) END AS owner_rows,
           CASE WHEN changed THEN (
             SELECT json_group_object(key, value) FROM settings WHERE key GLOB 'binding:*'
           ) END AS legacy_bindings
    FROM publication
  `, [previous?.board_id ?? null, previous?.owner_revision ?? null]);
}
