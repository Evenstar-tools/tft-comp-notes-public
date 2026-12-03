import { ApiError } from "./access";

export const bodyLimits = {
  session: 4 * 1024,
  search: 16 * 1024,
  owner: 1024 * 1024,
} as const;

// Reads a JSON request body with a hard size cap. Content-Length is checked
// first when present, then the actual byte length, because the header can be
// absent or wrong. Malformed JSON yields null so the caller's schema returns
// its usual 400 instead of an unhandled 500.
export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError(413, "请求内容过长");
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new ApiError(400, "请求格式错误");
  }
  if (Buffer.byteLength(text, "utf8") > maxBytes) throw new ApiError(413, "请求内容过长");
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
