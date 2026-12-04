"use client";
import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from "react";
import { jsonPost, request } from "./api";
import "@/app/owner-login.css";

type Invitation = {
  role: string; roleLabel: string; roleDescription: string; reset: boolean;
  displayName: string | null; loginName: string | null; expiresAt: number; feishuLogin: boolean;
};

const noSubscription = () => () => {};
const tokenFromUrl = () => new URLSearchParams(window.location.search).get("token") ?? "";

// The page an invitation or password-reset link opens.
export function InviteAccept() {
  const token = useSyncExternalStore(noSubscription, tokenFromUrl, () => null);
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const ids = { name: useId(), login: useId(), password: useId(), confirm: useId() };

  useEffect(() => {
    if (token === null) return;
    const controller = new AbortController();
    request<Invitation>("/api/invitations?" + new URLSearchParams({ token }), { cache: "no-store", signal: controller.signal })
      .then(setInvite)
      .catch(reason => { if (!controller.signal.aborted) setLoadError(reason instanceof Error ? reason.message : "邀请链接无效"); });
    return () => controller.abort();
  }, [token]);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const data = new FormData(event.currentTarget);
    if (data.get("password") !== data.get("confirm")) {
      setError("两次输入的口令不一致");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await request("/api/invitations", jsonPost({
        token, loginName: data.get("loginName"), displayName: data.get("displayName"), password: data.get("password"),
      }));
      window.location.assign("/manage");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "没有完成，请重试");
      setSubmitting(false);
    }
  }

  if (loadError) return <section className="empty-state owner-login"><h1>邀请链接不可用</h1><p role="alert">{loadError}</p>
    <p>请向站主重新要一条链接。</p></section>;
  if (!invite) return <section className="empty-state owner-login"><h1>正在读取邀请…</h1></section>;
  return <section className="empty-state owner-login">
    <h1>{invite.reset ? "设置新口令" : "加入云顶之弈阵容笔记"}</h1>
    {invite.reset
      ? <p>{invite.displayName ?? "成员"}，请设置新的登录口令。设置后，你在其他设备上的登录会全部退出。</p>
      : <p>你被邀请以「<strong>{invite.roleLabel}</strong>」身份加入：{invite.roleDescription}。</p>}
    {!invite.reset && invite.feishuLogin && <>
      <a className="button owner-login-feishu" href={"/api/auth/feishu/start?" + new URLSearchParams({ mode: "invite", invite: token ?? "" })}>用飞书加入</a>
      <p className="helper">或者设置账号和口令：</p>
    </>}
    <form method="post" onSubmit={accept}>
      {!invite.reset && <>
        <label htmlFor={ids.name}>显示名称</label>
        <input id={ids.name} name="displayName" maxLength={20} required placeholder="别人看到的名字" />
      </>}
      <label htmlFor={ids.login}>账号</label>
      <input id={ids.login} name="loginName" autoComplete="username" minLength={3} maxLength={32} required
        defaultValue={invite.loginName ?? ""} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,31}" title="3–32 位英文字母、数字或 . _ -" />
      <label htmlFor={ids.password}>口令</label>
      <input id={ids.password} name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
      <label htmlFor={ids.confirm}>再输一次口令</label>
      <input id={ids.confirm} name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
      <button className="primary" type="submit" disabled={submitting}>{submitting ? "正在提交…" : invite.reset ? "保存新口令" : "加入"}</button>
    </form>
    <p className="helper">账号用英文字母或数字，口令至少 8 位。链接有效至 {new Date(invite.expiresAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}。</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
