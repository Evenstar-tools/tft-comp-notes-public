"use client";
import { useCallback, useEffect, useState } from "react";
import { roleDescriptions, roleLabels, roles, type Role } from "@/domain/roles";
import { jsonPost, request } from "./api";
import "./members-panel.css";

type Member = {
  id: string; displayName: string; role: Role | null; status: string; loginName: string | null;
  feishu: boolean; breakglass: boolean; createdAt: number; lastLoginAt: number | null; activeSessions: number;
};
type Invitation = {
  id: string; role: Role; note: string | null; userId: string | null; userName: string | null;
  createdAt: number; expiresAt: number; usedAt: number | null; usedByName: string | null; revokedAt: number | null;
};
type AuditEntry = { id: string; at: number; actorName: string; action: string; summary: string };

const time = (value: number | null) => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "—";

function signInMethods(member: Member) {
  return [member.breakglass && "站主口令", member.loginName && `账号 ${member.loginName}`, member.feishu && "飞书"].filter(Boolean).join("、") || "—";
}

const fetchMembers = () => Promise.all([
  request<{ members: Member[]; invitations: Invitation[]; feishuLogin: boolean }>("/api/members", { cache: "no-store" }),
  request<{ entries: AuditEntry[] }>("/api/audit", { cache: "no-store" }),
]);

function invitationState(invite: Invitation, now: number) {
  if (invite.usedAt) return `${invite.usedByName ?? "成员"} 已于 ${time(invite.usedAt)} 使用`;
  if (invite.revokedAt) return "已作废";
  if (invite.expiresAt <= now) return "已过期";
  return `有效至 ${time(invite.expiresAt)}`;
}

