"use client";
import { useId, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ownerEditorPath } from "@/domain/links";
import { feishuLoginMessage } from "@/domain/login-messages";
import { InviteLinkForm } from "./InviteLinkForm";
import { useLoginSession } from "./OwnerSession";
import { jsonPost, request } from "./api";
import "@/app/owner-login.css";

const noSubscription = () => () => {};
const feishuResult = () => new URLSearchParams(window.location.search).get("feishu");
// Where Feishu should bring the member back to: this page without the result code.
const returnPath = () => {
  const url = new URL(window.location.href);
  url.searchParams.delete("feishu");
  return url.pathname + url.search;
};

export function OwnerGate({ children, fromSearch = false, resumeTitle, readerHref }: {
  children: ReactNode; fromSearch?: boolean; resumeTitle?: string; readerHref?: string;
}) {
  const { session, error: sessionError, refresh } = useLoginSession();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const pathname = usePathname();
  const nameId = useId();
  const codeId = useId();
  const feishuMessage = feishuLoginMessage(useSyncExternalStore(noSubscription, feishuResult, () => null));
  const next = useSyncExternalStore(noSubscription, returnPath, () => "/manage");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const loginName = String(data.get("loginName") ?? "").trim();
    const secret = data.get("code");
    setSubmitting(true);
    setError("");
    try {
      const login = await request<{ permissions: string[] }>("/api/session", jsonPost(loginName ? { loginName, password: secret } : { code: secret }));
      form.reset();
      if (fromSearch && pathname?.startsWith("/guides/")) {
        const state = { ...window.history.state };
        delete state.siteSearchVisit;
        window.history.replaceState(state, "");
        window.location.reload();
      } else if (fromSearch) window.location.assign(login.permissions.includes("draft:write") ? ownerEditorPath : "/manage");
      else await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  }

  if (session?.isOwner && !session.permissions?.includes("draft:write") && (fromSearch || pathname === ownerEditorPath)) {
    if (fromSearch) return <a className="text-link" href="/manage">查看网页草稿</a>;
    return <section className="empty-state owner-login">
      <h1>只读编辑器</h1>
      <p>当前账号可查看草稿和历史。个人排阵可以保存到本机。</p>
      <p><a href="/manage">查看网页草稿</a>　<a href="/editor">使用本机编辑器</a></p>
    </section>;
  }
  if (session?.isOwner) return <>{children}</>;
  const canSignIn = session && (session.loginConfigured || session.memberLogin);
  return (
    <section className={fromSearch ? "owner-login owner-login-in-search" : "empty-state owner-login"}>
      {fromSearch ? <h2>登录</h2> : <h1>{resumeTitle ?? (pathname === "/manage" ? "发布管理" : "阵容编辑器")}</h1>}
      {!session ? (
        sessionError ? <button type="button" onClick={() => void refresh()}>重新读取登录状态</button> : <p>正在读取登录状态…</p>
      ) : canSignIn ? <>
        {session.feishuLogin && <a className="button owner-login-feishu" href={"/api/auth/feishu/start?" + new URLSearchParams({ next })}>用飞书登录</a>}
        <form method="post" onSubmit={signIn}>
          {session.memberLogin && <>
            <label htmlFor={nameId}>账号</label>
            <input id={nameId} name="loginName" autoComplete="username" maxLength={32} placeholder="站主直接留空" />
          </>}
          <label htmlFor={codeId}>{session.memberLogin ? "口令" : "站主口令"}</label>
          <input id={codeId} name="code" type="password" autoComplete="current-password" maxLength={256} required />
          <button className="primary" type="submit" disabled={submitting}>{submitting ? "正在登录…" : "登录"}</button>
        </form>
      </> : <p>登录尚未配置。</p>}
      {(error || sessionError || feishuMessage) && <p role="alert">{error || sessionError || feishuMessage}</p>}
      {session?.signedIn && !session.isOwner && <p>当前账号没有后台权限，请联系站主。</p>}
      {!fromSearch && session && <details className="login-invitation">
        <summary>收到邀请或重置链接？</summary>
        <InviteLinkForm />
      </details>}
      {!fromSearch && <a href={readerHref ?? "/editor"}>{readerHref ? "查看公开页面" : "返回游客编辑器"}</a>}
    </section>
  );
}
