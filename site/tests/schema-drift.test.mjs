import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { createClient } from "@libsql/client";
import { runtimeSchemaStatements } from "../server/runtime-db.ts";

const migrationsDir = new URL("../drizzle/", import.meta.url);

async function describeTables(client) {
  const { rows } = await client.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name",
  );
  const tables = {};
  for (const { name } of rows) {
    const columns = await client.execute(`PRAGMA table_info(\`${name}\`)`);
    tables[name] = columns.rows
      .map(column => ({
        name: column.name,
        type: String(column.type).toLowerCase(),
        notnull: Number(column.notnull),
        dflt: column.dflt_value === null ? null : String(column.dflt_value),
        pk: Number(column.pk),
      }))
      .sort((first, second) => first.name.localeCompare(second.name));
  }
  return tables;
}

// The site creates its tables at runtime (server/runtime-db.ts) while
// drizzle/ holds the versioned migrations. Both must describe the same schema.
test("drizzle migrations and runtime DDL produce the same tables", async () => {
  const runtime = createClient({ url: "file::memory:" });
  const migrated = createClient({ url: "file::memory:" });
  try {
    await runtime.batch([...runtimeSchemaStatements], "write");
    const files = readdirSync(migrationsDir).filter(file => /^\d{4}_.*\.sql$/.test(file)).sort();
    assert.ok(files.length > 0, "no drizzle migrations found");
    for (const file of files) {
      const statements = readFileSync(new URL(file, migrationsDir), "utf8")
        .split("--> statement-breakpoint")
        .map(statement => statement.trim())
        .filter(Boolean);
      await migrated.batch(statements, "write");
    }
    assert.deepEqual(await describeTables(migrated), await describeTables(runtime));
    for (const client of [runtime, migrated]) {
      const { rows } = await client.execute("PRAGMA index_info(owner_content_revisions_target)");
      assert.deepEqual(rows.map(column => column.name), ["scope", "target", "draft_key", "created_at"]);
    }
  } finally {
    runtime.close();
    migrated.close();
  }
});
