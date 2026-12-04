import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isRole, roleLabels, type Role } from "../../domain/roles";
import { ApiError } from "../access-error";
import { database } from "../runtime-db";
import { recordAudit, type Actor } from "./audit";
import { hashPassword, normalizeDisplayName, normalizeLoginName, passwordProblem } from "./passwords";
import { ownerUserId } from "./users";

export const invitationLifetimeMs = 7 * 24 * 60 * 60 * 1000;

const tokenId = (token: string) => createHash("sha256").update(token).digest("hex");
const validToken = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);

export async function roleOfUser(userId: string): Promise<Role | null> {
  if (userId === await ownerUserId()) return "owner";
  const row = await database().prepare("SELECT role FROM memberships WHERE user_id=? AND game='*'")
    .bind(userId).first<{ role: string }>();
  return isRole(row?.role) ? row.role : null;
}

// ---- Invitations -----------------------------------------------------------

export type InvitationView = {
  id: string; role: Role; note: string | null; userId: string | null; userName: string | null;
  createdAt: number; expiresAt: number; usedAt: number | null; usedByName: string | null; revokedAt: number | null;
};

export async function createInvitation(actor: Actor, input: { role: Role; note?: string | null; userId?: string | null }, now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  const note = input.note?.trim().slice(0, 40) || null;
  await database().prepare(
    "INSERT INTO invitations (id,role,user_id,note,created_by,created_at,expires_at) VALUES (?,?,?,?,?,?,?)",
  ).bind(tokenId(token), input.role, input.userId ?? null, note, actor.userId, now, now + invitationLifetimeMs).run();
  return { token, expiresAt: now + invitationLifetimeMs };
}

// What the invitation page shows before the member accepts.
export async function describeInvitation(token: unknown, now = Date.now()) {
  if (!validToken(token)) return null;
  const row = await database().prepare(
    "SELECT i.role,i.user_id,i.note,i.expires_at,u.display_name,c.login_name FROM invitations i " +
    "LEFT JOIN users u ON u.id=i.user_id LEFT JOIN password_credentials c ON c.user_id=i.user_id " +
    "WHERE i.id=? AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>?",
  ).bind(tokenId(token), now).first<{ role: string; user_id: string | null; note: string | null; expires_at: number; display_name: string | null; login_name: string | null }>();
  if (!row || !isRole(row.role)) return null;
  return {
    role: row.role, reset: row.user_id !== null, displayName: row.display_name, loginName: row.login_name,
    expiresAt: Number(row.expires_at),
  };
}

const openInvitation = "id=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?";

function uniqueLoginName(error: unknown) {
  return error instanceof Error && /UNIQUE constraint failed: password_credentials\.login_name/i.test(error.message);
}

