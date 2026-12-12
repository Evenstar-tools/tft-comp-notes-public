export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function request<T = any>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => {
    throw new RequestError(response.status, response.ok ? "服务器响应不完整，请先核对最新状态。" : `请求失败（${response.status}），请稍后重试。`);
  });
  if (!response.ok)
    throw new RequestError(response.status,
      (body as { error?: string }).error ?? `请求失败（${response.status}）`,
    );
  return body as T;
}
export const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
