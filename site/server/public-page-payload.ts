import { gzipSync } from "node:zlib";

// The production renderer sends dynamic HTML without response compression.
export function packPublicPagePayload(value: object): string {
  return gzipSync(JSON.stringify(value)).toString("base64");
}
