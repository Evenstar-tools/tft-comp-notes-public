"use client";
import { useEffect, useState } from "react";
import { season, unitMap } from "@/data";
import { usedPopulation } from "@/domain/team";
import { readTeamStage } from "@/domain/team-stages";
import type { Team } from "@/domain/types";
import type { WebGuideSummary } from "@/server/web-guides";
import {
  detectWebGuideRoles, suggestWebGuideSlug, webGuideCategories, webGuidePlaystyles,
  type WebGuideBoardSummary,
  type WebGuideDraft, type WebGuideInput, type WebGuideIssue,
} from "@/domain/web-guide";
import { jsonPost, request, RequestError } from "./api";
import { MatrixDialog } from "./MatrixDetails";
import "./publish-guide-dialog.css";
import { WebGuideBoardStats } from "./WebGuideBoardStats";

type Role = "carry" | "tank" | "second";
const revisionConflict = "这篇攻略刚被其他人改过，请关掉弹窗重新打开";
const roleNames: Record<Role, string> = { carry: "主C", tank: "主坦", second: "副C" };
const cycle: (Role | undefined)[] = [undefined, "carry", "tank", "second"];
const unitName = (id: string) => unitMap.get(id)?.name ?? id;
const splitList = (text: string) => [...new Set(text.split(/[,，、;；\n]/).map(entry => entry.trim()).filter(Boolean))];

