import { scope } from "../domain/position-pilot.ts";

// No D1 binding and no forwarding of headers, cookies or arbitrary RPC method names.
export async function publicChanges(request, reader) {
  const reply = (body, status) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  if (request.method !== "GET") return reply({}, 405);
  if (!reader) return reply({}, 404);
  const params = new URL(request.url).searchParams;
  if (params.size !== 1 || params.get("board") !== scope) return reply({}, 400);
  try {
    const change = await reader.published(scope);
    if (change === undefined) return reply({}, 503);
    return reply({ change }, 200);
  } catch { return reply({}, 503); }
}
