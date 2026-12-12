"use client";
import { useEffect, useLayoutEffect, useState } from "react";
import { itemMap, season, unitMap } from "@/data";
import { editorLink } from "@/domain/links";
import { findLibraryStage, matchesLibraryText } from "@/domain/team-library-search";
import { usedPopulation } from "@/domain/team";
import type { Team } from "@/domain/types";
import type { WebEditEntry } from "@/domain/publication-review";
import type { WebGuideSummary } from "@/server/web-guides";
import { detectWebGuideRoles, webGuideCategories, webGuidePlaystyles, type WebGuideDraft, type WebGuideInput, type WebGuideIssue } from "@/domain/web-guide";
import { contentHistoryTime, serializeContentFields } from "@/domain/content-history";
import { jsonPost, request, RequestError } from "./api";
import { ContentHistoryPanel } from "./ContentHistory";
import { useCan } from "./OwnerSession";
import { WebGuideBoardStats } from "./WebGuideBoardStats";
import "./web-guide-panel.css";

type Board = WebGuideDraft["boards"][number];
type Role = "carry" | "tank" | "second";
const roles = ["carry", "tank", "second"] as const;
const roleNames: Record<Role, string> = { carry: "主C", tank: "主坦", second: "副C" };
type Form = Omit<WebGuideInput, "boards" | "tips" | "aliases"> & { tips: string; aliases: string; boards: Board[] };

const statusLabels: Record<WebGuideSummary["status"], string> = { draft: "草稿", live: "已上线", changed: "有未发布的修改", offline: "已下线" };
const emptyForm = (): Form => ({
  slug: "", title: "", category: webGuideCategories[0], playstyle: "84", summary: "", tips: "", aliases: "", credit: "", boards: [], primaryTeamId: "",
});
const fromDraft = (draft: WebGuideDraft): Form => ({
  ...draft, credit: draft.credit ?? "", tips: draft.tips.join("\n"), aliases: (draft.aliases ?? []).join("、"),
});
const toInput = (form: Form): WebGuideInput => {
  const aliases = [...new Set(form.aliases.split(/[,，、;；\n]/).map(alias => alias.trim()).filter(Boolean))];
  return {
    ...form, title: form.title.trim(), summary: form.summary.trim(), playstyle: form.playstyle.trim(),
    credit: form.credit?.trim() || undefined, refreshTeamIds: form.refreshTeamIds?.length ? form.refreshTeamIds : undefined,
    tips: form.tips.split("\n").map(tip => tip.trim()).filter(Boolean),
    aliases: aliases.length ? aliases : undefined,
    boards: form.boards.map(({ team, carry, tank, second, stats }) => ({
      teamId: team.id, carry, tank, ...(second?.length && { second }), ...(stats === false && { stats }),
    })),
  };
};
const roleOf = (board: Board, unitId: string) => roles.find(role => board[role]?.includes(unitId));
const unitName = (id: string) => unitMap.get(id)?.name ?? id;

const historyLabels: Record<string, string> = {
  slug: "网址短名", title: "攻略标题", category: "分类", playstyle: "打法", summary: "进场说明",
  tips: "通用运营", aliases: "搜索外号", credit: "署名", boards: "棋盘", primaryTeamId: "默认棋盘",
};
function historyValue(name: string, value: unknown, draft: WebGuideDraft) {
  if (name === "primaryTeamId") return draft.boards.find(board => board.team.id === value)?.team.name ?? "空白";
  if (name === "boards" && Array.isArray(value)) return (value as Board[]).map(board => {
    const { team, stats } = board;
    const roleLines = roles.flatMap(role => {
      const units = board[role];
      return units?.length ? [roleNames[role] + "：" + units.map(unitName).join("、")] : [];
    });
    const pieces = team.pieces.map(piece => [
      unitName(piece.unitId) + " " + piece.stars + " 星 · 第 " + (piece.position + 1) + " 格",
      ...piece.items.map(id => itemMap.get(id)?.name ?? id),
    ].join(" · "));
    return [team.name + " · " + usedPopulation(team.pieces) + " 人口", team.notes, ...roleLines,
      stats === false ? "每日战绩已关闭" : "每日战绩已开启", pieces.join("；")].filter(Boolean).join("\n");
  }).join("\n") || "空白";
  if (Array.isArray(value)) return value.join("\n") || "空白";
  return String(value ?? "") || "空白";
}