// Join as a new member with a login name and password, or (for a reset link)
// set a new password for the member it was made for. Everything happens in
// one transaction guarded by the invitation still being open.
export async function acceptWithPassword(input: { token: unknown; loginName: unknown; displayName: unknown; password: unknown }, now = Date.now()) {
  if (!validToken(input.token)) throw new ApiError(404, "邀请链接无效或已过期");
  const invite = await describeInvitation(input.token, now);
  if (!invite) throw new ApiError(404, "邀请链接无效或已过期");
  const loginName = normalizeLoginName(input.loginName);
  if (!loginName) throw new ApiError(400, "账号名需 3–32 位，只能用英文字母、数字和 . _ -");
  const problem = passwordProblem(input.password);
  if (problem) throw new ApiError(400, problem);
  const displayName = invite.reset ? invite.displayName ?? loginName : normalizeDisplayName(input.displayName);
  if (!displayName) throw new ApiError(400, "请填写 1–20 个字的显示名称");
  const hash = await hashPassword(input.password as string);
  const id = tokenId(input.token);
  const db = database();
  try {
    if (invite.reset) {
      const results = await db.batch([
        db.prepare(
          "INSERT INTO password_credentials (user_id,login_name,password_hash,updated_at) " +
          `SELECT user_id,?,?,? FROM invitations WHERE ${openInvitation} AND user_id IS NOT NULL ` +
          "ON CONFLICT(user_id) DO UPDATE SET login_name=excluded.login_name,password_hash=excluded.password_hash,updated_at=excluded.updated_at",
        ).bind(loginName, hash, now, id, now),
        db.prepare(`UPDATE sessions SET revoked_at=? WHERE revoked_at IS NULL AND user_id=(SELECT user_id FROM invitations WHERE ${openInvitation})`)
          .bind(now, id, now),
        db.prepare(`UPDATE invitations SET used_by=user_id,used_at=? WHERE ${openInvitation} AND user_id IS NOT NULL`).bind(now, id, now),
      ]);
      if (results[2].meta.changes !== 1) throw new ApiError(404, "邀请链接无效或已过期");
      const row = await db.prepare("SELECT used_by FROM invitations WHERE id=?").bind(id).first<{ used_by: string }>();
      const actor = { userId: row!.used_by, displayName };
      await recordAudit(actor, "password.reset", `user:${actor.userId}`, "通过重置链接设置了新口令", now);
      return actor;
    }
    const userId = randomUUID();
    const results = await db.batch([
      db.prepare(`INSERT INTO users (id,display_name,status,created_at) SELECT ?,?,'active',? FROM invitations WHERE ${openInvitation} AND user_id IS NULL`)
        .bind(userId, displayName, now, id, now),
      db.prepare(`INSERT INTO password_credentials (user_id,login_name,password_hash,updated_at) SELECT ?,?,?,? FROM invitations WHERE ${openInvitation} AND user_id IS NULL`)
        .bind(userId, loginName, hash, now, id, now),
      db.prepare(`INSERT INTO memberships (user_id,game,role,granted_by,granted_at) SELECT ?,'*',role,created_by,? FROM invitations WHERE ${openInvitation} AND user_id IS NULL`)
        .bind(userId, now, id, now),
      db.prepare(`UPDATE invitations SET used_by=?,used_at=? WHERE ${openInvitation} AND user_id IS NULL`).bind(userId, now, id, now),
    ]);
    if (results[3].meta.changes !== 1) throw new ApiError(404, "邀请链接无效或已过期");
    const actor = { userId, displayName };
    await recordAudit(actor, "member.join", `user:${userId}`, `通过邀请加入（账号 ${loginName}），身份「${roleLabels[invite.role]}」`, now);
    return actor;
  } catch (error) {
    if (uniqueLoginName(error)) throw new ApiError(409, "这个账号名已被使用，请换一个");
    throw error;
  }
}

// Join through Feishu: a new user whose identity is the Feishu account.
export async function acceptWithFeishu(token: string, feishu: { openId: string; name: string }, now = Date.now()) {
  const invite = await describeInvitation(token, now);
  if (!invite || invite.reset) throw new ApiError(404, "邀请链接无效或已过期");
  const db = database();
  const existing = await db.prepare("SELECT user_id FROM user_identities WHERE provider='feishu' AND subject=?")
    .bind(feishu.openId).first<{ user_id: string }>();
  if (existing) throw new ApiError(409, "这个飞书账号已经加入过，请直接用飞书登录");
  const userId = randomUUID();
  const displayName = normalizeDisplayName(feishu.name) ?? "飞书成员";
  const id = tokenId(token);
  const results = await db.batch([
    db.prepare(`INSERT INTO users (id,display_name,status,created_at) SELECT ?,?,'active',? FROM invitations WHERE ${openInvitation} AND user_id IS NULL`)
      .bind(userId, displayName, now, id, now),
    db.prepare(`INSERT INTO user_identities (provider,subject,user_id,created_at) SELECT 'feishu',?,?,? FROM invitations WHERE ${openInvitation} AND user_id IS NULL`)
      .bind(feishu.openId, userId, now, id, now),
    db.prepare(`INSERT INTO memberships (user_id,game,role,granted_by,granted_at) SELECT ?,'*',role,created_by,? FROM invitations WHERE ${openInvitation} AND user_id IS NULL`)
      .bind(userId, now, id, now),
    db.prepare(`UPDATE invitations SET used_by=?,used_at=? WHERE ${openInvitation} AND user_id IS NULL`).bind(userId, now, id, now),
  ]);
  if (results[3].meta.changes !== 1) throw new ApiError(404, "邀请链接无效或已过期");
  const actor = { userId, displayName };
  await recordAudit(actor, "member.join", `user:${userId}`, `用飞书通过邀请加入，身份「${roleLabels[invite.role]}」`, now);
  return actor;
}

