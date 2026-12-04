import { randomUUID } from "node:crypto";
import { database } from "../runtime-db";

export type Actor = { userId: string; displayName: string };

// Who did what and when. Recording is best effort: a failed write is logged
// but never undoes the change it describes.
export async function recordAudit(actor: Actor, action: string, target: string, summary: string, now = Date.now(), minInterval = 0) {
  try {
    await database().prepare(
      `INSERT INTO audit_log (id,at,actor_id,actor_name,action,target,summary)
       SELECT ?,?,?,?,?,?,? WHERE ?=0 OR NOT EXISTS (
         SELECT 1 FROM audit_log WHERE actor_id=? AND action=? AND target=? AND at>?
       )`,
    ).bind(randomUUID(), now, actor.userId, actor.displayName.slice(0, 40), action, target.slice(0, 200), summary.slice(0, 300),
      minInterval, actor.userId, action, target.slice(0, 200), now - minInterval).run();
  } catch {
    console.error(JSON.stringify({ level: "error", msg: "Audit write failed", action }));
  }
}

export type AuditEntry = { id: string; at: number; actorId: string; actorName: string; action: string; target: string; summary: string };

export async function listAudit(limit = 100, before?: number): Promise<AuditEntry[]> {
  const rows = await database().prepare(
    "SELECT id,at,actor_id,actor_name,action,target,summary FROM audit_log WHERE at < ? ORDER BY at DESC LIMIT ?",
  ).bind(before ?? Number.MAX_SAFE_INTEGER, Math.min(Math.max(limit, 1), 200)).all<{
    id: string; at: number; actor_id: string; actor_name: string; action: string; target: string; summary: string;
  }>();
  return rows.results.map(row => ({
    id: row.id, at: Number(row.at), actorId: row.actor_id, actorName: row.actor_name,
    action: row.action, target: row.target, summary: row.summary,
  }));
}
