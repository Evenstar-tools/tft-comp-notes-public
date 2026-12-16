"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Permission, Role } from "@/domain/roles";
import { sessionHint } from "@/lib/session-hint";
import { request } from "./api";
// isOwner means "may use the workspace" (any member role); finer checks use useCan.
type Session = {
  signedIn: boolean; isOwner: boolean; loginConfigured: boolean; databaseConfigured: boolean;
  memberLogin?: boolean; feishuLogin?: boolean; permissions?: Permission[];
  user?: { id: string; displayName: string; role: Role; roleLabel: string } | null;
};
// A public reader can use local features without loading the login form's configuration.
const guest: Session = { signedIn: false, isOwner: false, loginConfigured: false, databaseConfigured: false };
// Static pages skip edge middleware. A tab that already verified a session
// can recover a lost hint via the API without probing every anonymous visit.
export function rememberSessionCheck(present: boolean) {
  try {
    if (present) sessionStorage.setItem(sessionHint, "1");
    else sessionStorage.removeItem(sessionHint);
  } catch { /* Storage disabled. The session cookie is still authoritative. */ }
}

function needsSessionCheck() {
  try {
    if (document.cookie.split(";").some(pair => pair.trim() === sessionHint + "=1")) return true;
  } catch { return true; }
  try { return sessionStorage.getItem(sessionHint) === "1"; } catch { return false; }
}

const Context = createContext<{ session: Session | null; error: string; refresh: () => Promise<void> }>({ session: null, error: "", refresh: async () => {} });
export function OwnerSession({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<Promise<void> | null>(null);
  const refresh = useCallback(() => {
    pending.current ??= request<Session>("/api/session")
      .then(value => { rememberSessionCheck(value.signedIn); setSession(value); setError(""); })
      .catch(error => { setSession(null); setError(error instanceof Error ? error.message : "身份读取失败"); })
      .finally(() => { pending.current = null; });
    return pending.current;
  }, []);
  useEffect(() => {
    if (needsSessionCheck()) void refresh();
    else setSession(guest);
  }, [refresh]);
  return <Context.Provider value={{ session, error, refresh }}>{children}</Context.Provider>;
}
export function useOwnerSession() { return useContext(Context); }

export function useLoginSession() {
  const state = useOwnerSession();
  const { session, refresh } = state;
  useEffect(() => {
    if (session === guest) void refresh();
  }, [session, refresh]);
  return session === guest ? { ...state, session: null } : state;
}
export function useCan(permission: Permission) {
  return useContext(Context).session?.permissions?.includes(permission) ?? false;
}
