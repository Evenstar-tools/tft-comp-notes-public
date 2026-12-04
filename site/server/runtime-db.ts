import type { Client, InValue, ResultSet, Row } from "@libsql/client";
import { createClient as createHttpClient } from "@libsql/client/http";

const SCHEMA_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS `settings` (`key` text PRIMARY KEY NOT NULL, `value` text NOT NULL)",
  "CREATE TABLE IF NOT EXISTS `snapshots` (`id` text PRIMARY KEY NOT NULL, `body` text NOT NULL, `created_at` text NOT NULL)",
  "CREATE TABLE IF NOT EXISTS `sync_jobs` (`id` text PRIMARY KEY NOT NULL, `kind` text NOT NULL, `status` text NOT NULL, `detail` text NOT NULL, `updated_at` text NOT NULL)",
  "CREATE TABLE IF NOT EXISTS `teams` (`id` text PRIMARY KEY NOT NULL, `owner_id` text NOT NULL, `body` text NOT NULL, `revision` integer DEFAULT 1 NOT NULL, `updated_at` text NOT NULL)",
  "CREATE TABLE IF NOT EXISTS owner_content (scope text NOT NULL, target text NOT NULL, revision integer NOT NULL, published_revision integer NOT NULL, published text NOT NULL, drafts text NOT NULL, PRIMARY KEY (scope,target))",
  "CREATE TABLE IF NOT EXISTS owner_recommendation_history (scope text NOT NULL, build integer NOT NULL, body text NOT NULL, PRIMARY KEY (scope,build))",
  "CREATE TABLE IF NOT EXISTS `login_attempts` (`key` text PRIMARY KEY NOT NULL, `count` integer NOT NULL, `window_start` integer NOT NULL, `locked_until` integer DEFAULT 0 NOT NULL)",
  "CREATE TABLE IF NOT EXISTS `users` (`id` text PRIMARY KEY NOT NULL, `display_name` text NOT NULL, `status` text DEFAULT 'active' NOT NULL, `created_at` integer NOT NULL, `last_login_at` integer)",
  "CREATE TABLE IF NOT EXISTS `user_identities` (`provider` text NOT NULL, `subject` text NOT NULL, `user_id` text NOT NULL, `created_at` integer NOT NULL, PRIMARY KEY(`provider`, `subject`))",
  "CREATE TABLE IF NOT EXISTS `sessions` (`id` text PRIMARY KEY NOT NULL, `user_id` text NOT NULL, `created_at` integer NOT NULL, `expires_at` integer NOT NULL, `last_seen_at` integer NOT NULL, `revoked_at` integer, `user_agent` text)",
  "CREATE TABLE IF NOT EXISTS `memberships` (`user_id` text NOT NULL, `game` text DEFAULT '*' NOT NULL, `role` text NOT NULL, `granted_by` text NOT NULL, `granted_at` integer NOT NULL, PRIMARY KEY(`user_id`, `game`))",
  "CREATE TABLE IF NOT EXISTS `password_credentials` (`user_id` text PRIMARY KEY NOT NULL, `login_name` text NOT NULL, `password_hash` text NOT NULL, `updated_at` integer NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS `password_credentials_login_name` ON `password_credentials` (`login_name`)",
  "CREATE TABLE IF NOT EXISTS `invitations` (`id` text PRIMARY KEY NOT NULL, `role` text NOT NULL, `user_id` text, `note` text, `created_by` text NOT NULL, `created_at` integer NOT NULL, `expires_at` integer NOT NULL, `used_by` text, `used_at` integer, `revoked_at` integer)",
  "CREATE TABLE IF NOT EXISTS `audit_log` (`id` text PRIMARY KEY NOT NULL, `at` integer NOT NULL, `actor_id` text NOT NULL, `actor_name` text NOT NULL, `action` text NOT NULL, `target` text NOT NULL, `summary` text NOT NULL)",
  "CREATE INDEX IF NOT EXISTS `audit_log_at` ON `audit_log` (`at`)",
  "CREATE TABLE IF NOT EXISTS `web_guides` (`slug` text PRIMARY KEY NOT NULL, `body` text NOT NULL, `revision` integer NOT NULL, `updated_by` text NOT NULL, `updated_at` integer NOT NULL, `published_revision` integer)",
  "CREATE TABLE IF NOT EXISTS `owner_content_revisions` (`id` text PRIMARY KEY NOT NULL, `scope` text NOT NULL, `target` text NOT NULL, `draft_key` text NOT NULL, `revision` integer NOT NULL, `kind` text NOT NULL, `body` text NOT NULL, `author_id` text NOT NULL, `author_name` text NOT NULL, `created_at` integer NOT NULL)",
  "CREATE INDEX IF NOT EXISTS `owner_content_revisions_target` ON `owner_content_revisions` (`scope`, `target`, `draft_key`, `created_at`)",
  "CREATE TABLE IF NOT EXISTS `snapshot_meta` (`id` text PRIMARY KEY NOT NULL, `created_by` text NOT NULL, `created_by_name` text NOT NULL, `note` text, `parent_id` text)",
];

