"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { feishuLoginMessage } from "@/domain/login-messages";
import { roleDescriptions, roleLabels, type Role } from "@/domain/roles";
import { request } from "./api";
import "./members-panel.css";

type Account = { displayName: string; role: Role; loginName: string | null; feishu: boolean; breakglass: boolean; feishuLogin: boolean };

const noSubscription = () => () => {};
const feishuResult = () => new URLSearchParams(window.location.search).get("feishu");

// The signed-in member's own account: role and sign-in methods.
export function AccountPanel() {
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const result = useSyncExternalStore(noSubscription, feishuResult, () => null);
  useEffect(() => {
    const controller = new AbortController();
    request<Account>("/api/account", { cache: "no-store", signal: controller.signal })
      .then(setAccount)
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "读取账号失败"); });
    return () => controller.abort();
  }, []);
  if (!account) return <section className="members-panel">{error ? <p className="error" role="alert">{error}</p> : <p className="helper">正在读取账号…</p>}</section>;
  return <section className="members-panel account-panel" aria-label="我的账号">
    {result && <p className={result === "bound" ? "notice" : "error"} role="status">{feishuLoginMessage(result)}</p>}
    <dl>
      <dt>名称</dt><dd>{account.displayName}</dd>
      <dt>身份</dt><dd>{roleLabels[account.role]}<span className="helper">　{roleDescriptions[account.role]}</span></dd>
      <dt>登录方式</dt><dd>{[account.breakglass && "站主口令", account.loginName && `账号 ${account.loginName}`, account.feishu && "飞书"].filter(Boolean).join("、") || "—"}</dd>
    </dl>
    {account.feishuLogin && !account.feishu && <p>
      <a className="button" href={"/api/auth/feishu/start?" + new URLSearchParams({ mode: "bind", next: "/manage?tab=account" })}>绑定飞书账号</a>
      <span className="helper">　绑定后可以直接用飞书登录。</span>
    </p>}
    {!account.breakglass && <p className="helper">忘记口令时请联系站主，站主会发给你一条重置链接。</p>}
  </section>;
}
