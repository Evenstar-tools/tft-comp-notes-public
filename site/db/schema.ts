import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
export const teams = sqliteTable("teams", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  body: text("body").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedAt: text("updated_at").notNull(),
});
export const snapshots = sqliteTable("snapshots", {
  id: text("id").primaryKey(),
  body: text("body").notNull(),
  createdAt: text("created_at").notNull(),
});
export const snapshotMeta = sqliteTable("snapshot_meta", {
  id: text("id").primaryKey(),
  createdBy: text("created_by").notNull(),
  createdByName: text("created_by_name").notNull(),
  note: text("note"),
  parentId: text("parent_id"),
});
export const syncJobs = sqliteTable("sync_jobs", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  status: text("status").notNull(),
  detail: text("detail").notNull(),
  updatedAt: text("updated_at").notNull(),
});
export const ownerContent = sqliteTable("owner_content", {
  scope: text("scope").notNull(),
  target: text("target").notNull(),
  revision: integer("revision").notNull(),
  publishedRevision: integer("published_revision").notNull(),
  published: text("published").notNull(),
  drafts: text("drafts").notNull(),
}, table => [primaryKey({ columns: [table.scope, table.target] })]);
export const ownerContentRevisions = sqliteTable("owner_content_revisions", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  target: text("target").notNull(),
  draftKey: text("draft_key").notNull(),
  revision: integer("revision").notNull(),
  kind: text("kind", { enum: ["draft", "publish", "restore"] }).notNull(),
  body: text("body").notNull(),
  authorId: text("author_id").notNull(),
  authorName: text("author_name").notNull(),
  createdAt: integer("created_at").notNull(),
}, table => [index("owner_content_revisions_target").on(table.scope, table.target, table.draftKey, table.createdAt)]);
export const ownerRecommendationHistory = sqliteTable("owner_recommendation_history", {
  scope: text("scope").notNull(),
  build: integer("build").notNull(),
  body: text("body").notNull(),
}, table => [primaryKey({ columns: [table.scope, table.build] })]);
export const loginAttempts = sqliteTable("login_attempts", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  windowStart: integer("window_start").notNull(),
  lockedUntil: integer("locked_until").notNull().default(0),
});
// Accounts (P1). Times are epoch milliseconds like login_attempts.
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: integer("created_at").notNull(),
  lastLoginAt: integer("last_login_at"),
});
export const userIdentities = sqliteTable("user_identities", {
  provider: text("provider").notNull(),
  subject: text("subject").notNull(),
  userId: text("user_id").notNull(),
  createdAt: integer("created_at").notNull(),
}, table => [primaryKey({ columns: [table.provider, table.subject] })]);
export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  lastSeenAt: integer("last_seen_at").notNull(),
  revokedAt: integer("revoked_at"),
  userAgent: text("user_agent"),
});
// Members and roles (P2). game is '*' for every game until JCC is added.
export const memberships = sqliteTable("memberships", {
  userId: text("user_id").notNull(),
  game: text("game").notNull().default("*"),
  role: text("role").notNull(),
  grantedBy: text("granted_by").notNull(),
  grantedAt: integer("granted_at").notNull(),
}, table => [primaryKey({ columns: [table.userId, table.game] })]);
export const passwordCredentials = sqliteTable("password_credentials", {
  userId: text("user_id").primaryKey(),
  loginName: text("login_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, table => [uniqueIndex("password_credentials_login_name").on(table.loginName)]);
// One-time links: joining as a new member, or resetting a member's password
// (user_id set). Only the SHA-256 of the link token is stored.
export const invitations = sqliteTable("invitations", {
  id: text("id").primaryKey(),
  role: text("role").notNull(),
  userId: text("user_id"),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedBy: text("used_by"),
  usedAt: integer("used_at"),
  revokedAt: integer("revoked_at"),
});
export const auditLog = sqliteTable("audit_log", {
  id: text("id").primaryKey(),
  at: integer("at").notNull(),
  actorId: text("actor_id").notNull(),
  actorName: text("actor_name").notNull(),
  action: text("action").notNull(),
  target: text("target").notNull(),
  summary: text("summary").notNull(),
}, table => [index("audit_log_at").on(table.at)]);
// Guides written on the site. body holds the draft; published_revision is the
// draft revision that went live, or null while it has never been published.
export const webGuides = sqliteTable("web_guides", {
  slug: text("slug").primaryKey(),
  body: text("body").notNull(),
  revision: integer("revision").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: integer("updated_at").notNull(),
  publishedRevision: integer("published_revision"),
});
