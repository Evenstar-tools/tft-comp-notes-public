import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Member passwords are stored as salted scrypt hashes:
// scrypt$<N>$<r>$<p>$<salt>$<hash>, base64url salt and hash.
const N = 16384;
const r = 8;
const p = 1;
const keyLength = 32;

export const minPasswordLength = 8;
export const maxPasswordLength = 128;

function derive(password: string, salt: Buffer, cost = N, blockSize = r, parallel = p) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keyLength, { N: cost, r: blockSize, p: parallel, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ["scrypt", N, r, p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, stored: string) {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [cost, blockSize, parallel] = parts.slice(1, 4).map(Number);
  if (![cost, blockSize, parallel].every(Number.isInteger) || cost > 1 << 17 || blockSize > 16 || parallel > 4) return false;
  const expected = Buffer.from(parts[5], "base64url");
  const key = await derive(password, Buffer.from(parts[4], "base64url"), cost, blockSize, parallel);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// A hash of a random password, compared against when the login name is
// unknown so the response time does not reveal which names exist.
let decoy: Promise<string> | undefined;
export function decoyHash() {
  return decoy ??= hashPassword(randomBytes(16).toString("base64url"));
}

export function passwordProblem(password: unknown) {
  if (typeof password !== "string") return "请输入口令";
  if (password.length < minPasswordLength) return `口令至少 ${minPasswordLength} 位`;
  if (password.length > maxPasswordLength) return "口令过长";
  return null;
}

// Login names: 3–32 letters, digits, dot, dash or underscore; case-insensitive.
export function normalizeLoginName(value: unknown) {
  if (typeof value !== "string") return null;
  const name = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(name) ? name : null;
}

export function normalizeDisplayName(value: unknown) {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  return name.length >= 1 && name.length <= 20 ? name : null;
}