export const runtimeSchemaStatements: readonly string[] = SCHEMA_STATEMENTS;

type DatabaseConnection = { key: string; client: Promise<Client>; initialized?: Promise<Client> };
let cached: DatabaseConnection | undefined;

async function ensureSchema(db: Client): Promise<Client> {
  await db.batch(SCHEMA_STATEMENTS, "write");
  return db;
}

function databaseConnection(): DatabaseConnection {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("站点数据库尚未配置 DATABASE_URL");
  const authToken = process.env.DATABASE_AUTH_TOKEN;
  const cacheKey = `${url}\0${authToken ?? ""}`;
  if (cached?.key === cacheKey) return cached;
  let client: Promise<Client>;
  if (url.startsWith("file:")) {
    client = import("@libsql/client").then(({ createClient }) => createClient({ url }));
  } else {
    const endpoint = new URL(url);
    if (!["https:", "libsql:"].includes(endpoint.protocol) || !endpoint.hostname ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
      throw new Error("远程数据库须使用不含凭据和查询参数的 HTTPS 或 libSQL 地址");
    if (!authToken) throw new Error("站点数据库尚未配置 DATABASE_AUTH_TOKEN");
    client = Promise.resolve(createHttpClient({ url: url.replace(/^libsql:/i, "https:"), authToken }));
  }
  const connection: DatabaseConnection = { key: cacheKey, client: client.catch(error => {
    if (cached === connection) cached = undefined;
    throw error;
  }) };
  return cached = connection;
}

export function getDatabaseClient(): Promise<Client> {
  const connection = databaseConnection();
  connection.initialized ??= connection.client.then(ensureSchema).catch(error => {
    if (cached === connection) cached = undefined;
    throw error;
  });
  return connection.initialized;
}

// The public read can use an established database on a cold worker without
// taking the schema write lock. New installations still get their tables.
export async function readPublishedRows<T>(sql: string, args: InValue[]): Promise<T> {
  const query = { sql, args };
  const connection = databaseConnection();
  const client = await connection.client;
  let result: ResultSet;
  try {
    result = await client.execute(query);
  } catch (error) {
    if (client.closed && cached === connection) cached = undefined;
    if (!(error instanceof Error) || !/no such table: (?:main\.)?(?:settings|snapshots|owner_content)\b/i.test(error.message)) throw error;
    result = await (await getDatabaseClient()).execute(query);
  }
  const row = result.rows[0];
  if (!row) throw new Error("未读取到公开阵容版本");
  return row as T;
}

function writeResult(result: ResultSet) {
  return { meta: { changes: result.rowsAffected } };
}

interface PreparedStatement {
  query: { sql: string; args: InValue[] };
  bind(...params: InValue[]): PreparedStatement;
  first<T = Row>(): Promise<T | null>;
  all<T = Row>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

function statement(sql: string, args: InValue[] = []): PreparedStatement {
  const query = { sql, args };
  const execute = async () => (await getDatabaseClient()).execute(query);
  return {
    query,
    bind: (...params: InValue[]) => statement(sql, params),
    async first<T = Row>(): Promise<T | null> {
      return ((await execute()).rows[0] as T | undefined) ?? null;
    },
    async all<T = Row>(): Promise<{ results: T[] }> {
      return { results: (await execute()).rows as T[] };
    },
    async run() {
      return writeResult(await execute());
    },
  };
}

const db = {
  prepare: statement,
  async batch(statements: PreparedStatement[]) {
    const results = await (await getDatabaseClient()).batch(
      statements.map(({ query }) => query),
      "write",
    );
    return results.map(writeResult);
  },
};

export function database() {
  return db;
}
