import type { NextResponse } from "next/server";
import { sessionHint } from "@/lib/session-hint";
import { sessionCookieOptions } from "./session";

export function markSession(response: NextResponse, request: Request, present: boolean) {
  const options = sessionCookieOptions(request);
  response.cookies.set(sessionHint, present ? "1" : "", {
    ...options, httpOnly: false, maxAge: present ? options.maxAge : 0,
  });
}
