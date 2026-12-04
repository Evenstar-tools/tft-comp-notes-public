"use client";
import { useEffect, useState } from "react";
import { unitMap } from "@/data";
import { editorLink, ownerEditorPath } from "@/domain/links";
import { usedPopulation } from "@/domain/team";
import type { Team } from "@/domain/types";
import { webGuideCategories, webGuidePlaystyles, type WebGuideDraft, type WebGuideInput, type WebGuideIssue } from "@/domain/web-guide";
import { jsonPost, request } from "./api";
import { useCan } from "./OwnerSession";
import "./web-guide-panel.css";

type Summary = { slug: string; title: string; revision: number; updatedBy: string; updatedAt: number; status: "draft" | "live" | "changed" | "offline" };
type Board = { team: Team; carry: string[]; tank: string[]; second?: string[] };
const roleNames = { carry: "主C", tank: "主坦", second: "副C（可不选）" } as const;
type Form = Omit<WebGuideInput, "boards" | "tips"> & { tips: string; boards: Board[] };

const statusLabels: Record<Summary["status"], string> = { draft: "草稿", live: "已上线", changed: "有未发布的修改", offline: "已下线" };
const emptyForm = (): Form => ({
  slug: "", title: "", category: webGuideCategories[0], playstyle: "84", summary: "", tips: "", credit: "", boards: [], primaryTeamId: "",
});
const fromDraft = (draft: WebGuideDraft): Form => ({ ...draft, credit: draft.credit ?? "", tips: draft.tips.join("\n") });
const toInput = (form: Form): WebGuideInput => ({
  ...form, credit: form.credit?.trim() || undefined,
  tips: form.tips.split("\n").map(tip => tip.trim()).filter(Boolean),
  boards: form.boards.map(({ team, carry, tank, second }) => ({ teamId: team.id, carry, tank, ...(second?.length && { second }) })),
});
const unitName = (id: string) => unitMap.get(id)?.name ?? id;