// Publish the board on the editor as a guide, or update the guide it is
// already in. Roles are read off the gear; the author only fixes exceptions.
export function PublishGuideDialog({ team: current, save, onClose }: {
  team: Team; save: () => Promise<Team>; onClose: () => void;
}) {
  // Keep the board as it was when the dialog opened; saving refreshes the editor copy.
  const [team] = useState(() => readTeamStage(current, "late"));
  const [draft, setDraft] = useState<WebGuideDraft | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [boardStats, setBoardStats] = useState<WebGuideBoardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [title, setTitle] = useState(team.name.trim());
  const [category, setCategory] = useState<WebGuideInput["category"]>(
    (webGuideCategories as readonly string[]).includes(team.category) ? team.category as WebGuideInput["category"] : "慢搜阵容");
  const [playstyle, setPlaystyle] = useState("84");
  const [summary, setSummary] = useState(team.notes.trim().slice(0, 300));
  const [aliases, setAliases] = useState("");
  const [slug, setSlug] = useState("");
  const [stats, setStats] = useState(true);
  const [roles, setRoles] = useState<Record<string, Role>>(() => {
    const found = detectWebGuideRoles(team, season);
    return Object.fromEntries([...found.carry.map(id => [id, "carry"]), ...found.tank.map(id => [id, "tank"])]);
  });
  const [issues, setIssues] = useState<WebGuideIssue[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [slugError, setSlugError] = useState("");
  const [slugExpanded, setSlugExpanded] = useState(false);
  const [conflicted, setConflicted] = useState(false);
  // Once a guide has gone live its title and text belong to the page pencil, like repository guides.
  const [textOnPage, setTextOnPage] = useState(false);
  const [published, setPublished] = useState<{ slug: string; title: string } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const { guides } = await request<{ guides: WebGuideSummary[] }>("/api/web-guides");
      const matches = guides.filter(guide => guide.teamIds.includes(team.id)).sort((a, b) => b.updatedAt - a.updatedAt);
      const owner = matches.find(guide => guide.status === "live" || guide.status === "changed") ??
        matches.find(guide => guide.status === "draft") ?? matches[0];
      if (owner) {
        const result = await request<{ draft: WebGuideDraft; revision: number }>("/api/web-guides?slug=" + encodeURIComponent(owner.slug));
        if (!active) return;
        const { draft } = result;
        const board = draft.boards.find(entry => entry.team.id === team.id);
        setUpdating(true);
        if (!board) {
          setConflicted(true);
          setError("这张棋盘已从攻略移除，请关掉弹窗重新打开");
          return;
        }
        setDraft(draft); setRevision(result.revision); setBoardStats(owner.boards); setTextOnPage(owner.status !== "draft");
        setTitle(draft.title); setCategory(draft.category); setPlaystyle(draft.playstyle); setSummary(draft.summary);
        setAliases((draft.aliases ?? []).join("、")); setSlug(draft.slug); setStats(board.stats !== false);
        setRoles(Object.fromEntries((["carry", "tank", "second"] as const)
          .flatMap(role => (board[role] ?? []).map(id => [id, role]))));
      } else {
        const base = suggestWebGuideSlug(detectWebGuideRoles(team, season).carry, season);
        const { slug: free } = await request<{ slug: string }>("/api/web-guides?suggest=" + encodeURIComponent(base));
        if (active) setSlug(free);
      }
    })().catch(reason => {
      if (active) { setError(reason.message); setConflicted(true); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [team]);

  const pieces = [...new Map(team.pieces.map(piece => [piece.unitId, piece])).values()];
  const pick = (role: Role) => pieces.filter(piece => roles[piece.unitId] === role).map(piece => piece.unitId).slice(0, 3);
  const errors = issues?.filter(issue => issue.severity === "error") ?? [];
  const warnings = issues?.filter(issue => issue.severity === "warning") ?? [];
  const changed = () => { setIssues(null); setConfirmed(false); };

  const publish = async () => {
    if (busy || conflicted) return;
    setBusy(true); setError(""); setSlugError("");
    let publishing = false;
    async function publishRevision(version: number, confirmWarnings: boolean) {
      publishing = true;
      await request("/api/web-guides", jsonPost({ action: "publish", slug, revision: version, confirmWarnings }));
      setPublished({ slug, title: title.trim() });
    }
    try {
      // Confirm only the exact draft the author reviewed. Edits clear issues
      // and require a fresh save. Publication also checks the revision server-side.
      if (issues !== null && revision !== null) {
        if (errors.length || (warnings.length && !confirmed)) return;
        await publishRevision(revision, warnings.length > 0);
        return;
      }
      if (updating && !draft?.boards.some(entry => entry.team.id === team.id)) {
        setConflicted(true);
        setError("这张棋盘已从攻略移除，请关掉弹窗重新打开");
        return;
      }
      const latest = await save();
      if (updating && latest.id !== team.id) {
        setConflicted(true);
        setError("当前棋盘已切换，请关掉弹窗重新打开");
        return;
      }
      const board = { teamId: latest.id, carry: pick("carry"), tank: pick("tank"),
        ...(pick("second").length && { second: pick("second") }), ...(!stats && { stats: false }) };
      const asInput = ({ team: other, carry, tank, second, stats: otherStats }: WebGuideDraft["boards"][number]) => ({
        teamId: other.id, carry, tank, ...(second?.length && { second }), ...(otherStats === false && { stats: false }) });
      const names = splitList(aliases);
      const guide: WebGuideInput = {
        slug, title: title.trim(), category, playstyle: playstyle.trim(), summary: summary.trim(),
        tips: draft?.tips ?? [], ...(draft?.credit && { credit: draft.credit }),
        ...(names.length && { aliases: names }),
        boards: draft ? draft.boards.map(entry => entry.team.id === latest.id ? board : asInput(entry)) : [board],
        primaryTeamId: draft?.primaryTeamId ?? latest.id,
        refreshTeamIds: [latest.id],
      };
      const saved = await request<{ revision: number; issues: WebGuideIssue[] }>("/api/web-guides",
        jsonPost({ action: "save", revision, guide }));
      setRevision(saved.revision);
      setIssues(saved.issues);
      if (saved.issues.length) return;
      await publishRevision(saved.revision, false);
    } catch (reason) {
      if (reason instanceof RequestError && reason.status === 409) {
        if (!publishing && revision === null) { setSlugError(reason.message); setSlugExpanded(true); }
        else { setConflicted(true); setError(revisionConflict); }
      } else {
        setError(reason instanceof Error ? reason.message : "发布未完成");
      }
    } finally {
      setBusy(false);
    }
  };

  return <MatrixDialog title={updating ? "更新攻略" : "发布成攻略"} closeLabel="关闭发布" className="publish-guide-dialog" onClose={() => { if (!busy) onClose(); }}>
    {loading ? <p className="helper" role="status">正在读取…</p> : published ? <div className="publish-guide-done" role="status">
      <p>「{published.title}」已上线。</p>
      <a className="button primary" href={"/guides/" + published.slug}>打开攻略</a>
      <button type="button" onClick={onClose}>继续编辑</button>
    </div> : <form className="publish-guide-form" onSubmit={event => { event.preventDefault(); void publish(); }}>
      <div className="publish-guide-target">
        <strong>{draft ? "更新「" + draft.title + "」" : "新建网页攻略"}</strong>
        <span>后期盘 · {team.name} · {usedPopulation(team.pieces)} 人口</span>
        {draft && draft.boards.length > 1 && <span>其余 {draft.boards.length - 1} 张棋盘沿用已存版本</span>}
      </div>
      <WebGuideBoardStats boards={boardStats} />
      {textOnPage ? <p className="publish-guide-text">标题和正文已上线。
        <a href={"/guides/" + slug + "?ownerEdit=1"} target="_blank" rel="noreferrer">编辑攻略正文 ↗</a></p>
        : <label>攻略标题<input disabled={busy} value={title} maxLength={40} required onChange={event => { setTitle(event.target.value); changed(); }} /></label>}
      <div className="publish-guide-row">
        <label>分类<select disabled={busy} value={category} onChange={event => { setCategory(event.target.value as WebGuideInput["category"]); changed(); }}>
          {webGuideCategories.map(option => <option key={option}>{option}</option>)}</select></label>
        <label>打法<select disabled={busy} value={playstyle} onChange={event => { setPlaystyle(event.target.value); changed(); }}>
          {[...new Set([playstyle, ...webGuidePlaystyles])].map(option => <option key={option}>{option}</option>)}</select></label>
      </div>
      {!textOnPage && <label>什么时候玩这套<textarea disabled={busy} rows={2} maxLength={300} required value={summary} placeholder="进场条件和核心思路"
        onChange={event => { setSummary(event.target.value); changed(); }} /></label>}
      <fieldset className="publish-guide-roles" disabled={busy}>
        <legend>角色 <small>按装备自动标好，点棋子可改</small></legend>
        {pieces.map(piece => {
          const role = roles[piece.unitId];
          return <button type="button" key={piece.unitId} data-role={role} aria-label={`${unitName(piece.unitId)}：${role ? roleNames[role] : "不标"}，点按切换`}
            onClick={() => {
              const next = cycle[(cycle.indexOf(role) + 1) % cycle.length];
              setRoles(current => {
                const copy = { ...current };
                if (next) copy[piece.unitId] = next; else delete copy[piece.unitId];
                return copy;
              });
              changed();
            }}>
            <span>{unitName(piece.unitId)}</span><b>{role ? roleNames[role] : piece.items.length ? `${piece.items.length} 件` : ""}</b>
          </button>;
        })}
      </fieldset>
      <label>搜索外号 <small>可空，用顿号隔开</small><input disabled={busy} value={aliases} placeholder="例：六法、法师卡牌"
        onChange={event => { setAliases(event.target.value); changed(); }} /></label>
      <label className="check"><input type="checkbox" disabled={busy} checked={stats} onChange={event => { setStats(event.target.checked); changed(); }} />
        接入每日战绩（按这套棋子每天统计均名和场数）</label>
      {!updating && <details className="publish-guide-more" open={slugExpanded} onToggle={event => setSlugExpanded(event.currentTarget.open)}>
        <summary>网址 /guides/{slug}</summary>
        <input value={slug} maxLength={60} spellCheck={false} aria-label="网址短名" disabled={busy || revision !== null}
          onChange={event => { setSlug(event.target.value.toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "")); setSlugError(""); changed(); }} />
        {slugError && <p className="error" role="alert">{slugError}</p>}
      </details>}
      {issues && issues.length > 0 && <section className="publish-guide-issues" aria-label="发布前检查">
        <strong role="status">已存攻略草稿，尚未发布</strong>
        {errors.length > 0 && <ul className="bad">{errors.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>}
        {warnings.length > 0 && <>
          <ul className="warn">{warnings.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>
          {!errors.length && <label className="check"><input type="checkbox" disabled={busy} checked={confirmed}
            onChange={event => setConfirmed(event.target.checked)} />已核对上面的提示，照常发布</label>}
        </>}
      </section>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="publish-guide-actions">
        <button type="submit" className="primary" disabled={busy || conflicted || !slug || !title.trim() || !summary.trim() ||
          errors.length > 0 && issues !== null || (warnings.length > 0 && !errors.length && !confirmed)}>
          {busy ? "正在发布…" : updating ? "更新攻略" : "发布"}</button>
        <span className="helper">{errors.length ? "请先修正检查项" : warnings.length ? confirmed ? "将发布已核对的草稿" : "核对并勾选提示后可发布"
          : !title.trim() ? "请填写攻略标题" : !summary.trim() ? "请填写进场条件和核心思路" : !slug ? "请填写网址短名"
          : "保存到云端并检查站位和装备，检查通过后上线"}</span>
      </div>
    </form>}
  </MatrixDialog>;
}