type SavedGuide = { draft: WebGuideDraft; revision: number; issues: WebGuideIssue[] };

type Submitted = { slug: string; action: "save" | "publish" | "unpublish" | "delete" | "restore" };
const loadDraft = (slug: string) => request<SavedGuide>("/api/web-guides?slug=" + encodeURIComponent(slug));
const loadList = (signal?: AbortSignal) => request<{ guides: WebGuideSummary[] }>("/api/web-guides", { signal });

export function WebGuidePanel({ query, onQuery, drafts, hasSuggestions, onView }: {
  query: string;
  onQuery: (query: string) => void;
  drafts?: WebEditEntry[];
  hasSuggestions: boolean;
  onView: (view: "list" | "editing" | "dirty") => void;
}) {
  const [statusFilter, setStatusFilter] = useState("");
  const [boardSearch, setBoardSearch] = useState("");
  const canPublish = useCan("publish");
  const canRestore = useCan("draft:write");
  const [savedDraft, setSavedDraft] = useState<WebGuideDraft | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [guides, setGuides] = useState<WebGuideSummary[] | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  const [listError, setListError] = useState("");
  const [library, setLibrary] = useState<Team[] | null>(null);
  const [libraryError, setLibraryError] = useState("");
  const [libraryAttempt, setLibraryAttempt] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [savedIssues, setIssues] = useState<WebGuideIssue[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [working, setBusy] = useState(false);
  const [pendingRead, setPendingRead] = useState<Submitted | null>(null);
  const busy = working || !!pendingRead;
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const dirty = !!form && !pendingRead &&
    serializeContentFields(toInput(form)) !== serializeContentFields(toInput(savedDraft ? fromDraft(savedDraft) : emptyForm()));
  const issues = dirty || pendingRead ? null : savedIssues;
  const editing = !!form;
  const view = !form ? "list" : dirty ? "dirty" : "editing";
  useLayoutEffect(() => onView(view), [view, onView]);
  useEffect(() => {
    if (!dirty) return;
    function leaving(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", leaving);
    return () => window.removeEventListener("beforeunload", leaving);
  }, [dirty]);

  useEffect(() => {
    if (editing) return;
    const controller = new AbortController();
    setListError("");
    loadList(controller.signal)
      .then(list => { if (!controller.signal.aborted) setGuides(list.guides); })
      .catch(reason => { if (!controller.signal.aborted) setListError(reason.message); });
    return () => controller.abort();
  }, [editing, listAttempt]);

  useEffect(() => {
    if (!canPublish || !editing) return;
    const controller = new AbortController();
    setLibraryError(""); setLibrary(null);
    request<{ teams: Team[] }>("/api/teams", { signal: controller.signal })
      .then(({ teams }) => { if (!controller.signal.aborted) setLibrary(teams.filter(team => team.pieces.length)); })
      .catch(reason => { if (!controller.signal.aborted) setLibraryError(reason.message); });
    return () => controller.abort();
  }, [editing, canPublish, libraryAttempt]);

  async function run(work: () => Promise<void>) {
    if (working) return;
    setBusy(true); setError(""); setStatus("");
    try { await work(); } catch (reason) { setError(reason instanceof Error ? reason.message : "操作失败"); } finally { setBusy(false); }
  }
  function applyDraft(result: SavedGuide) {
    setSavedDraft(result.draft); setForm(fromDraft(result.draft));
    setRevision(result.revision); setIssues(result.issues); setConfirmed(false);
  }
  // Retry reads only. A successful write may already have advanced the revision.
  async function verify(submitted: Submitted) {
    setPendingRead(submitted);
    const { slug, action } = submitted;
    const [list, saved] = await Promise.all([loadList(), action === "delete" ? null : loadDraft(slug)]);
    setGuides(list.guides);
    setListError("");
    setPendingRead(null);
    if (!saved) {
      setForm(null); setBoardSearch(""); setStatus("已删除草稿。");
      return;
    }
    applyDraft(saved);
    setHistoryRefresh(value => value + 1);
    if (action === "save") setStatus(saved.issues.length ? "已保存，请核对发布前检查。" : "已保存，检查通过。");
    if (action === "restore") setStatus("已恢复为草稿，等待发布。");
    if (action === "unpublish") setStatus("已下线，草稿仍保留。");
  }
  const retry = pendingRead && <div className="notice" role="status">
    已提交，等待核对。{!working && <button type="button" onClick={() => run(() => verify(pendingRead))}>重新读取</button>}
  </div>;
  const open = (slug: string) => run(async () => {
    const result = await loadDraft(slug);
    if (result.revision !== guides?.find(guide => guide.slug === slug)?.revision) setGuides((await loadList()).guides);
    applyDraft(result);
  });
  function startGuide() {
    setError(""); setStatus(""); setBoardSearch("");
    setSavedDraft(null); setForm(emptyForm()); setRevision(null); setIssues(null); setConfirmed(false);
  }
  const update = (change: Partial<Form>) => {
    setForm(value => value && { ...value, ...change });
    setConfirmed(false); setError(""); setStatus("");
  };
  const updateBoard = (id: string, change: Partial<Board>) => form && update({
    boards: form.boards.map(board => board.team.id === id ? { ...board, ...change } : board),
  });

  const matched = guides?.filter(guide => matchesLibraryText(query, [guide.title, guide.slug, guide.updatedBy,
    ...guide.boards.flatMap(board => [board.name, board.population + "人口", board.population + "级"])])) ?? [];
  const statuses = Object.entries(statusLabels).map(([key, label]) => ({
    key, label, count: matched.filter(guide => guide.status === key).length,
  })).filter(entry => entry.count);
  const activeStatus = statuses.length > 1 && statuses.some(entry => entry.key === statusFilter) ? statusFilter : "";
  const filtered = activeStatus ? matched.filter(guide => guide.status === activeStatus) : matched;
  if (!form) return <section className="web-guide-panel" aria-label="网页攻略">
    <div className="web-guide-toolbar">
      <input type="search" className="publication-search" aria-label="查找草稿、攻略和变种"
        placeholder="按攻略、棋盘、短名、修改字段或维护者查找" value={query} onChange={event => onQuery(event.target.value)} />
      {canPublish && <button type="button" className="primary" disabled={busy}
        onClick={startGuide}>从阵容库新建攻略</button>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p className="notice" role="status">{status}</p>}
    {listError && <p className="error" role="alert">攻略列表读取失败。{listError}
      <button type="button" disabled={busy} onClick={() => setListAttempt(n => n + 1)}>重试列表</button></p>}
    {!guides && !listError && <p className="helper" role="status">正在读取…</p>}
    {!!drafts?.length && <section className="web-draft-list" aria-label="网页草稿">
      <h2>网页草稿 <span>{drafts.length}</span></h2>
      {drafts.map((entry, index) => <div className="web-draft-row" key={entry.href ?? index}>
        <div><strong>{entry.title}{entry.board && " / " + entry.board}</strong><small>{entry.fields.join("、")}</small></div>
        {entry.href ? <a className="button" href={entry.href} aria-label={(canRestore ? "继续编辑 " : "预览草稿 ") + entry.title + (entry.board ? " " + entry.board : "")}>
          {canRestore ? "继续编辑" : "预览草稿"}</a>
          : <small>{entry.unavailable}</small>}
      </div>)}
    </section>}
    {!!drafts?.length && !!filtered.length && <h2>已建攻略</h2>}
    {guides && !guides.length && !drafts?.length && !query.trim() && <p className="empty-inline">还没有网页攻略。</p>}
    {statuses.length > 1 && <div className="guide-status-filter" role="group" aria-label="网页攻略状态">
      <button type="button" aria-pressed={!activeStatus} onClick={() => setStatusFilter("")}>全部 {matched.length}</button>
      {statuses.map(({ key, label, count }) => <button key={key} type="button"
        aria-pressed={key === activeStatus} onClick={() => setStatusFilter(key)}>{label} {count}</button>)}
    </div>}
    {guides && drafts && !!query.trim() && !filtered.length && !drafts.length && !hasSuggestions && <p>没有匹配的内容</p>}
    {!!filtered.length && <ul className="web-guide-list">{filtered.map(guide => <li key={guide.slug}>
      <div><strong>{guide.title}</strong>
        <WebGuideBoardStats boards={guide.boards} />
        <small>/guides/{guide.slug} · {guide.updatedBy} · {new Date(guide.updatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</small>
      </div>
      <span className={"web-guide-status " + guide.status}>{statusLabels[guide.status]}
        {guide.status === "changed" && <small> · {guide.liveRevision ? "线上 v" + guide.liveRevision : "旧快照"} / 草稿 v{guide.revision}</small>}
      </span>
      <button type="button" disabled={busy} onClick={() => open(guide.slug)} aria-label={"打开 " + guide.title}>打开</button>
    </li>)}</ul>}
  </section>;

  const chosen = new Set(form.boards.map(board => board.team.id));
  const available = (library ?? []).filter(entry => !chosen.has(entry.id) && findLibraryStage(entry, boardSearch, unitMap, true));
  const errors = issues?.filter(issue => issue.severity === "error") ?? [];
  const warnings = issues?.filter(issue => issue.severity === "warning") ?? [];
  const isNew = revision === null;
  const save = () => run(async () => {
    await request("/api/web-guides", jsonPost({ action: "save", revision, guide: toInput(form) }));
    await verify({ action: "save", slug: form.slug });
  });

  const refreshBoard = (board: Board) => run(async () => {
    const { teams } = await request<{ teams: Team[] }>("/api/teams");
    const team = teams.find(entry => entry.id === board.team.id);
    if (!team?.pieces.length) throw new Error("阵容库里没有这张棋盘，或棋盘是空的");
    const units = new Set(team.pieces.map(piece => piece.unitId));
    if (serializeContentFields(team) === serializeContentFields(board.team)) {
      setStatus("当前棋盘与阵容库一致。");
      return;
    }
    update({
      boards: form.boards.map(entry => entry.team.id === team.id ? {
        ...entry, team, carry: entry.carry.filter(id => units.has(id)), tank: entry.tank.filter(id => units.has(id)),
        second: entry.second?.filter(id => units.has(id)),
      } : entry),
      refreshTeamIds: [...new Set([...(form.refreshTeamIds ?? []), team.id])],
    });
  });

  const summary = isNew ? undefined : guides?.find(guide => guide.slug === form.slug);
  const pageStatus = summary?.status;
  const changePublication = (action: "delete" | "unpublish") => run(async () => {
    if (!summary || revision !== summary.revision) throw new Error("草稿已更新，请返回列表重新打开。");
    const { slug, updatedAt, publicationId } = summary;
    try {
      await request("/api/web-guides", jsonPost({ action, slug, revision, updatedAt, publicationId }));
    } catch (reason) {
      if (!(reason instanceof RequestError && reason.status === 409)) throw reason;
      const list = await request<{ guides: WebGuideSummary[] }>("/api/web-guides");
      const latest = list.guides.find(guide => guide.slug === slug);
      if (!latest) throw new Error("这篇草稿已移除，当前操作已停止。");
      const remote = (await loadDraft(slug)).draft;
      const changed = Object.keys(historyLabels).filter(key => {
        const field = key as keyof WebGuideDraft;
        return serializeContentFields(savedDraft?.[field]) !== serializeContentFields(remote[field]);
      }).map(key => historyLabels[key]);
      throw new Error(`操作已停止。本页 v${revision}（${contentHistoryTime(updatedAt)}），${latest.updatedBy} 最新 v${latest.revision}（${contentHistoryTime(latest.updatedAt)}）。${changed.length ? "变更项：" + changed.join("、") : "发布状态或版本已变化"}。请返回列表重新打开核对。`);
    }
    await verify({ action, slug });
  });
  const textOnPage = pageStatus === "live" || pageStatus === "changed";
  const stale = !isNew && summary?.revision !== revision;
  const publishable = !stale && !dirty && !!issues && !isNew && pageStatus !== "live";
  const needsConfirmation = warnings.length > 0 && !confirmed;
  const restore = (id: string) => run(async () => {
    await request("/api/web-guides", jsonPost({ action: "restore", slug: form.slug, id, revision }));
    await verify({ action: "restore", slug: form.slug });
  });
  function leaveEditor() {
    if (dirty && !window.confirm("放弃未保存的修改并返回列表？")) return;
    setError(""); setStatus(""); setForm(null); setBoardSearch("");
  }
  function focusBoard(id: string) {
    const target = document.getElementById("web-guide-board-" + id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }
  const header = <>
    <div className="web-guide-toolbar">
      <button type="button" className="ghost" disabled={busy} onClick={leaveEditor}>← 返回列表</button>
      <h2>{isNew ? "新建攻略" : form.title || savedDraft?.title}</h2>
      {summary && !pendingRead && !stale && <span className={"web-guide-status " + summary.status}>
        {statusLabels[summary.status]} · v{revision}
      </span>}
      {dirty && <strong className="web-guide-dirty">未保存</strong>}
      {textOnPage && !pendingRead && !stale && <a href={"/guides/" + form.slug + (canRestore ? "?ownerEdit=1" : "")}
        target="_blank" rel="noreferrer">{canRestore ? "编辑攻略正文 ↗" : "打开攻略"}</a>}
    </div>
    {!isNew && savedDraft && <ContentHistoryPanel key={form.slug} url={"/api/web-guides?history=" + encodeURIComponent(form.slug)}
      version={revision + ":" + historyRefresh} fields={savedDraft} label={name => historyLabels[name] ?? name}
      format={historyValue} onRestore={canRestore ? restore : undefined} busy={busy}
      blocked={stale ? "请返回列表重新打开" : dirty ? "请先保存或放弃未保存的修改" : undefined} />}
  </>;
  const feedback = <>
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p className="notice" role="status">{status}</p>}
    {retry}
    {stale && !pendingRead && <p className="error" role="alert">草稿版本已变化，请返回列表重新打开核对。</p>}
  </>;
  const checks = issues && <section className="web-guide-issues" aria-label="发布前检查">
    <h3>发布前检查</h3>
    {!issues.length && <p className="ok">全部通过。</p>}
    {errors.length > 0 && <ul className="bad">{errors.map((issue, index) => <li key={index}>{issue.board && <b>{issue.board}：</b>}{issue.message}</li>)}</ul>}
    {warnings.length > 0 && <>
      <ul className="warn">{warnings.map((issue, index) => <li key={index}>{issue.board && <b>{issue.board}：</b>}{issue.message}</li>)}</ul>
      {canPublish && publishable && !errors.length && <label className="check">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />已逐条核对上面的提示，按现状发布
      </label>}
    </>}
    {form.boards.some(board => board.stats !== false) && <p className="helper">开启每日战绩的棋盘上线后随下一次每日更新统计均名和场数。</p>}
  </section>;
  if (!canPublish) return <section className="web-guide-panel" aria-label="网页攻略">
    {header}
    {feedback}
    <section className="web-guide-reading" aria-label="攻略草稿">
      <p className="helper">{form.category} · {form.playstyle}{form.credit && " · " + form.credit}</p>
      <p>{form.summary}</p>
      {form.aliases && <p>搜索外号　{form.aliases}</p>}
      {form.tips && <><h3>通用运营</h3><p>{form.tips}</p></>}
      {form.boards.map(board => <div className="web-guide-board" key={board.team.id}>
        <h3>{board.team.name} · {usedPopulation(board.team.pieces)} 人口{board.team.id === form.primaryTeamId && " · 默认棋盘"}</h3>
        {board.team.notes && <p>{board.team.notes}</p>}
        <ul className="web-guide-pieces">{board.team.pieces.map(piece => {
          const role = roleOf(board, piece.unitId);
          return <li key={piece.instanceId} data-role={role}>
            <span>{unitName(piece.unitId)} · {piece.stars} 星{role && " · " + roleNames[role]}
              <small>第 {piece.position + 1} 格{piece.items.length > 0 && " · " + piece.items.map(id => itemMap.get(id)?.name ?? id).join("、")}</small>
            </span>
          </li>;
        })}</ul>
      </div>)}
    </section>
    {checks}
  </section>;

  return <section className="web-guide-panel" aria-label="编辑网页攻略">
    {header}
    <fieldset className="web-guide-fields" disabled={busy || stale}>
    <div className="web-guide-form">
      {!textOnPage && <label className="wide">攻略标题<input value={form.title} maxLength={40} placeholder="例：六法四主宰卡尔萨斯" onChange={event => update({ title: event.target.value })} /></label>}
      <label>分类<select value={form.category} onChange={event => update({ category: event.target.value as Form["category"] })}>
        {webGuideCategories.map(category => <option key={category}>{category}</option>)}</select></label>
      <label>打法<input value={form.playstyle} list="web-guide-playstyles" maxLength={20} onChange={event => update({ playstyle: event.target.value })} />
        <datalist id="web-guide-playstyles">{webGuidePlaystyles.map(style => <option key={style} value={style} />)}</datalist></label>
      {!textOnPage && <label className="wide">什么时候玩这套<textarea rows={2} maxLength={300} value={form.summary}
        placeholder="进场条件和核心思路，例：前两件出法爆就进，四阶段拉八找卡尔萨斯" onChange={event => update({ summary: event.target.value })} /></label>}
      <label className="wide">搜索外号<input value={form.aliases} placeholder="玩家常叫的名字，用顿号隔开，例：法师卡牌、六法" onChange={event => update({ aliases: event.target.value })} /></label>
      <label>网址短名
        <input value={form.slug} disabled={!isNew} maxLength={60} placeholder="例：arcanist-karthus" spellCheck={false}
          onChange={event => update({ slug: event.target.value.toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "") })} />
        <small>{isNew ? "小写英文、数字、短横线，保存后不能改" : `/guides/${form.slug}`}</small>
      </label>
      <label>署名（可空）<input value={form.credit ?? ""} maxLength={60} placeholder="B站：作者名" onChange={event => update({ credit: event.target.value })} /></label>
      <details className="wide web-guide-more" open={!!form.tips.trim() || undefined}>
        <summary>通用运营（可空）</summary>
        <textarea rows={3} value={form.tips} aria-label="通用运营，一行一条"
          placeholder={"一行一条，例：3-2 上六补法师保血\n4-1 拉八找卡尔萨斯和辛德拉"} onChange={event => update({ tips: event.target.value })} />
      </details>
    </div>

    <h3>棋盘 <small className="helper">角色按装备自动标好，不对再改</small></h3>
    {form.boards.length > 1 && <div className="guide-board-jump" role="group" aria-label="跳到棋盘">
      {form.boards.map(({ team }) => {
        const count = issues?.filter(issue => issue.board === team.name.trim()).length;
        return <button key={team.id} type="button" onClick={() => focusBoard(team.id)}>
          {team.name}{count ? " · " + count + " 项待核" : ""}
        </button>;
      })}
    </div>}
    {form.boards.map(board => <div className="web-guide-board" key={board.team.id}
      id={"web-guide-board-" + board.team.id} tabIndex={-1}>
      <div className="web-guide-board-head">
        <strong>{board.team.name}</strong>
        <span className="helper">{usedPopulation(board.team.pieces)} 人口</span>
        <label className="check"><input type="radio" name="primary-board" checked={form.primaryTeamId === board.team.id}
          onChange={() => update({ primaryTeamId: board.team.id })} />默认打开</label>
        <label className="check" title="上线后按这张棋盘的固定棋子，每天自动统计均名和场数"><input type="checkbox" checked={board.stats !== false}
          onChange={event => updateBoard(board.team.id, { stats: event.target.checked ? undefined : false })} />每日战绩</label>
        <span className="web-guide-board-links">
          <a href={editorLink(board.team.id)} target="_blank" rel="noreferrer">改棋盘</a>
          <button type="button" className="ghost" disabled={busy} onClick={() => refreshBoard(board)}>用阵容库里的最新棋盘</button>
          <button type="button" className="ghost" disabled={busy} onClick={() => update({
            boards: form.boards.filter(entry => entry.team.id !== board.team.id),
            refreshTeamIds: form.refreshTeamIds?.filter(id => id !== board.team.id),
            primaryTeamId: form.primaryTeamId === board.team.id
              ? form.boards.find(entry => entry.team.id !== board.team.id)?.team.id ?? "" : form.primaryTeamId,
          })}>移除</button>
        </span>
      </div>
      {board.team.notes?.trim() && <p className="web-guide-notes">{board.team.notes}</p>}
      <ul className="web-guide-pieces">{board.team.pieces.map(piece => {
        const role = roleOf(board, piece.unitId);
        return <li key={piece.instanceId} data-role={role}>
          <span>{unitName(piece.unitId)}<small>{piece.items.length} 件</small></span>
          <select value={role ?? ""} aria-label={unitName(piece.unitId) + " 的角色"} onChange={event => {
            const next = event.target.value as Role | "";
            const change: Partial<Board> = {};
            for (const key of roles) {
              const kept = (board[key] ?? []).filter(id => id !== piece.unitId);
              change[key] = key === next ? [...kept, piece.unitId].slice(-3) : kept;
            }
            updateBoard(board.team.id, change);
          }}>
            <option value="">—</option>
            {roles.map(key => <option key={key} value={key}>{roleNames[key]}</option>)}
          </select>
        </li>;
      })}</ul>
    </div>)}
    {form.boards.length < 6 && (libraryError ? <p className="error" role="alert">
      阵容库暂时无法读取，已选棋盘仍可编辑。{libraryError}
      <button type="button" onClick={() => setLibraryAttempt(n => n + 1)}>重试阵容库</button>
    </p> : !library ? <p className="helper" role="status">正在读取阵容库…</p>
      : !library.length ? <p className="helper">阵容库为空，请先在工作区排阵并保存到云端。</p>
      : <div className="guide-add-tools">
      <label className="web-guide-add">搜索阵容库
        <input type="search" value={boardSearch} placeholder="阵容名、英雄或人口" onChange={event => setBoardSearch(event.target.value)} />
      </label>
      <label className="web-guide-add">加入棋盘
      <select value="" disabled={!available.length} onChange={event => {
        const team = available.find(entry => entry.id === event.target.value);
        setBoardSearch("");
        if (team) update({
          boards: [...form.boards, { team, ...detectWebGuideRoles(team, season) }], primaryTeamId: form.primaryTeamId || team.id,
          refreshTeamIds: [...(form.refreshTeamIds ?? []), team.id],
        });
      }}>
        <option value="">{available.length ? "从我的阵容库选择" : "没有匹配的可选棋盘"}</option>
        {available.map(team => <option key={team.id} value={team.id}>{team.name} · {usedPopulation(team.pieces)} 人口</option>)}
      </select></label>
    </div>)}
    {checks}
    </fieldset>
    <div className="web-guide-footer">
      {feedback}
      {!pendingRead && !stale && <div className="web-guide-actions">
        {dirty ? <>
          <strong>有修改未保存</strong>
          <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? "处理中…" : "保存并检查"}</button>
        </> : isNew ? <span className="helper">填写攻略信息并加入至少一张棋盘。</span> : <>
          {pageStatus === "live" && <span>当前版本已上线</span>}
          {publishable && (errors.length ? <span className="error">修正 {errors.length} 项问题后再保存</span> : <>
            {needsConfirmation && <span>请先核对 {warnings.length} 项提示</span>}
            <button type="button" className="primary" disabled={busy || needsConfirmation}
              onClick={() => run(async () => {
                await request("/api/web-guides", jsonPost({ action: "publish", slug: form.slug, revision, confirmWarnings: confirmed }));
                await verify({ action: "publish", slug: form.slug });
              })}>发布上线</button>
          </>)}
          {textOnPage ?
            <button type="button" className="ghost" disabled={busy} onClick={() => window.confirm("下线后访客将看不到这篇攻略，草稿保留。确定下线？") && changePublication("unpublish")}>下线</button> :
            <button type="button" className="ghost" disabled={busy} onClick={() => window.confirm("删除这篇草稿？") && changePublication("delete")}>删除草稿</button>}
        </>}
      </div>}
    </div>
  </section>;
}
