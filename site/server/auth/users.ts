import { database } from "../runtime-db";

// The owner's user id is the existing settings.owner_id ("edgeone-owner" on
// every current deployment), so teams.owner_id and archives stay valid with no
// data rewrite. The access code becomes the owner's "breakglass" identity, and
// that account always keeps the owner role so the site cannot lock itself out.
export const legacyOwnerId = "edgeone-owner";
export const ownerDisplayName = "站主";

export async function ownerUserId() {
  const row = await database().prepare("SELECT value FROM settings WHERE key='owner_id'").first<{ value: string }>();
  return row?.value || legacyOwnerId;
}

export async function ensureOwnerUser(now = Date.now()) {
  const db = database();
  await db.prepare("INSERT INTO settings (key,value) VALUES ('owner_id',?) ON CONFLICT(key) DO NOTHING")
    .bind(legacyOwnerId).run();
  const ownerId = await ownerUserId();
  await db.batch([
    db.prepare("INSERT INTO users (id,display_name,status,created_at) VALUES (?,?,'active',?) ON CONFLICT(id) DO NOTHING")
      .bind(ownerId, ownerDisplayName, now),
    db.prepare(
      "INSERT INTO user_identities (provider,subject,user_id,created_at) VALUES ('breakglass','owner',?,?) " +
      "ON CONFLICT(provider,subject) DO NOTHING",
    ).bind(ownerId, now),
    db.prepare(
      "INSERT INTO memberships (user_id,game,role,granted_by,granted_at) VALUES (?,'*','owner',?,?) " +
      "ON CONFLICT(user_id,game) DO UPDATE SET role='owner'",
    ).bind(ownerId, ownerId, now),
  ]);
  return ownerId;
}
