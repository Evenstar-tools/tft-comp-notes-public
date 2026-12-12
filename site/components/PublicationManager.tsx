"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { findSection, readableSection, reviewIssues, sectionChanges, sectionTeams } from "@/domain/document-flow";
import { sourceSectionTitle } from "@/domain/source-category-display";
import { editorLink, feishuSection } from "@/domain/links";
import { authoredParagraphs, guideLink, isEditorialSection } from "@/domain/guide-reading";
import { orderPosterStages, posterStageTitle } from "@/domain/poster";
import { matchesLibraryText } from "@/domain/team-library-search";
import { usedPopulation } from "@/domain/team";
import { isVersionUpdate, versionUpdateLink } from "@/domain/version-updates";
import { getPublishedPatchRecommendations, patchRecommendationLabels, readablePatchIntroduction, sectionsAfterPartialPublish } from "@/domain/patch-recommendations";
import currentPatch from "@/data/current-patch.json";
import type { DocumentDraft, Publication, Section } from "@/domain/document";
import type { GuideMainSuggestion } from "@/domain/guide-main-suggestions";
import type { RestorePreview, WebEditEntry } from "@/domain/publication-review";
import "./publication-manager.css";
import { DocumentView } from "./DocumentView";
import { request, jsonPost } from "./api";
import { AccountPanel } from "./AccountPanel";
import { MembersPanel } from "./MembersPanel";
import { WebGuidePanel } from "./WebGuidePanel";
import { useCan } from "./OwnerSession";
interface State {
  draft: DocumentDraft | null;
  live: Publication | null;
  before?: string;
  history: { id: string; created_at: string; created_by_name: string | null; note: string | null; parent_id: string | null }[];
  jobs: { id: string; kind: string; status: string; updated_at: string }[];
  webDrafts: WebEditEntry[];
  mainSuggestions: GuideMainSuggestion[];
  missingMainSamples: GuideMainSuggestion[];
  liveSource?: "repository" | "snapshot";
}
function PreviewChoices({ section, busy, save }: { section: Section; busy: boolean; save: (teamId: string, blockId: string, stages: string[]) => void }) {
  const teams = sectionTeams(section);
  const [teamId, setTeam] = useState(section.primaryTeamId ?? teams[0]?.id ?? "");
  const [blockId, setBlock] = useState(section.summaryBlockId ?? "");
  const [stages, setStages] = useState(section.stageTeamIds ?? []);
  if (!teams.length) return null;
  const chosen = orderPosterStages(teams, stages).filter(team => team.id !== teamId);
  const changed = teamId !== (section.primaryTeamId ?? teams[0].id) || blockId !== (section.summaryBlockId ?? "") ||
    chosen.map(team => team.id).join() !== (section.stageTeamIds ?? []).join();
  const choices = [...chosen, ...teams.filter(team => team.id !== teamId && !chosen.some(stage => stage.id === team.id))];
  function moveStage(id: string, direction: -1 | 1) {
    const ids = chosen.map(team => team.id);
    const index = ids.indexOf(id);
    const other = index + direction;
    if (!chosen[other] || usedPopulation(chosen[index].pieces) !== usedPopulation(chosen[other].pieces)) return;
    [ids[index], ids[other]] = [ids[other], ids[index]];
    setStages(ids);
  }
  return <details className="preview-choices"><summary>主阵容与首页摘要</summary>
    <fieldset className="preview-options" disabled={busy}>
    <label>默认阵容<select value={teamId} onChange={event => setTeam(event.target.value)}>{teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
    {choices.length > 0 && <fieldset><legend>主线过渡棋盘</legend>{choices.map(team => {
      const index = chosen.findIndex(stage => stage.id === team.id);
      return <div className="stage-choice-row" key={team.id}>
        <label className="stage-choice"><input type="checkbox" checked={index >= 0}
          onChange={event => setStages(ids => event.target.checked ? [...ids, team.id] : ids.filter(id => id !== team.id))} />{posterStageTitle(team)}</label>
        {index >= 0 && ([-1, 1] as const).filter(direction => {
          const neighbor = chosen[index + direction];
          return neighbor && usedPopulation(neighbor.pieces) === usedPopulation(team.pieces);
        }).map(direction => <button key={direction} className="stage-reorder" type="button"
          aria-label={(direction < 0 ? "上移 " : "下移 ") + posterStageTitle(team)}
          onClick={() => moveStage(team.id, direction)}>{direction < 0 ? "上移" : "下移"}</button>)}
      </div>;
    })}</fieldset>}
    <label>引用飞书原段落<select value={blockId} onChange={event => setBlock(event.target.value)}>
      <option value="">使用默认摘要</option>{authoredParagraphs(section).map(block => <option key={block.id} value={block.id}>{block.text?.slice(0, 90)}</option>)}</select></label>
    {changed && <button type="button" onClick={() => save(teamId, blockId, chosen.map(stage => stage.id))}>保存到本次预览</button>}
    </fieldset>
  </details>;
}
export function PublicationManager() {
  const params = useSearchParams();
  const requested = params.get("section");
  const requestedTab = params.get("tab");
  const [tab, setTab] = useState<"web" | "guides" | "feishu" | "history" | "members" | "account">(requested ? "feishu"
    : requestedTab === "members" || requestedTab === "account" || requestedTab === "guides" ? requestedTab : "web");
  const [guideView, setGuideView] = useState<"list" | "editing" | "dirty">("list");
  const [guideSearch, setGuideSearch] = useState("");
  const [draftSearch, setDraftSearch] = useState("");
  const canPublish = useCan("publish");
  const canEdit = useCan("draft:write");
  const canManage = useCan("members:manage");
  const [published, setPublished] = useState<string[]>([]);
  const [publishNote, setPublishNote] = useState("");
  const [state, setState] = useState<State | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pendingRead, setPendingRead] = useState<{ message: string; sectionIds?: string[] } | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readError, setReadError] = useState("");
  const [working, setBusy] = useState(false);
  const busy = working || !!pendingRead;
  const [rollback, setRollback] = useState("");
  const [impact, setImpact] = useState<RestorePreview | null>(null);
  const [impactError, setImpactError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const liveId = state?.live?.id;
  const historyOpen = tab === "history";
  const drafts = state?.webDrafts.filter(entry =>
    matchesLibraryText(draftSearch, [entry.title, entry.board ?? "", ...entry.fields]));
  const suggestionMatches = (entry: GuideMainSuggestion) => matchesLibraryText(guideSearch,
    [entry.sectionId, entry.title, entry.candidate.title, entry.main.title]);
  useEffect(() => {
    if (!rollback || rollback === liveId) return;
    const controller = new AbortController();
    request<RestorePreview>("/api/publication?restore=" + encodeURIComponent(rollback), { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setImpact(result); })
      .catch(error => { if (!controller.signal.aborted) setImpactError(error.message); });
    return () => controller.abort();
  }, [rollback, liveId, attempt]);
  const restorePreview = impact?.snapshotId === rollback && rollback !== liveId ? impact : null;
  useEffect(() => {
    const controller = new AbortController();
    setReadError("");
    request<State>("/api/publication", { signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) setState(next); })
      .catch(error => { if (!controller.signal.aborted) setReadError(error.message); });
    return () => controller.abort();
  }, [historyOpen, readAttempt]);
  async function action(body: unknown, message: string, readOnly = false, sectionIds?: string[]) {
    if (working || (pendingRead && !readOnly)) return;
    let submitted = readOnly;
    setBusy(true);
    setError("");
    setStatus("");
    setPublished([]);
    try {
      if (!readOnly) await request("/api/publication", jsonPost(body));
      submitted = true;
      const next = await request<State>("/api/publication");
      setReadError("");
      setState(next);
      setSelected((ids) => ids.filter(id => {
        const current = next.draft?.sections.find(entry => entry.id === id && readableSection(entry) && !isEditorialSection(entry));
        const previous = state?.draft?.sections.find(entry => entry.id === id);
        return current && previous && !sectionChanges(current, previous).length;
      }));
      setRemoved([]);
      setPendingRead(null);
      if (sectionIds) {
        setPublished(sectionIds.filter(id => next.live?.sections.some(entry => entry.id === id)));
        setSelected([]);
        setPublishNote("");
      }
      if (readOnly) { setImpact(null); setRollback(""); }
      setStatus(message);
      return next;
    } catch (error) {
      if (submitted) setPendingRead({ message, sectionIds });
      else setError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  async function confirmRestore() {
    if (!restorePreview || busy) return;
    setBusy(true);
    setError("");
    try {
      const latest = await request<RestorePreview>("/api/publication?restore=" + encodeURIComponent(rollback));
      if (latest.currentId === rollback) {
        setState(await request<State>("/api/publication"));
        setRollback("");
        setStatus("所选快照已经生效。");
        return;
      }
      if (JSON.stringify(latest) !== JSON.stringify(restorePreview)) {
        setImpact(latest);
        setStatus("当前发布内容已变化，请核对更新后的清单再恢复。");
        return;
      }
      const next = await action({ action: "rollback", id: rollback, expectedCurrentId: latest.currentId }, "已恢复所选基础快照");
      if (next) { setRollback(""); setImpact(null); }
      else { setImpact(null); setAttempt(n => n + 1); }
    } catch (error) {
      setError(error instanceof Error ? error.message : "无法重新核对恢复范围");
    } finally { setBusy(false); }
  }
  // Whole-section publishing would replace the repository-backed site with a frozen copy.
  const feishuLocked = state?.liveSource === "repository";
  const canPublishChapters = canPublish && !readError && state?.liveSource === "snapshot";
  const sections = state?.draft?.sections.filter(entry => readableSection(entry) && !isEditorialSection(entry)) ?? [];
  const liveSections = state?.live?.sections ?? [];
  const previousById = new Map(liveSections.map(entry => [entry.id, entry]));
  const differences = new Map(sections.map(entry => [entry.id, sectionChanges(entry, previousById.get(entry.id))]));
  const changed = sections.filter(entry => differences.get(entry.id)?.length);
  const current = sections.filter(entry => !differences.get(entry.id)?.length);
  const section = sections.find(entry => entry.id === preview) ??
    (requested ? findSection(sections, requested) : undefined) ?? changed[0] ?? current[0];
  const issues = state?.draft ? reviewIssues(state.draft, liveSections) : undefined;
  function relevantIssues(id: string) {
    return (issues?.bySection.get(id) ?? []).filter(message =>
      !message.includes("· 旧棋盘存档」") || differences.get(id)?.length);
  }
  const pending = sections.filter(entry => selected.includes(entry.id));
  const previewIssues = section ? relevantIssues(section.id) : [];
  const requestedMissing = requested && state?.draft && !findSection(sections, requested);
  const missing = state?.draft ? liveSections.filter(entry => !sections.some(next => next.id === entry.id)) : [];
  const hasIntro = sections.some(entry => entry.id === "introduction");
  const recommendedSections = hasIntro
    ? sectionsAfterPartialPublish(liveSections, sections, [...new Set([...selected, "introduction"])], removed)
    : [];
  const recommendation = hasIntro
    ? getPublishedPatchRecommendations(recommendedSections, currentPatch.seasonId, currentPatch.build, currentPatch.effectiveAt)
    : undefined;
  const recommendationBlocked = selected.includes("introduction") && !!recommendation?.issues.length;
  const chapterTitle = (entry: Section) => entry.id === "introduction" && recommendation?.declared ? "环境观察与阵容推荐" : sourceSectionTitle(entry);
  function chapter(entry: Section) {
    const changes = differences.get(entry.id) ?? [];
    const count = relevantIssues(entry.id).length;
    return <div className="publish-section" key={entry.id}>
      {canPublishChapters && <input type="checkbox" disabled={busy} aria-label={"发布 " + chapterTitle(entry)} checked={selected.includes(entry.id)}
        onChange={event => setSelected(values => event.target.checked ? [...values, entry.id] : values.filter(id => id !== entry.id))} />}
      <button type="button" aria-pressed={section?.id === entry.id} className={section?.id === entry.id ? "active" : ""} onClick={() => {
        setPreview(entry.id);
        if (window.matchMedia("(max-width: 760px)").matches) document.getElementById("draft-preview")?.scrollIntoView({ block: "start" });
      }}>
        <strong>{chapterTitle(entry)}</strong>
        {(changes.length > 0 || count > 0) && <small>{changes.join("、")}
          {count > 0 && <span className="publish-issue-count">{changes.length > 0 && " · "}{count} 项待核</span>}
        </small>}
      </button>
    </div>;
  }
  return (
    <>
      <div className="page-heading">
        <h1>发布管理</h1>
        {tab === "feishu" && !section && <a
          className="button"
          href={feishuSection(requested ?? undefined)}
          target="_blank"
          rel="noreferrer"
        >
          打开飞书文档
        </a>}
      </div>
      <div className="publication-tabs" role="group" aria-label="发布管理栏目">
        <button type="button" aria-pressed={tab === "web"} onClick={() => setTab("web")}>
          网页草稿{state && <span>{state.webDrafts.length}</span>}
        </button>
        <button type="button" aria-pressed={tab === "guides"} onClick={() => setTab("guides")}>
          网页攻略{guideView === "dirty" && <span aria-hidden="true">未保存</span>}
        </button>
        <button type="button" aria-pressed={tab === "feishu"} onClick={() => setTab("feishu")}>
          {canPublishChapters ? "飞书待发布章节" : "飞书预览"}{state?.draft && canPublishChapters && <span>{changed.length + missing.length}</span>}
        </button>
        <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>发布历史</button>
        {canManage && <button type="button" aria-pressed={tab === "members"} onClick={() => setTab("members")}>成员</button>}
        <button type="button" aria-pressed={tab === "account"} onClick={() => setTab("account")}>我的账号</button>
      </div>
      {tab === "guides" && guideView === "list" && <>
        <input type="search" className="publication-search" aria-label="查找攻略和变种"
          placeholder="按攻略、棋盘、短名或维护者查找" value={guideSearch} onChange={event => setGuideSearch(event.target.value)} />
        {[
          { id: "main-route-suggestions", title: "建议换主阵", entries: state?.mainSuggestions.filter(suggestionMatches) },
          { id: "missing-main-samples", title: "待补同口径样本", entries: state?.missingMainSamples.filter(suggestionMatches) },
        ].map(({ id, title, entries }) => !!entries?.length && <section key={id} className="web-draft-list main-route-suggestions" aria-labelledby={id}>
          <h2 id={id}>{title} <span>{entries.length}</span></h2>
          {entries.map(suggestion => {
            const { candidate, main, reason, delta } = suggestion;
            const { sample } = candidate;
            const href = candidate.href + (candidate.href.includes("?") ? "&" : "?") + "ownerEdit=1";
            return <div className="web-draft-row" key={suggestion.sectionId}>
              <div>
                <strong>{suggestion.title} · {candidate.title}</strong>
                <small>{sample.scope} {sample.mean.toFixed(2)} · {sample.games.toLocaleString("zh-CN")} 场
                  {reason === "better" ? ` · 均名低 ${delta.toFixed(2)}` : " · 主阵暂无同口径样本"}</small>
                {main.sample && <small>主阵 · {main.title} · {main.sample.scope} {main.sample.mean.toFixed(2)} · {main.sample.games.toLocaleString("zh-CN")} 场</small>}
              </div>
              <a className="button" href={canPublish ? href : candidate.href} aria-label={`查看变种 ${suggestion.title} ${candidate.title}`}>查看变种</a>
            </div>;
          })}
        </section>)}
      </>}
      {(tab === "guides" || guideView !== "list") && <div hidden={tab !== "guides"} inert={tab !== "guides"}>
        <WebGuidePanel query={guideSearch} onView={setGuideView} />
      </div>}
      {tab === "members" && canManage && <MembersPanel />}
      {tab === "account" && <AccountPanel />}
      {!canPublish && ["feishu", "history"].includes(tab) && <p className="notice">当前身份可以查看，发布、同步和恢复需要「发布」身份。</p>}
      {tab === "feishu" && canPublish && state && <div className="publish-toolbar">
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            action({ action: "sync" }, "飞书草稿已同步")
          }
        >
          {working ? "处理中…" : "同步飞书草稿"}
        </button>
        <span className="helper">
          {state?.draft
            ? "草稿同步于 " +
              new Date(state.draft.syncedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })
            : "尚未同步"}
        </span>
      </div>}
      {readError && ["web", "guides", "feishu", "history"].includes(tab) && <p className="error" role="alert">
        发布状态读取失败。{readError} <button type="button" disabled={busy} onClick={() => setReadAttempt(n => n + 1)}>重试读取</button>
      </p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {pendingRead && <div className="notice" role="status">
        已提交，等待核对。暂时无法读取最新状态。
        <button type="button" disabled={working} onClick={() => action(null, pendingRead.message, true, pendingRead.sectionIds)}>重新读取</button>
      </div>}
      {status && !published.length && (
        <p role="status" className="notice">
          {status}
        </p>
      )}
      {tab === "feishu" && requestedMissing && <p className="notice">此章节未列入当前发布草稿。</p>}
      {tab === "feishu" && !!published.length && <div className="flow-actions publication-result" role="status">
        <strong>{status}</strong>
        {published.map(id => {
          const entry = liveSections.find(section => section.id === id);
          return <a key={id} href={entry && isVersionUpdate(entry) ? versionUpdateLink(id) : guideLink(id)}>{entry ? chapterTitle(entry) : "查看攻略"}</a>;
        })}
      </div>}
      {tab === "web" && <section className="web-draft-list" aria-label="网页草稿">
        {!state && !readError && <p className="helper" role="status">正在读取网页草稿…</p>}
        {state && !state.webDrafts.length && <p className="empty-inline">暂无已保存的网页草稿。</p>}
        {!!state?.webDrafts.length && <input type="search" className="publication-search" aria-label="查找网页草稿"
          value={draftSearch} placeholder="按攻略、棋盘或修改字段查找" onChange={event => setDraftSearch(event.target.value)} />}
        {!!state?.webDrafts.length && !drafts?.length && <p className="empty-inline">没有匹配的草稿</p>}
        {drafts?.map((entry, index) => <div className="web-draft-row" key={entry.href ?? index}>
          <div><strong>{entry.title}{entry.board && " / " + entry.board}</strong><small>{entry.fields.join("、")}</small></div>
          {entry.href ? <a className="button" href={entry.href} aria-label={(canEdit ? "继续编辑 " : "预览草稿 ") + entry.title + (entry.board ? " " + entry.board : "")}>
            {canEdit ? "继续编辑" : "预览草稿"}</a>
            : <small>{entry.unavailable}</small>}
        </div>)}
      </section>}
      {tab === "feishu" && !state && !readError && <p className="helper" role="status">正在读取飞书草稿…</p>}
      {tab === "feishu" && feishuLocked && <p className="notice">公开站以仓库内容为准。可在此核对飞书正文和一图流，整篇发布与下线已锁定。</p>}
      {tab === "feishu" && state && !state.draft && <p className="empty-inline">
        {canPublish ? "同步飞书草稿后可预览" + (canPublishChapters ? "和发布" : "") + "章节。" : "暂无飞书草稿，请联系有发布权限的成员同步。"}
      </p>}
      {tab === "feishu" && state?.draft && <div className="publication-columns">
        <section id="publish-selection">
          <div className="section-heading">
            <h2>章节变更</h2>
            {canPublishChapters && changed.length > 0 && <button type="button" disabled={busy}
              onClick={() => setSelected(changed.every(entry => selected.includes(entry.id)) ? [] : changed.map(entry => entry.id))}>
              {changed.every(entry => selected.includes(entry.id)) ? "取消选择" : "全选变更"}
            </button>}
          </div>
          {changed.map(chapter)}
          {!changed.length && (!canPublishChapters || !missing.length) && <p className="empty-inline">暂无章节变更</p>}
          {!!current.length && <details className="published-chapters"
            open={current.some(entry => entry.id === section?.id || selected.includes(entry.id)) || undefined}>
            <summary>与线上一致（{current.length}）</summary>
            {current.map(chapter)}
          </details>}
          {canPublishChapters && missing.map((entry) => (
            <label key={entry.id} className="check">
              <input
                type="checkbox"
                disabled={busy}
                checked={removed.includes(entry.id)}
                onChange={(event) =>
                  setRemoved((values) =>
                    event.target.checked
                      ? [...values, entry.id]
                      : values.filter((id) => id !== entry.id),
                  )
                }
              />
              从网站移除「{chapterTitle(entry)}」{isEditorialSection(entry) ? "（编辑资料）" : "（飞书已删除）"}
            </label>
          ))}
          {!!issues?.general.length && <details className="publish-review"><summary>其他同步提醒</summary>
            <ul>{issues.general.map(message => <li key={message}>{message}</li>)}</ul>
          </details>}
          {canPublishChapters && !!(pending.length || removed.length) && <section className="publish-review" aria-label="本次发布范围">
            <h3>本次发布</h3>
            <ul>{pending.map(entry => <li key={entry.id}>{chapterTitle(entry)}</li>)}
              {missing.filter(entry => removed.includes(entry.id)).map(entry => <li key={entry.id}>下线 {chapterTitle(entry)}</li>)}</ul>
          </section>}
          {canPublishChapters && recommendationBlocked && <p className="error" role="alert">{recommendation?.issues[0]}</p>}
          {canPublishChapters && !!(pending.length || removed.length) && <><label>发布说明（选填）
            <input maxLength={80} value={publishNote} disabled={busy} onChange={event => setPublishNote(event.target.value)} />
          </label><button
            className="primary wide"
            disabled={busy || recommendationBlocked || (!selected.length && !removed.length)}
            onClick={async () => {
              await action(
                {
                  action: "publish",
                  draftId: state?.draft?.id,
                  sectionIds: selected,
                  removeIds: removed,
                  note: publishNote.trim() || undefined,
                },
                selected.length ? removed.length ? "已发布并下线所选条目" : "已发布所选章节" : "已移除所选条目",
                false, selected,
              );
            }}
          >
            {selected.length && removed.length ? `发布 ${selected.length} 项、下线 ${removed.length} 项` :
              selected.length ? `发布到公开站（${selected.length}）` : removed.length ? `确认下线（${removed.length}）` : "发布到公开站"}
          </button></>}
        </section>
        <section id="draft-preview" className="preview-panel">
          {section ? (
            <>
              <div className="flow-actions preview-actions">
                <a className="preview-back" href="#publish-selection">↑ 返回章节列表</a>
                <a href={feishuSection(section.id)} target="_blank" rel="noreferrer">打开飞书原文 ↗</a>
                {canEdit && sectionTeams(section).map(team => <a key={team.id} href={editorLink(team.id)}>
                  {team.name === section.title ? "修改阵容" : "修改：" + team.name}
                </a>)}
                {state?.live?.sections.some((entry) => entry.id === section.id) && <a href={isVersionUpdate(section) ? versionUpdateLink(section.id) : guideLink(section.id)}>查看已发布版本</a>}
              </div>
              {section.id === "introduction" && recommendation?.declared && <section className="publish-review" aria-label="本版阵容推荐预览">
                <h3>本版阵容推荐</h3>
                {recommendation.issues.length > 0 ? <ul>{recommendation.issues.map(message => <li key={message}>{message}</li>)}</ul>
                  : recommendation.batch && <>
                    <p>{currentPatch.label} · {recommendation.batch.entries.length ? `${recommendation.batch.entries.length} 条` : "已清空，待复核"}</p>
                    {recommendation.batch.summary && <p>{recommendation.batch.summary}</p>}
                    {!!recommendation.batch.entries.length && <ol>{recommendation.batch.entries.map(entry => {
                      const target = recommendedSections.find(section => section.id === entry.sectionId)!;
                      const team = sectionTeams(target).find(team => team.id === entry.teamId)!;
                      return <li key={entry.sectionId + ":" + entry.teamId}>
                        <strong>{patchRecommendationLabels[entry.status]} · {chapterTitle(target)} / {team.name}</strong>：{entry.note}
                      </li>;
                    })}</ol>}
                  </>}
              </section>}
              {(!!differences.get(section.id)?.some(label => label !== "新增章节") || previewIssues.length > 0) && <section className="publish-review" aria-label="章节变更">
                <div className="publish-difference">{differences.get(section.id)?.filter(label => label !== "新增章节").map(label => <span key={label}>{label}</span>)}</div>
                {previewIssues.length > 0 && <ul>{previewIssues.map(message => <li key={message}>{message}</li>)}</ul>}
              </section>}
              {canEdit && <PreviewChoices key={state?.draft?.id + section.id} section={section} busy={busy} save={(primaryTeamId, summaryBlockId, stageTeamIds) => action({
                action: "preview", draftId: state?.draft?.id, sectionId: section.id, primaryTeamId, stageTeamIds, summaryBlockId: summaryBlockId || undefined,
              }, canPublishChapters ? "预览已保存，发布所选章节后生效" : "已保存到本次预览，线上内容保持不变。")} />}
              <DocumentView section={section.id === "introduction" && recommendation?.declared ? readablePatchIntroduction(section) : section}
                gameData={section.gameData ?? state?.draft?.season} />
            </>
          ) : (
            <div className="empty-state">
              <h2>选择章节预览</h2>
            </div>
          )}
        </section>
      </div>}
      {tab === "history" && <section className="history-panel publication-history">
        <h2>{canPublish ? "恢复基础快照" : "查看基础快照"}</h2>
        <select
          aria-label="选择要恢复的基础快照"
          disabled={!state?.history.length || busy}
          value={rollback}
          onChange={event => { setRollback(event.target.value); setImpact(null); setImpactError(""); }}
        >
          <option value="">{state && !state.history.length ? "暂无历史快照" : "选择已发布版本"}</option>
          {state?.history.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {new Date(entry.created_at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
              {entry.created_by_name && " · " + entry.created_by_name}
              {entry.note && " · " + entry.note}
              {entry.id === state.live?.id ? " · 当前线上" : ""}
            </option>
          ))}
        </select>
        {state?.before && <button type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            const page = await request<Pick<State, "history" | "before">>("/api/publication?before=" + state.before);
            setState(previous => previous && previous.before === state.before
              ? { ...previous, history: [...previous.history, ...page.history], before: page.before } : previous);
            setError("");
          } catch { setError("暂时无法加载更早快照，请重试。"); }
          finally { setBusy(false); }
        }}>加载更早快照</button>}
        {rollback && rollback !== liveId && !restorePreview && !impactError &&
          <p className="helper" role="status">正在比对章节、棋盘和网页覆盖…</p>}
        {impactError && <p className="error" role="alert">{impactError} <button type="button"
          onClick={() => { setImpactError(""); setAttempt(n => n + 1); }}>重新比对</button></p>}
        {restorePreview && <div className="restore-preview" aria-label="恢复影响">
          <h3>基础快照变更 <span>{restorePreview.sections.length} 个章节</span></h3>
          {restorePreview.sections.length ? <ul>{restorePreview.sections.map(section => <li key={section.id}>
            <strong>{section.name}</strong> {section.changes.join("、")}
            {!!section.boards.length && <ul>{section.boards.map(board => <li key={board.id}>{board.change}棋盘 · {board.name}</li>)}</ul>}
          </li>)}</ul> : <p>章节与棋盘内容一致。</p>}
          <h3>恢复后继续生效的网页修改</h3>
          {restorePreview.webEdits.length ? <ul>{restorePreview.webEdits.map((entry, index) => <li key={index}>
            <details><summary><strong>{entry.title}{entry.board && " / " + entry.board}</strong> · {entry.fields.join("、")}</summary>
              <ul>{entry.details?.map((line, lineIndex) => <li key={lineIndex}>{line}</li>)}</ul>
            </details>
          </li>)}</ul> : <p>所选快照没有适用的网页覆盖。</p>}
          <p className="helper">网页草稿独立保存，飞书原文保持原样。</p>
        </div>}
        {restorePreview && canPublish && <button disabled={busy} onClick={confirmRestore}>{working ? "正在核对与恢复…" : "确认恢复此快照"}</button>}
        <details>
          <summary>最近飞书写回记录</summary>
          {state?.jobs.map((job) => (
            <p key={job.id}>
              {new Date(job.updated_at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })} ·{" "}
              {job.status === "success"
                ? "写回已核验"
                : job.status === "failed"
                  ? "写回失败，可返回编辑器重试"
                  : "待恢复 / 执行中"}
            </p>
          ))}
        </details>
      </section>}
    </>
  );
}
