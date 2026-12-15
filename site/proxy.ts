import { NextResponse, type NextRequest } from "next/server";
import { publicReadPath } from "@/domain/public-read";
import { sessionHint } from "@/lib/session-hint";
import routes from "@/.home-guides/routes.json";

const guideRoutes = new Set(routes);

// Public routing is only an optimization. An incompatible host adapter must
// leave the original route (including its normal authentication checks) usable.
export function proxy(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next();
  try {
    return routeRead(request);
  } catch {
    console.warn("Public read routing unavailable, using the original page");
    return NextResponse.next();
  }
}

function routeRead(request: NextRequest) {
  const url = new URL(request.url);
  if (request.cookies.has("tft_session") || request.cookies.has("tft_owner_session")) {
    const response = NextResponse.next();
    if (!request.cookies.has(sessionHint)) {
      // One-time migration of existing HttpOnly sessions. Only the API can
      // confirm a valid session, and it clears the signal on expired tokens.
      response.cookies.set(sessionHint, "1", {
        path: "/", sameSite: "lax", secure: url.protocol === "https:",
      });
      response.headers.set("Cache-Control", "private, no-store");
    }
    return response;
  }
  const dest = publicReadPath(url.pathname, url.searchParams, guideRoutes);
  return dest ? NextResponse.rewrite(new URL(dest, request.url)) : NextResponse.next();
}

export const config = {
  matcher: [
    "/", "/guides/:id", "/combos", "/traits/medley", "/updates",
    { source: "/((?!api/|_next/|.*\\..*).*)", has: [{ type: "cookie", key: "tft_session" }], missing: [{ type: "cookie", key: "tft_check_session" }] },
    { source: "/((?!api/|_next/|.*\\..*).*)", has: [{ type: "cookie", key: "tft_owner_session" }], missing: [{ type: "cookie", key: "tft_check_session" }] },
  ],
};