export function WebGuidePanel() {
  const canPublish = useCan("publish");
  const [guides, setGuides] = useState<Summary[] | null>(null);
  const [library, setLibrary] = useState<Team[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [issues, setIssues] = useState<WebGuideIssue[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [published, setPublished] = useState("");

  async function refresh() {
    const [list, teams] = await Promise.all([
      request<{ guides: Summary[] }>("/api/web-guides"),
      request<{ teams: Team[] }>("/api/teams"),
    ]);
    setGuides(list.guides);
    setLibrary(teams.teams.filter(team => team.pieces.length));
  }
  useEffect(() => {
    let active = true;
    Promise.all([request<{ guides: Summary[] }>("/api/web-guides"), request<{ teams: Team[] }>("/api/teams")])
      .then(([list, teams]) => {
        if (!active) return;
        setGuides(list.guides);
        setLibrary(teams.teams.filter(team => team.pieces.length));
      })
      .catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, []);

  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setStatus(""); setPublished("");
    try { await work(); } catch (reason) { setError(reason instanceof Error ? reason.message : "操作失败"); } finally { setBusy(false); }
  }
  const open = (slug: string) => run(async () => {
    const result = await request<{ draft: WebGuideDraft; revision: number; issues: WebGuideIssue[] }>("/api/web-guides?slug=" + encodeURIComponent(slug));
    setForm(fromDraft(result.draft)); setRevision(result.revision); setIssues(result.issues); setConfirmed(false);
  });
  const update = (change: Partial<Form>) => { setForm(value => value && { ...value, ...change }); setIssues(null); };
  const updateBoard = (id: string, change: Partial<Board>) => form && update({
    boards: form.boards.map(board => board.team.id === id ? { ...board, ...change } : board),
  });

  if (!form) return <section className="web-guide-panel" aria-label="新建攻略">
    <div className="web-guide-intro">
      <p>在网站上直接写攻略：先在<a href={ownerEditorPath}>阵容编辑器</a>摆好棋盘并「存云端副本」，再回到这里填写正文、加入棋盘并发布。</p>
      <button type="button" className="primary" onClick={() => { setForm(emptyForm()); setRevision(null); setIssues(null); setConfirmed(false); }}>新建一篇攻略</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!guides && !error && <p className="helper" role="status">正在读取…</p>}
    {guides && !guides.length && <p className="empty-inline">还没有网页攻略。</p>}
    {!!guides?.length && <ul className="web-guide-list">{guides.map(guide => <li key={guide.slug}>
      <div><strong>{guide.title}</strong><small>/guides/{guide.slug} · {guide.updatedBy} · {new Date(guide.updatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</small></div>
      <span className={"web-guide-status " + guide.status}>{statusLabels[guide.status]}</span>
      <button type="button" disabled={busy} onClick={() => open(guide.slug)} aria-label={"打开 " + guide.title}>打开</button>
    </li>)}</ul>}
  </section>;

  const chosen = new Set(form.boards.map(board => board.team.id));
  const errors = issues?.filter(issue => issue.severity === "error") ?? [];
  const warnings = issues?.filter(issue => issue.severity === "warning") ?? [];
  const isNew = revision === null;
  const save = () => run(async () => {
    const result = await request<{ revision: number; issues: WebGuideIssue[] }>("/api/web-guides",
      jsonPost({ action: "save", revision, guide: toInput(form) }));
    setRevision(result.revision); setIssues(result.issues); setConfirmed(false);
    setStatus(result.issues.length ? "已保存。发布前还要处理下面的提示。" : "已保存，检查通过，可以发布。");
    await refresh();
  });

  return <section className="web-guide-panel" aria-label="编辑网页攻略">
    <div className="web-guide-toolbar">
      <button type="button" className="ghost" disabled={busy} onClick={() => { setForm(null); setError(""); setStatus(""); }}>← 返回列表</button>
      <h2>{isNew ? "新建攻略" : form.title}</h2>
    </div>
    <div className="web-guide-form">
      <label>攻略标题<input value={form.title} maxLength={40} placeholder="例：六法四主宰卡尔萨斯" onChange={event => update({ title: event.target.value })} /></label>
      <label>网址短名
        <input value={form.slug} disabled={!isNew} maxLength={60} placeholder="例：arcanist-karthus" spellCheck={false}
          onChange={event => update({ slug: event.target.value.toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "") })} />
        <small>{isNew ? "只用小写英文、数字和短横线，发布后不能再改" : "发布后不能再改"}{form.slug && ` · /guides/${form.slug}`}</small>
      </label>
      <label>分类<select value={form.category} onChange={event => update({ category: event.target.value as Form["category"] })}>
        {webGuideCategories.map(category => <option key={category}>{category}</option>)}</select></label>
      <label>打法<input value={form.playstyle} list="web-guide-playstyles" maxLength={20} onChange={event => update({ playstyle: event.target.value })} />
        <datalist id="web-guide-playstyles">{webGuidePlaystyles.map(style => <option key={style} value={style} />)}</datalist></label>
      <label className="wide">什么时候玩这套（首段摘要）<textarea rows={3} maxLength={300} value={form.summary}
        placeholder="写进场条件和核心思路，例：前两件出法爆就进，四阶段拉八找卡尔萨斯…" onChange={event => update({ summary: event.target.value })} /></label>
      <label className="wide">通用运营（一行一条，可留空）<textarea rows={4} value={form.tips}
        placeholder={"例：3-2 上六补法师保血\n4-1 拉八找卡尔萨斯和辛德拉"} onChange={event => update({ tips: event.target.value })} /></label>
      <label className="wide">署名（可留空）<input value={form.credit ?? ""} maxLength={60} placeholder="B站：作者名 或 阵容原创：作者名" onChange={event => update({ credit: event.target.value })} /></label>
    </div>

    <h3>棋盘</h3>
    <p className="helper">每张棋盘勾出主C和主坦，并在编辑器里给他们配满三件装备；本盘要点写在编辑器的「阵容备注」里。</p>
    {form.boards.map(board => <div className="web-guide-board" key={board.team.id}>
      <div className="web-guide-board-head">
        <label className="check"><input type="radio" name="primary-board" checked={form.primaryTeamId === board.team.id}
          onChange={() => update({ primaryTeamId: board.team.id })} />默认打开</label>
        <strong>{board.team.name}</strong>
        <span className="helper">{usedPopulation(board.team.pieces)} 人口</span>
        <a href={editorLink(board.team.id)}>去编辑器改</a>
        <button type="button" className="ghost" onClick={() => update({
          boards: form.boards.filter(entry => entry.team.id !== board.team.id),
          primaryTeamId: form.primaryTeamId === board.team.id ? "" : form.primaryTeamId,
        })}>移除</button>
      </div>
      {board.team.notes?.trim() ? <p className="web-guide-notes">{board.team.notes}</p> : <p className="helper">这张棋盘还没写阵容备注。</p>}
      <div className="web-guide-roles">
        {(["carry", "tank", "second"] as const).map(role => {
          const picked = board[role] ?? [];
          return <fieldset key={role}><legend>{roleNames[role]}</legend>
          {board.team.pieces.map(piece => <label key={piece.instanceId} className="check">
            <input type="checkbox" checked={picked.includes(piece.unitId)} disabled={!picked.includes(piece.unitId) && picked.length >= 3}
              onChange={event => updateBoard(board.team.id, { [role]: event.target.checked
                ? [...picked, piece.unitId] : picked.filter(id => id !== piece.unitId) })} />
            {unitName(piece.unitId)}<small>{piece.items.length} 件</small>
          </label>)}
        </fieldset>;
        })}
      </div>
    </div>)}
    {form.boards.length < 6 && <label className="web-guide-add">从我的阵容库加入棋盘
      <select value="" onChange={event => {
        const team = library.find(entry => entry.id === event.target.value);
        if (team) update({ boards: [...form.boards, { team, carry: [], tank: [] }], primaryTeamId: form.primaryTeamId || team.id });
      }}>
        <option value="">{library.length ? "选择棋盘" : "阵容库是空的，请先在编辑器里存云端副本"}</option>
        {library.filter(team => !chosen.has(team.id)).map(team => <option key={team.id} value={team.id}>{team.name} · {usedPopulation(team.pieces)} 人口</option>)}
      </select></label>}

    {issues && <section className="web-guide-issues" aria-label="发布前检查">
      <h3>发布前检查</h3>
      {!issues.length && <p className="ok">全部通过。</p>}
      {errors.length > 0 && <ul className="bad">{errors.map((issue, index) => <li key={index}>{issue.board && <b>{issue.board}：</b>}{issue.message}</li>)}</ul>}
      {warnings.length > 0 && <>
        <ul className="warn">{warnings.map((issue, index) => <li key={index}>{issue.board && <b>{issue.board}：</b>}{issue.message}</li>)}</ul>
        <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />已逐条核对上面的提示，按现状发布</label>
      </>}
      <p className="helper">战绩：新攻略上线后先显示「待复核」，需要在仓库登记查数后才会接入每日战绩。</p>
    </section>}

    {error && <p className="error" role="alert">{error}</p>}
    {status && <p className="notice" role="status">{status}</p>}
    {published && <p className="notice" role="status">已上线：<a href={"/guides/" + published}>打开攻略</a></p>}
    <div className="web-guide-actions">
      <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? "处理中…" : "保存并检查"}</button>
      {canPublish && revision !== null && <button type="button" className="primary"
        disabled={busy || !issues || errors.length > 0 || (warnings.length > 0 && !confirmed)}
        onClick={() => run(async () => {
          await request("/api/web-guides", jsonPost({ action: "publish", slug: form.slug, revision, confirmWarnings: confirmed }));
          setPublished(form.slug);
          await refresh();
        })}>发布上线</button>}
      {canPublish && guides?.some(guide => guide.slug === form.slug && (guide.status === "live" || guide.status === "changed")) &&
        <button type="button" disabled={busy} onClick={() => window.confirm("下线后访客将看不到这篇攻略，草稿保留。确定下线？") && run(async () => {
          await request("/api/web-guides", jsonPost({ action: "unpublish", slug: form.slug }));
          setStatus("已下线，草稿仍保留。");
          await refresh();
        })}>下线</button>}
      {revision !== null && !guides?.some(guide => guide.slug === form.slug && (guide.status === "live" || guide.status === "changed")) &&
        <button type="button" className="ghost" disabled={busy} onClick={() => window.confirm("删除这篇草稿？") && run(async () => {
          await request("/api/web-guides", jsonPost({ action: "delete", slug: form.slug }));
          setForm(null);
          await refresh();
        })}>删除草稿</button>}
    </div>
    {!canPublish && <p className="helper">保存后请「发布」身份的成员检查并发布。</p>}
  </section>;
}
