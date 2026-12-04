"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Permission, Role } from "@/domain/roles";
import { request } from "./api";
// isOwner means "may use the workspace" (any member role); finer checks use useCan.
type Session = {
  signedIn: boolean; isOwner: boolean; loginConfigured: boolean; databaseConfigured: boolean;
  memberLogin?: boolean; feishuLogin?: boolean; permissions?: Permission[];
  user?: { id: string; displayName: string; role: Role; roleLabel: string } | null;
};
const Context = createContext<{ session: Session | null; error: string; refresh: () => Promise<void> }>({ session: null, error: "", refresh: async () => {} });
export function OwnerSession({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try { setSession(await request<Session>("/api/session")); setError(""); }
    catch (error) { setError(error instanceof Error ? error.message : "身份读取失败"); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <Context.Provider value={{ session, error, refresh }}>{children}</Context.Provider>;
}
export function useOwnerSession() { return useContext(Context); }
export function useCan(permission: Permission) {
  return useContext(Context).session?.permissions?.includes(permission) ?? false;
}