export async function bindFeishu(actor: Actor, feishu: { openId: string }, now = Date.now()) {
  const db = database();
  const existing = await db.prepare("SELECT user_id FROM user_identities WHERE provider='feishu' AND subject=?")
    .bind(feishu.openId).first<{ user_id: string }>();
  if (existing && existing.user_id !== actor.userId) throw new ApiError(409, "这个飞书账号已绑定其他成员");
  const own = await db.prepare("SELECT subject FROM user_identities WHERE provider='feishu' AND user_id=?")
    .bind(actor.userId).first<{ subject: string }>();
  if (own && own.subject !== feishu.openId) throw new ApiError(409, "你已绑定另一个飞书账号，请先让站主解绑");
  if (!existing) {
    await db.prepare("INSERT INTO user_identities (provider,subject,user_id,created_at) VALUES ('feishu',?,?,?)")
      .bind(feishu.openId, actor.userId, now).run();
    await recordAudit(actor, "identity.bind", `user:${actor.userId}`, "绑定了飞书账号", now);
  }
}

export async function userByFeishu(openId: string) {
  const row = await database().prepare(
    "SELECT u.id,u.display_name,u.status FROM user_identities i JOIN users u ON u.id=i.user_id WHERE i.provider='feishu' AND i.subject=?",
  ).bind(openId).first<{ id: string; display_name: string; status: string }>();
  return row ? { userId: row.id, displayName: row.display_name, active: row.status === "active" } : null;
}

export async function userByLoginName(loginName: string) {
  const row = await database().prepare(
    "SELECT u.id,u.display_name,u.status,c.password_hash FROM password_credentials c JOIN users u ON u.id=c.user_id WHERE c.login_name=?",
  ).bind(loginName).first<{ id: string; display_name: string; status: string; password_hash: string }>();
  return row ? { userId: row.id, displayName: row.display_name, active: row.status === "active", passwordHash: row.password_hash } : null;
}

// ---- Member management (owner only) ----------------------------------------

export type MemberView = {
  id: string; displayName: string; role: Role | null; status: string; loginName: string | null;
  feishu: boolean; breakglass: boolean; createdAt: number; lastLoginAt: number | null; activeSessions: number;
};

export async function listMembers(now = Date.now()): Promise<MemberView[]> {
  const ownerId = await ownerUserId();
  const rows = await database().prepare(
    "SELECT u.id,u.display_name,u.status,u.created_at,u.last_login_at,m.role,c.login_name," +
    "EXISTS(SELECT 1 FROM user_identities i WHERE i.user_id=u.id AND i.provider='feishu') AS feishu," +
    "EXISTS(SELECT 1 FROM user_identities i WHERE i.user_id=u.id AND i.provider='breakglass') AS breakglass," +
    "(SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at>?) AS sessions " +
    "FROM users u LEFT JOIN memberships m ON m.user_id=u.id AND m.game='*' LEFT JOIN password_credentials c ON c.user_id=u.id " +
    "ORDER BY u.created_at",
  ).bind(now).all<{
    id: string; display_name: string; status: string; created_at: number; last_login_at: number | null; role: string | null;
    login_name: string | null; feishu: number; breakglass: number; sessions: number;
  }>();
  return rows.results.map(row => ({
    id: row.id, displayName: row.display_name, status: row.status,
    role: row.id === ownerId ? "owner" : isRole(row.role) ? row.role : null,
    loginName: row.login_name, feishu: Boolean(Number(row.feishu)), breakglass: Boolean(Number(row.breakglass)),
    createdAt: Number(row.created_at), lastLoginAt: row.last_login_at === null ? null : Number(row.last_login_at),
    activeSessions: Number(row.sessions),
  }));
}

export async function listInvitations(now = Date.now()): Promise<InvitationView[]> {
  const rows = await database().prepare(
    "SELECT i.id,i.role,i.note,i.user_id,t.display_name AS user_name,i.created_at,i.expires_at,i.used_at,i.revoked_at,u.display_name AS used_by_name " +
    "FROM invitations i LEFT JOIN users u ON u.id=i.used_by LEFT JOIN users t ON t.id=i.user_id " +
    "WHERE i.created_at>? ORDER BY i.created_at DESC LIMIT 50",
  ).bind(now - 30 * 24 * 60 * 60 * 1000).all<{
    id: string; role: string; note: string | null; user_id: string | null; user_name: string | null; created_at: number;
    expires_at: number; used_at: number | null; revoked_at: number | null; used_by_name: string | null;
  }>();
  return rows.results.filter(row => isRole(row.role)).map(row => ({
    id: row.id, role: row.role as Role, note: row.note, userId: row.user_id, userName: row.user_name,
    createdAt: Number(row.created_at), expiresAt: Number(row.expires_at),
    usedAt: row.used_at === null ? null : Number(row.used_at), usedByName: row.used_by_name,
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
  }));
}

