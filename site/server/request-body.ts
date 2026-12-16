import { ApiError } from "./access-error.ts";

export const bodyLimits = {
  session: 4 * 1024,
  search: 16 * 1024,
  owner: 1024 * 1024,
} as const;

// Cap the actual bytes read because Content-Length can be absent or incorrect.
export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const declared = Number(request.headers.get("content-length"));
  const body = request.body;
  if (Number.isFinite(declared) && declared > maxBytes) {
    void body?.cancel().catch(() => {});
    throw new ApiError(413, "请求内容过长");
  }
  if (!body) return null;
  if (request.bodyUsed) throw new ApiError(400, "请求格式错误");

  const decoder = new TextDecoder();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let bytesRead = 0;
  let text = "";
  try {
    reader = body.getReader();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytesRead += chunk.value.byteLength;
      if (bytesRead > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new ApiError(413, "请求内容过长");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "请求格式错误");
  } finally {
    reader?.releaseLock();
  }

  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