// Owner-only: members, their roles and sign-in methods, invitation links and
// the activity record.
export function MembersPanel() {
  const [data, setData] = useState<{ members: Member[]; invitations: Invitation[]; feishuLogin: boolean } | null>(null);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ url: string; label: string } | null>(null);
  const [inviteRole, setInviteRole] = useState<Role>("editor");
  const [inviteNote, setInviteNote] = useState("");
  const [now, setNow] = useState(0);

  const apply = useCallback(([next, log]: [{ members: Member[]; invitations: Invitation[]; feishuLogin: boolean }, { entries: AuditEntry[] }]) => {
    setData(next);
    setAudit(log.entries);
    setNow(Date.now());
    setError("");
  }, []);
  const load = useCallback(() => fetchMembers().then(apply).catch(reason => setError(reason instanceof Error ? reason.message : "读取成员失败")), [apply]);
  useEffect(() => {
    let active = true;
    fetchMembers().then(result => { if (active) apply(result); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "读取成员失败"); });
    return () => { active = false; };
  }, [apply]);

  async function act(body: Record<string, unknown>, done: string, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const result = await request<{ link?: string }>("/api/members", jsonPost(body));
      if (result.link) setLink({ url: result.link, label: done });
      else setStatus(done);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "操作未完成");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setStatus("链接已复制，发给对方即可。");
    } catch {
      setStatus("请手动选中链接复制。");
    }
  }

  if (!data) return <section className="members-panel">{error ? <p className="error" role="alert">{error}</p> : <p className="helper">正在读取成员…</p>}</section>;
  const open = data.invitations.filter(invite => !invite.usedAt && !invite.revokedAt && invite.expiresAt > now);
  const closed = data.invitations.filter(invite => !open.includes(invite));
  return <section className="members-panel" aria-label="成员">
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p className="notice" role="status">{status}</p>}

    <section className="members-invite">
      <h2>邀请新成员</h2>
      <p className="helper">生成一条只能用一次、7 天内有效的链接。对方打开后{data.feishuLogin ? "可以用飞书加入，或" : ""}自己设账号和口令。</p>
      <div className="members-invite-form">
        <label>身份
          <select value={inviteRole} onChange={event => setInviteRole(event.target.value as Role)}>
            {roles.map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}
          </select>
        </label>
        <label>备注（可选）<input value={inviteNote} maxLength={40} placeholder="例如：小王" onChange={event => setInviteNote(event.target.value)} /></label>
        <button type="button" className="primary" disabled={busy}
          onClick={() => void act({ action: "invite", role: inviteRole, note: inviteNote.trim() || undefined }, "邀请链接已生成")
            .then(() => setInviteNote(""))}>生成邀请链接</button>
      </div>
      <p className="helper">{roleDescriptions[inviteRole]}</p>
      {link && <div className="members-link" role="status">
        <strong>{link.label}</strong>
        <input readOnly value={link.url} onFocus={event => event.currentTarget.select()} aria-label="邀请链接" />
        <button type="button" onClick={() => void copy()}>复制链接</button>
        <span className="helper">链接只显示这一次，关掉后无法再查看。</span>
      </div>}
    </section>

    <section>
      <h2>成员 <span className="members-count">{data.members.length}</span></h2>
      <div className="members-table-wrap">
        <table className="members-table">
          <thead><tr><th>成员</th><th>身份</th><th>登录方式</th><th>最近登录</th><th>操作</th></tr></thead>
          <tbody>{data.members.map(member => {
            const locked = member.breakglass;
            return <tr key={member.id} data-disabled={member.status !== "active" || undefined}>
              <td><strong>{member.displayName}</strong>{member.status !== "active" && <span className="members-tag">已停用</span>}</td>
              <td>{locked ? roleLabels.owner : <select aria-label={`${member.displayName} 的身份`} value={member.role ?? ""} disabled={busy}
                onChange={event => void act({ action: "role", userId: member.id, role: event.target.value }, `已把 ${member.displayName} 的身份改为「${roleLabels[event.target.value as Role]}」`)}>
                {!member.role && <option value="">未分配</option>}
                {roles.map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}
              </select>}</td>
              <td>{signInMethods(member)}</td>
              <td>{time(member.lastLoginAt)}{member.activeSessions > 0 && <span className="helper">（{member.activeSessions} 处在线）</span>}</td>
              <td><div className="members-actions">{locked ? <span className="helper">站主口令账号</span> : <>
                <button type="button" disabled={busy} onClick={() => void act({ action: "reset", userId: member.id }, `${member.displayName} 的口令重置链接已生成`)}>
                  {member.loginName ? "重置口令" : "设置口令"}</button>
                {member.activeSessions > 0 && <button type="button" disabled={busy}
                  onClick={() => void act({ action: "signout", userId: member.id }, `已让 ${member.displayName} 全部退出`)}>强制退出</button>}
                {member.feishu && <button type="button" disabled={busy}
                  onClick={() => void act({ action: "unbindFeishu", userId: member.id }, `已解除 ${member.displayName} 的飞书绑定`, `解除 ${member.displayName} 的飞书绑定？解除后他不能再用飞书登录。`)}>解绑飞书</button>}
                {member.status === "active"
                  ? <button type="button" className="danger" disabled={busy}
                    onClick={() => void act({ action: "disable", userId: member.id }, `已停用 ${member.displayName}`, `停用 ${member.displayName}？他会立即被退出，且无法再登录。`)}>停用</button>
                  : <button type="button" disabled={busy} onClick={() => void act({ action: "enable", userId: member.id }, `已恢复 ${member.displayName}`)}>恢复</button>}
              </>}</div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </section>

    <section>
      <h2>邀请链接</h2>
      {open.length ? <ul className="members-invites">{open.map(invite => <li key={invite.id}>
        <span>{invite.userId ? `${invite.userName ?? "成员"} 的口令重置` : `邀请「${roleLabels[invite.role]}」`}{invite.note && !invite.userId ? ` · ${invite.note}` : ""}</span>
        <span className="helper">{invitationState(invite, now)}</span>
        <button type="button" disabled={busy} onClick={() => void act({ action: "revokeInvite", id: invite.id }, "邀请链接已作废")}>作废</button>
      </li>)}</ul> : <p className="helper">没有待使用的邀请链接。</p>}
      {closed.length > 0 && <details><summary>最近 30 天已结束的邀请（{closed.length}）</summary>
        <ul className="members-invites">{closed.map(invite => <li key={invite.id}>
          <span>{invite.userId ? `${invite.userName ?? "成员"} 的口令重置` : `邀请「${roleLabels[invite.role]}」`}{invite.note && !invite.userId ? ` · ${invite.note}` : ""}</span>
          <span className="helper">{invitationState(invite, now)}</span>
        </li>)}</ul>
      </details>}
    </section>

    <section>
      <h2>操作记录</h2>
      {audit?.length ? <ol className="members-audit">{audit.map(entry => <li key={entry.id}>
        <time>{time(entry.at)}</time><strong>{entry.actorName}</strong><span>{entry.summary}</span>
      </li>)}</ol> : <p className="helper">暂无记录。</p>}
    </section>
  </section>;
}
