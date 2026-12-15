import { NextResponse, type NextRequest } from "next/server";
import { publicReadPath } from "@/domain/public-read";
import { sessionHint } from "@/lib/session-hint";

// EdgeOne supports the edge middleware runtime. Keep Node-only database and
// authentication code out of the routing decision. A cookie never grants access.
export function middleware(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next();
  if (request.cookies.has("tft_session") || request.cookies.has("tft_owner_session")) {
    const response = NextResponse.next();
    if (!request.cookies.has(sessionHint)) {
      // One-time migration of existing HttpOnly sessions. Only the API can
      // confirm a valid session, and it clears the signal on expired tokens.
      response.cookies.set(sessionHint, "1", {
        path: "/", sameSite: "lax", secure: request.nextUrl.protocol === "https:",
      });
      response.headers.set("Cache-Control", "private, no-store");
    }
    return response;
  }
  const dest = publicReadPath(request.nextUrl.pathname, request.nextUrl.searchParams);
  if (!dest) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = dest;
  url.search = "";
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: [
    "/", "/guides/:id", "/combos", "/traits/medley", "/updates",
    { source: "/((?!api/|_next/|.*\\..*).*)", has: [{ type: "cookie", key: "tft_session" }], missing: [{ type: "cookie", key: "tft_check_session" }] },
    { source: "/((?!api/|_next/|.*\\..*).*)", has: [{ type: "cookie", key: "tft_owner_session" }], missing: [{ type: "cookie", key: "tft_check_session" }] },
  ],
};
