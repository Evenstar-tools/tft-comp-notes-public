import { gunzipSync } from "fflate";

export function unpackPublicPagePayload<T>(encoded: string): T {
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(gunzipSync(bytes))) as T;
}