async function memberName(userId: string) {
  const row = await database().prepare("SELECT display_name FROM users WHERE id=?").bind(userId).first<{ display_name: string }>();
  if (!row) throw new ApiError(404, "找不到该成员");
  return row.display_name;
}

// The owner account (the access-code holder) and the acting owner cannot
// change their own role or be disabled here, so an owner always remains.
async function assertChangeable(actor: Actor, userId: string) {
  if (userId === await ownerUserId()) throw new ApiError(409, "站主口令对应的账号不能修改身份或停用");
  if (userId === actor.userId) throw new ApiError(409, "不能修改自己的身份或停用自己");
  return memberName(userId);
}

export async function setMemberRole(actor: Actor, userId: string, role: Role, now = Date.now()) {
  const name = await assertChangeable(actor, userId);
  await database().prepare(
    "INSERT INTO memberships (user_id,game,role,granted_by,granted_at) VALUES (?,'*',?,?,?) " +
    "ON CONFLICT(user_id,game) DO UPDATE SET role=excluded.role,granted_by=excluded.granted_by,granted_at=excluded.granted_at",
  ).bind(userId, role, actor.userId, now).run();
  await recordAudit(actor, "member.role", `user:${userId}`, `把 ${name} 的身份改为「${roleLabels[role]}」`, now);
}

export async function setMemberActive(actor: Actor, userId: string, active: boolean, now = Date.now()) {
  const name = await assertChangeable(actor, userId);
  const db = database();
  await db.batch([
    db.prepare("UPDATE users SET status=? WHERE id=?").bind(active ? "active" : "disabled", userId),
    ...active ? [] : [db.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now, userId)],
  ]);
  await recordAudit(actor, active ? "member.enable" : "member.disable", `user:${userId}`, `${active ? "恢复" : "停用"}了 ${name}`, now);
}

export async function revokeMemberSessions(actor: Actor, userId: string, now = Date.now()) {
  const name = await memberName(userId);
  const result = await database().prepare("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL")
    .bind(now, userId).run();
  await recordAudit(actor, "member.signout", `user:${userId}`, `让 ${name} 的 ${result.meta.changes} 处登录全部退出`, now);
}

export async function unbindFeishu(actor: Actor, userId: string, now = Date.now()) {
  const name = await memberName(userId);
  const result = await database().prepare("DELETE FROM user_identities WHERE provider='feishu' AND user_id=?").bind(userId).run();
  if (result.meta.changes) await recordAudit(actor, "identity.unbind", `user:${userId}`, `解除了 ${name} 的飞书绑定`, now);
}

export async function inviteMember(actor: Actor, role: Role, note: string | null, now = Date.now()) {
  const invite = await createInvitation(actor, { role, note }, now);
  await recordAudit(actor, "invite.create", "invitation", `生成了身份为「${roleLabels[role]}」的邀请链接${note ? `（${note}）` : ""}`, now);
  return invite;
}

export async function resetLink(actor: Actor, userId: string, now = Date.now()) {
  const name = await assertChangeable(actor, userId);
  const role = await roleOfUser(userId) ?? "viewer";
  const invite = await createInvitation(actor, { role, userId, note: `${name} 重置口令` }, now);
  await recordAudit(actor, "password.resetLink", `user:${userId}`, `为 ${name} 生成了口令重置链接`, now);
  return invite;
}

export async function revokeInvitation(actor: Actor, id: string, now = Date.now()) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new ApiError(400, "邀请无效");
  const result = await database().prepare("UPDATE invitations SET revoked_at=? WHERE id=? AND used_at IS NULL AND revoked_at IS NULL")
    .bind(now, id).run();
  if (!result.meta.changes) throw new ApiError(409, "邀请已被使用或已作废");
  await recordAudit(actor, "invite.revoke", "invitation", "作废了一条邀请链接", now);
}
