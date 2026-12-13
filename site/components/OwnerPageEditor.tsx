"use client";

import { ChevronDown, ChevronUp, LayoutList, Pencil, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RecommendationPlacement, type ProjectPlacements, type RecommendationChoice } from "./RecommendationPlacement";
import { announcementFieldNames, guideContentBlocks, guideOverlayIssues, homeContentBlocks, setHomeRecommendationTier, tierConditionForBoard, tierConditionMaxLength,
  type AnnouncementFields, type GuideFields, type HomeFields, type OwnerContentTarget } from "@/domain/owner-content";
import type { Section } from "@/domain/document";
import { sectionTeams } from "@/domain/document-flow";
import { guideBoardName } from "@/domain/guide-reading";
import type { Item, Season, Team } from "@/domain/types";
import { AnnouncementHighlightFields } from "./AnnouncementHighlightFields";
import { ContentHistoryPanel } from "./ContentHistory";
import { ItemIcon } from "./ItemIcon";
import { recommendationTiers } from "@/domain/patch-recommendations";
import { RecommendationGuidePicker } from "./RecommendationGuidePicker";
import { RecommendationHistory } from "./RecommendationHistory";
import { RequestError, request } from "./api";
import { useCan, useOwnerSession } from "./OwnerSession";
import { changedFields, fieldNames, readRecovery, reconcilePage, storeRecovery, type FieldConflict, type PageFields, type PageSnapshot } from "./owner-page-recovery";
import currentPatch from "@/data/current-patch.json";
import { recommendationGroups } from "@/domain/guide-family-stats";
import { isLiveLaunchTransition } from "@/domain/version-updates";
import { tierPlacementGroups, tierPlacementLabels, tierPlacementText, type TierPlacement, type TierPlacementGroup } from "@/domain/tier-placements";

const OwnerGuideUnlockFields = lazy(() => import("./OwnerGuideUnlockFields").then(module => ({ default: module.OwnerGuideUnlockFields })));
const OwnerGuideStageFields = lazy(() => import("./OwnerGuideStageFields").then(module => ({ default: module.OwnerGuideStageFields })));

type Fields = PageFields;
type RecordState<T extends Fields> = PageSnapshot<T> & { working: T; conflicts?: FieldConflict<T>[]; stale?: boolean; legacyKey?: string };
type Panel = "identity" | "board" | "copy" | "layout" | "intro" | "recommendations" | "addRecommendation" | "tierCondition" |
  "unlockExample" | "stageBoards" | "announcementTitle" | "highlights" | "environment" | "lineup" | "review" | "compare" | "discard" | "history";
type Recommendation = NonNullable<HomeFields["recommendations"]>[number];

const guideBlocks = { equipment: "核心配装", body: "节奏与解锁要点", conditions: "定阵条件", stats: "对局表现" } as const;
const homeBlocks = { intro: "首页介绍", recommendations: "本版推荐" } as const;
const headings = {
  identity: "攻略名称", board: "棋盘名称", copy: "攻略文案", layout: "区块顺序",
  intro: "首页介绍", recommendations: "本版推荐", addRecommendation: "添加阵容", tierCondition: "梯队设置",
  review: "确认发布", compare: "比较草稿版本", discard: "放弃此页未存修改？", history: "编辑历史",
  announcementTitle: announcementFieldNames.announcementTitle, highlights: announcementFieldNames.highlights,
  environment: announcementFieldNames.environment, lineup: announcementFieldNames.lineupIntro,
  unlockExample: "编辑解锁组别", stageBoards: "编辑过渡盘",
};

function targetKey(target?: OwnerContentTarget) {
  return !target ? "" : "home" in target ? "home" : "announcement" in target ? "update:" + target.announcement : target.sectionId + ":" + target.teamId;
}

function markEditingInUrl(enabled: boolean) {
  const url = new URL(location.href);
  if (enabled) url.searchParams.set("ownerEdit", "1");
  else url.searchParams.delete("ownerEdit");
  window.history.replaceState(window.history.state, "", url);
}

export function useOwnerPageEditor<T extends Fields>(target?: OwnerContentTarget) {
  const router = useRouter();
  const { session } = useOwnerSession();
  const canRead = useCan("draft:read");
  const canWrite = useCan("draft:write");
  const canPublish = useCan("publish");
  const memberId = session?.user?.id;
  // A tab can switch accounts or lose write access without losing its sessionStorage.
  const page = targetKey(target);
  const key = page && canRead && memberId ? [memberId, canWrite ? "edit" : "view", page].join(":") : "";
  const cachePrefix = "tftnotes:owner-page:" + (target && ("home" in target || "announcement" in target)
    ? currentPatch.seasonId : currentPatch.build) + ":";
  const cacheKey = cachePrefix + key;
  // Older drafts had no author. Only the owner can explicitly import one, never a viewer.
  const legacyPage = session?.user?.role === "owner" ? cachePrefix + page : undefined;
  const legacyHome = legacyPage && target && "home" in target && !isLiveLaunchTransition(currentPatch)
    ? "tftnotes:owner-page:" + currentPatch.build + ":" + page : undefined;
  const query = !target ? "" : "home" in target ? "home=1" : new URLSearchParams("announcement" in target
    ? { announcement: target.announcement } : { section: target.sectionId, team: target.teamId }).toString();
  const [mode, setMode] = useState<"read" | "edit" | "preview">("read");
  const [records, setRecords] = useState<Record<string, RecordState<T>>>({});
  const [panel, setPanel] = useState<{ key: string; kind: Panel; entry?: string }>();
  const [feedback, setFeedback] = useState<{ key: string; error?: string; status?: string }>();
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const panelStart = useRef<T | undefined>(undefined);
  const saving = useRef(false);
  const enabled = mode !== "read" && !!key;
  const editing = enabled && canWrite && mode === "edit";
  const previewing = enabled && !editing;
  const record = records[key];
  const needsLoad = enabled && !record;
  const localError = feedback?.key === key ? feedback.error : undefined;
  const localStatus = feedback?.key === key ? feedback.status : undefined;
  const canEditCopy = !!(key && canWrite && !previewing && target && "teamId" in target);
  // A direct pencil click can precede the draft fetch. Keep retry available
  // until recovery is complete, then resolve any conflicts before editing.
  const requested = enabled && record && panel?.key === key ? panel : undefined;
  const active = requested && record?.conflicts?.length ? { ...requested, kind: "compare" as const } : requested;

  useEffect(() => {
    if (key && new URLSearchParams(location.search).get("ownerEdit") === "1")
      setMode(previous => canWrite && previous !== "preview" ? "edit" : "preview");
  }, [key, canWrite]);

  useEffect(() => {
    if (!needsLoad) return;
    const controller = new AbortController();
    request<PageSnapshot<T>>("/api/owner/content?" + query, { signal: controller.signal, cache: "no-store" })
      .then(result => {
        if (controller.signal.aborted) return;
        const saved = canWrite ? readRecovery<T>(cacheKey) : undefined;
        const next = saved ? reconcilePage(saved, result) : { ...result, working: result.draft ?? result.published };
        const legacyKey = !saved && legacyPage && readRecovery<T>(legacyPage) ? legacyPage
          : !saved && legacyHome && readRecovery<T>(legacyHome) ? legacyHome : undefined;
        panelStart.current = next.working;
        setRecords(previous => ({ ...previous, [key]: { ...next, legacyKey } }));
        if (saved) setFeedback({ key, status: "已找回此标签页的修改" });
      })
      .catch(error => {
        if (!controller.signal.aborted) setFeedback({ key, error: error.message });
      });
    return () => controller.abort();
  }, [key, cacheKey, canWrite, legacyPage, legacyHome, needsLoad, query, retry]);

  function open(kind: Panel, entry?: string) {
    if (busy || (!canWrite && kind !== "history") || (kind === "review" && !canPublish)) return;
    if (!enabled) {
      if (kind !== "copy" || !canEditCopy) return;
      markEditingInUrl(true);
      setMode("edit");
    } else if (!editing && kind !== "review" && kind !== "compare" && kind !== "history") return;
    if (active?.kind !== kind) panelStart.current = record?.working;
    setPanel({ key, kind, entry });
  }

  function remember(current: PageSnapshot<T>, working: T) {
    const base = current.draft ?? current.published;
    const saved = changedFields(base, working).length ? { revision: current.revision, base, working } : undefined;
    return storeRecovery(cacheKey, saved);
  }

  function importPreviousDraft() {
    if (!record?.legacyKey || !legacyPage || !canWrite || busy || unsaved || record.stale || record.conflicts?.length) return;
    const saved = readRecovery<T>(record.legacyKey);
    if (!saved) {
      setFeedback({ key, error: "此标签页的旧草稿已失效" });
      return;
    }
    const next = reconcilePage(saved, record);
    // Keep the original base for unresolved conflicts, including after a reload.
    const kept = next.conflicts.length ? storeRecovery(cacheKey, saved) : remember(next, next.working);
    if (!kept) {
      setFeedback({ key, error: "无法留存输入，旧草稿仍在此标签页中。" });
      return;
    }
    storeRecovery(record.legacyKey);
    setRecords(previous => ({ ...previous, [key]: { ...next, legacyKey: undefined } }));
    setFeedback({ key, status: "已找回此标签页的修改" });
    if (next.conflicts.length) setPanel({ key, kind: "compare" });
  }

  function replaceWorking(working?: T) {
    if (!canWrite || !record || !working || busy || record.conflicts?.length) return;
    const kept = remember(record, working);
    setRecords(previous => ({ ...previous, [key]: { ...record, working } }));
    setFeedback(kept ? undefined : { key, error: "浏览器暂时无法留存输入，请在离开前保存草稿。" });
  }

  function change(fields: Partial<T>) {
    if (record) replaceWorking({ ...record.working, ...fields });
  }

  async function compareLatest() {
    if (!canWrite || !record || saving.current) return;
    if (record.conflicts?.length) { setPanel({ key, kind: "compare" }); return; }
    saving.current = true;
    setBusy(true);
    try {
      const latest = await request<PageSnapshot<T>>("/api/owner/content?" + query, { cache: "no-store" });
      const next = reconcilePage({ revision: record.revision, base: record.draft ?? record.published, working: record.working }, latest);
      setRecords(previous => ({ ...previous, [key]: next }));
      if (next.conflicts.length) { setPanel({ key, kind: "compare" }); setFeedback(undefined); }
      else {
        remember(next, next.working);
        setPanel(undefined);
        setFeedback({ key, status: "已读取新版并合并修改" });
      }
    } catch (error) { setFeedback({ key, error: error instanceof Error ? error.message : "读取新版失败" }); }
    finally { saving.current = false; setBusy(false); }
  }

  function resolveConflict(useCloud: ReadonlySet<string>) {
    if (!canWrite || !record?.conflicts?.length) return;
    const working = { ...record.working };
    for (const field of record.conflicts) if (useCloud.has(String(field.name))) working[field.name] = field.cloud;
    remember(record, working);
    setRecords(previous => ({ ...previous, [key]: { ...record, working, conflicts: undefined } }));
    setPanel(undefined);
    setFeedback({ key, status: "已应用比较结果" });
  }

  async function persist(publish: boolean, acknowledgedWarnings?: string[]) {
    if (!canWrite || (publish && !canPublish) || !target || !record || record.stale || record.conflicts?.length || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await request<PageSnapshot<T>>("/api/owner/content", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, revision: record.revision, baseVersion: record.baseVersion, fields: record.working, publish, acknowledgedWarnings }),
      });
      setRecords(previous => ({ ...previous, [key]: { ...result, working: result.draft ?? result.published } }));
      storeRecovery(cacheKey);
      panelStart.current = result.draft ?? result.published;
      setFeedback({ key, status: publish ? "已发布" : result.draft ? "云端草稿 · 待发布" : "已与公开版一致" });
      if (publish) {
        setPanel(undefined);
        setMode("edit");
        router.refresh();
      }
    } catch (error) {
      if (error instanceof RequestError && error.status === 409) {
        setRecords(previous => ({ ...previous, [key]: { ...previous[key], stale: true } }));
        setPanel(undefined);
      }
      setFeedback({ key, error: error instanceof Error ? error.message : "保存失败" });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function restore(id: string) {
    if (!canWrite || !target || !record || record.stale || record.conflicts?.length || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await request<PageSnapshot<T>>("/api/owner/content/history", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, id, revision: record.revision }),
      });
      const working = result.draft ?? result.published;
      setRecords(previous => ({ ...previous, [key]: { ...result, working } }));
      storeRecovery(cacheKey);
      panelStart.current = working;
      setFeedback({ key, status: "已恢复为草稿，等待发布" });
    } catch (error) {
      if (error instanceof RequestError && error.status === 409)
        setRecords(previous => ({ ...previous, [key]: { ...previous[key], stale: true } }));
      throw error;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const working = record?.working;
  const changes = record ? changedFields(record.published, record.working) : [];
  const pending = record ? changedFields(record.draft ?? record.published, record.working) : [];
  const changed = changes.length > 0;
  const unsaved = pending.length > 0;
  const previewFields = previewing && record ? Object.fromEntries(Object.keys(record.working).flatMap(field => {
    const name = field as keyof T;
    return JSON.stringify(record.published[name]) === JSON.stringify(record.working[name]) ? [] : [[field, record.working[name]]];
  })) as Partial<T> : undefined;
  return {
    available: !!key, enabled, editing, canWrite, canEditCopy, previewing, active, working, published: record?.published, changed, unsaved,
    pending: pending.map(String),
    importPreviousDraft: record?.legacyKey && legacyPage && !unsaved ? importPreviousDraft : undefined,
    previewFields, authoringMode: canWrite && mode === "edit",
    busy, error: localError, status: localStatus, open, change, persist, compareLatest, resolveConflict,
    hasCloudDraft: !!record?.draft, conflict: !!record?.stale || !!record?.conflicts?.length, conflicts: record?.conflicts,
    previousRecommendations: record?.previousRecommendations,
    guideOverlayConflicts: record?.guideOverlayConflicts, guideStageRepositoryIds: record?.guideStageRepositoryIds,
    historyUrl: "/api/owner/content/history?" + query, revision: record?.revision,
    savedFields: record?.draft ?? record?.published, restore,
    discardPanel: () => { replaceWorking(panelStart.current); setPanel(undefined); },
    discardLocal: () => { replaceWorking(record?.draft ?? record?.published); setPanel(undefined); },
    panelChanged: !!(record && panelStart.current && changedFields(record.working, panelStart.current).length),
    retry: () => { setFeedback(undefined); setRetry(value => value + 1); },
    close: () => setPanel(undefined),
    toggle: () => { markEditingInUrl(!enabled); setMode(enabled ? "read" : canWrite ? "edit" : "preview"); setPanel(undefined); },
    viewPublished: () => {
      markEditingInUrl(false);
      setPanel(undefined); setMode("read"); router.refresh();
    },
    preview: () => { setMode(previewing && canWrite ? "edit" : "preview"); setPanel(undefined); },
  };
}

type Editor<T extends Fields> = ReturnType<typeof useOwnerPageEditor<T>>;

export function OwnerEditFlag<T extends Fields>({ editor, caption = "编辑本页" }: { editor: Editor<T>; caption?: string }) {
  if (!editor.available || editor.enabled) return null;
  const label = editor.canWrite ? caption : "预览草稿";
  return <button type="button" className="owner-page-flag" title={label}
    disabled={editor.busy} onClick={editor.toggle}>
    {editor.canWrite && <Pencil size={15} aria-hidden />}<span>{label}</span>
    {editor.unsaved && <small aria-hidden>未保存</small>}
  </button>;
}

export function OwnerInlineEdit({ label, caption, onClick }: { label: string; caption?: string; onClick: () => void }) {
  return <button type="button" className="owner-page-pencil" data-caption={!!caption || undefined} title={label} aria-label={label} onClick={onClick}>
    <Pencil size={15} aria-hidden />{caption}
  </button>;
}

function draftStatus(editor: Pick<Editor<Fields>, "working" | "error" | "busy" | "conflict" | "unsaved" | "pending" | "hasCloudDraft" | "previewing" | "status">) {
  if (!editor.working) return editor.error ? "读取失败" : "正在读取草稿…";
  if (editor.busy) return "正在同步…";
  if (editor.conflict) return "版本有变化，请比较后继续";
  const state = editor.unsaved ? "仅在此标签页 · " + editor.pending.length + " 项未保存"
    : editor.hasCloudDraft ? "云端草稿 · 待发布" : "与公开版一致";
  return [editor.previewing && "草稿预览", editor.status, editor.status !== state && editor.status !== "已发布" && state]
    .filter(Boolean).join(" · ");
}

export function OwnerEditBar<T extends Fields>({ editor, onAddRecommendation, announcement = false }: {
  editor: Editor<T>; onAddRecommendation?: () => void; announcement?: boolean;
}) {
  const canPublish = useCan("publish");
  const menu = useRef<HTMLDetailsElement>(null);
  if (!editor.enabled) return null;
  const page = editor.published;
  const scope = page && ("boardTitle" in page ? page.title + " · " + page.boardTitle
    : "announcementTitle" in page ? page.announcementTitle : "首页");
  const disabled = !editor.working || editor.busy;
  const history = <button type="button" disabled={disabled} onClick={() => editor.open("history")}>历史</button>;
  const exit = <button type="button" disabled={editor.busy} onClick={editor.toggle}>
    {editor.canWrite ? "退出编辑" : "退出预览"}
  </button>;
  return <div className="owner-page-bar" aria-label="页面编辑操作" data-open-drawer={!!editor.active || undefined}>
    <div className="owner-page-context">
      {scope && <strong title={scope}>{scope}</strong>}
      <span role="status" data-unsaved={editor.unsaved || undefined}>{draftStatus(editor)}</span>
      {editor.error && <span role="alert" className="owner-page-error">{editor.error}</span>}
    </div>
    <div className="owner-bar-actions">
      {!editor.working && editor.error && <button type="button" onClick={editor.retry}>重试</button>}
      {editor.conflict && <button type="button" disabled={editor.busy} onClick={() => void editor.compareLatest()}>读取最新版并比较</button>}
      {editor.status === "已发布" && <button type="button" onClick={editor.viewPublished}>查看公开页面</button>}
      {editor.importPreviousDraft && !editor.conflict && <button type="button" disabled={editor.busy}
        onClick={editor.importPreviousDraft}>找回本标签页旧草稿</button>}
      {editor.canWrite ? <>
        <details ref={menu} className="owner-page-more" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }} onKeyDown={event => {
          if (event.key === "Escape") {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary>更多<ChevronDown size={15} aria-hidden /></summary>
          <div onClick={() => { if (menu.current) menu.current.open = false; }}>
            {editor.editing && onAddRecommendation &&
              <button type="button" disabled={disabled || editor.conflict} onClick={() => editor.open("recommendations")}>管理推荐</button>}
            {editor.editing && !announcement && <button type="button" className="owner-page-layout"
              disabled={disabled || editor.conflict} onClick={() => editor.open("layout")}><LayoutList size={16} aria-hidden />区块顺序</button>}
            {history}
            {editor.editing && editor.unsaved && !editor.conflict && <button type="button" className="owner-bar-discard"
              disabled={editor.busy} onClick={() => editor.open("discard")}>放弃未存修改</button>}
            {exit}
          </div>
        </details>
        <button type="button" disabled={disabled || editor.conflict} onClick={editor.preview}>{editor.previewing ? "返回编辑" : "预览草稿"}</button>
        {editor.unsaved && !editor.conflict && <button type="button" className="owner-page-primary"
          disabled={editor.busy} onClick={() => void editor.persist(false)}>保存草稿</button>}
        {canPublish && editor.changed && !editor.conflict && <button type="button" className={editor.unsaved ? undefined : "owner-page-primary"}
          disabled={editor.busy} onClick={() => editor.open("review")}>{announcement ? "发布公告" : "发布"}</button>}
      </> : <>{history}{exit}</>}
    </div>
  </div>;
}

function OrderFields({ order, labels, onChange }: { order: string[]; labels: Record<string, string>; onChange: (order: string[]) => void }) {
  return <ol className="owner-page-order">{order.map((id, index) => <li key={id}>
    <span>{labels[id]}</span>
    {([-1, 1] as const).map(step => {
      const adjacent = index + step;
      const direction = step === -1 ? "上移" : "下移";
      const Icon = step === -1 ? ChevronUp : ChevronDown;
      return <button type="button" key={step} aria-label={direction + labels[id]} title={direction + labels[id]}
        disabled={adjacent < 0 || adjacent >= order.length}
        onClick={() => {
          const next = [...order];
          [next[index], next[adjacent]] = [next[adjacent], next[index]];
          onChange(next);
        }}><Icon size={16} aria-hidden /></button>;
    })}
  </li>)}</ol>;
}

function RecommendationFields({ fields, choices, selected, select, update, place }: {
  fields: HomeFields; choices: RecommendationChoice[]; selected?: string; select: (id: string) => void;
  update: (fields: Partial<HomeFields>) => void; place: (entry: string) => void;
}) {
  const id = (row: Pick<Recommendation, "sectionId" | "teamId">) => row.sectionId + ":" + row.teamId;
  const choice = choices.find(item => id(item) === selected);
  const rows = fields.recommendations ?? [];
  const current = rows.find(row => id(row) === selected);
  const removed = current?.override === "exclude";
  function changeTier(option: RecommendationChoice, tier: Recommendation["tier"]) {
    const updated = setHomeRecommendationTier(rows, { sectionId: option.sectionId, teamId: option.teamId }, tier, !!option.currentlyRecommended);
    if (updated !== rows) update({ recommendations: updated });
  }
  function edit(option: RecommendationChoice, patch: Partial<Recommendation>, feature = false) {
    const previous = rows.find(row => id(row) === id(option));
    const next: Recommendation = { sectionId: option.sectionId, teamId: option.teamId, ...previous, ...patch };
    if (feature) {
      next.group = "featured";
      if (!next.override || next.override === "exclude") next.override = "include";
    }
    if (previous?.group !== next.group) delete next.position;
    const hasAdjustment = next.override || next.group || next.tier || next.position !== undefined ||
      next.timing !== undefined || next.upgrade !== undefined;
    const revised = hasAdjustment ?
      (previous ? rows.map(row => row === previous ? next : row) : [...rows, next]) : rows.filter(row => row !== previous);
    update({ recommendations: revised });
  }
  return <>
    {choice && <div className="owner-recommendation-target">
      <strong>{choice.boardTitle || choice.title}</strong>
      {removed ? <button type="button" onClick={() => edit(choice, { override: "include" })}>恢复推荐</button>
        : <div className="owner-recommendation-actions">
          <button type="button" onClick={() => place(id(choice))}>调整摆放位置</button>
          <button type="button" className="owner-recommendation-remove"
            onClick={() => edit(choice, { override: "exclude", position: undefined })}>移出本版推荐</button>
        </div>}
    </div>}
    <RecommendationGuidePicker choices={choices} selected={choice} onSelect={option => select(id(option))} />
    {choice && <>
      <fieldset className="owner-recommendation-options">
        <legend>推荐栏位</legend>
        <div className="owner-recommendation-groups">
          <button type="button" aria-pressed={!current?.group} onClick={() => edit(choice, { group: undefined })}>自动分组（按打法）</button>
          <button type="button" aria-pressed={current?.group === "featured"} onClick={() => edit(choice, {}, true)}>独立「推荐」栏位</button>
        </div>
      </fieldset>
      <fieldset className="owner-recommendation-options">
        <legend>强度评级</legend>
        <div className="owner-recommendation-tiers">
          {recommendationTiers.map(tier => <button key={tier} type="button" data-tier={tier} aria-label={tier} aria-pressed={current?.tier === tier}
            onClick={() => changeTier(choice, current?.tier === tier ? undefined : tier)}>
            <span>{tier.replace("-", "–")}</span></button>)}
          <button type="button" aria-pressed={!current?.tier} onClick={() => changeTier(choice, undefined)}>无评级</button>
        </div>
      </fieldset>
      {!removed && <label>本版推荐<select value={current?.override ?? ""} onChange={event => edit(choice, {
        override: (event.target.value || undefined) as Recommendation["override"], position: undefined,
      })}>
        <option value="">自动</option><option value="pin">置顶</option><option value="include">手动补入</option>
      </select></label>}
      <label>进场时机<textarea rows={3} maxLength={240} value={current?.timing ?? ""} placeholder={choice.inheritedTiming}
        onChange={event => edit(choice, { timing: event.target.value || undefined })} />
        <small>{choice.inheritedTiming ? "留空沿用本版推荐原文。" : "留空时不显示进场时机。"}</small></label>
    </>}
  </>;
}

function OwnerDrawer({ label, subtitle, wide, busy, close, children, footer }: {
  label: string; subtitle?: string; wide?: "unlock" | "stage"; busy: boolean; close: () => void; children: ReactNode; footer: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className={subtitle ? "owner-page-drawer owner-announcement-drawer" : "owner-page-drawer"}
    data-guide-panel={wide}
    aria-labelledby={heading} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><div><h2 id={heading}>{label}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" aria-label="关闭编辑面板" disabled={busy} onClick={close}><X size={20} aria-hidden /></button></header>
    <div className="owner-page-fields" inert={busy}>{children}</div>
    {footer && <footer>{footer}</footer>}
  </dialog>;
}

const blockNames: Record<string, string> = { ...homeBlocks, ...guideBlocks };

function fieldLabel(name: string, guide: boolean) {
  return name === "blocks" ? (guide ? "当前棋盘 · 区块顺序" : "首页区块顺序")
    : fieldNames[name] ?? announcementFieldNames[name as keyof AnnouncementFields] ?? name;
}

function rowDescription(row: Recommendation) {
  const placement = row.position ? "组内第 " + row.position + " 位" : "";
  const action = row.override && { pin: "置顶", include: "补入推荐", exclude: "撤下推荐" }[row.override];
  return [row.group === "featured" ? "独立「推荐」" : recommendationGroups.find(group => group.id === row.group)?.label, action, placement,
    row.timing !== undefined && "时机：" + (row.timing || "已隐藏"),
    row.upgrade !== undefined && "升等：" + (row.upgrade || "已隐藏")]
    .filter(Boolean).join(" · ") || "自动";
}

export type TierMove = {
  /** sizes counts the other comps in each group, so `sizes[group]` is the index that appends. */
  group: TierPlacementGroup; position: number; sizes: Record<TierPlacementGroup, number>; moved: boolean;
  move: (group: TierPlacementGroup, index: number) => void; reset: () => void;
};

function tierPlacementLines(value: object, choices: RecommendationChoice[], names?: Record<string, string>) {
  return Object.entries(value as Record<string, TierPlacement>).map(([id, placement]) => {
    const choice = choices.find(entry => entry.teamId === id);
    return (names?.[id] || choice?.boardTitle || choice?.title || "阵容") + " · " + tierPlacementText(placement);
  });
}

function explainValue(name: string, value: unknown, choices: RecommendationChoice[], section?: Section, names?: Record<string, string>) {
  if (name === "tierPlacements" && value && typeof value === "object")
    return tierPlacementLines(value, choices, names).join("\n") || "按数据自动分档";
  if (name === "primaryTeamId") {
    if (!value) return "按默认规则选择";
    const board = section && sectionTeams(section).find(team => team.id === value);
    return board ? guideBoardName(board) : "原主线棋盘";
  }
  if (name === "unlockExample") {
    const example = value as GuideFields["unlockExample"];
    return example ? [example.title, ...example.lineups.map(row => row.label + " · " + row.unitIds.join("、"))].join("\n") : "无解锁示例";
  }
  if (name === "stageBoards") {
    const boards = value as GuideFields["stageBoards"];
    return boards?.map(board => `${board.name} · ${board.population} 级 · ${board.stats ? "每日战绩已选" : "每日战绩关闭"}\n` +
      board.pieces.map(piece => `${piece.unitId} (${piece.position + 1} 格, ${piece.stars} 星${piece.items.length ? " · " + piece.items.join("、") : ""})`).join("、")
    ).join("\n") || "无过渡盘";
  }
  if (name === "highlights" && Array.isArray(value)) return value
    .filter(row => row.text?.trim()).map(row => [row.label, row.text].filter(Boolean).join("：")).join("\n") || "已清空";
  if (name === "environment" && Array.isArray(value)) return value.filter(line => line.trim()).join("\n") || "已清空";
  if (name === "lineupNotes" && value && typeof value === "object") return Object.values(value)
    .filter(Boolean).join("\n") || "已清空";
  if (name === "blocks" && Array.isArray(value)) return value.map(id => blockNames[id]).join(" → ");
  if ((name === "cardNotes" || name === "tierConditions") && value && typeof value === "object") return Object.entries(value)
    .map(([id, note]) => {
      const choice = choices.find(entry => entry.teamId === id);
      const label = typeof note === "string" ? note : note.label;
      return (choice?.boardTitle || choice?.title || "棋盘") + " · " + (label || "已隐藏");
    }).join("\n") || (name === "tierConditions" ? "使用默认标记" : "恢复原文");
  if (name === "recommendations" && Array.isArray(value)) return value.map((row: Recommendation) => {
    const choice = choices.find(c => c.teamId === row.teamId);
    return [choice?.boardTitle || choice?.title || "已归档棋盘", rowDescription(row), row.tier && "评级 " + row.tier]
      .filter(Boolean).join(" · ");
  }).join("\n") || "自动推荐";
  return String(value ?? "") || "空白";
}

function TierMoveFields({ move }: { move: TierMove }) {
  const { group, position, sizes } = move;
  // A comp joining another tier can take any slot up to one past that tier's last comp.
  const slots = group === "unranked" ? 0 : sizes[group] + 1;
  return <div className="owner-tier-move">
    <label>所在梯队<select value={group} onChange={event => {
      const next = event.target.value as TierPlacementGroup;
      move.move(next, next === "unranked" ? 0 : sizes[next]);
    }}>
      {tierPlacementGroups.map(id => <option key={id} value={id}>{tierPlacementLabels[id]}</option>)}
    </select></label>
    {group !== "unranked" && <label>排位<select value={position} onChange={event => move.move(group, Number(event.target.value) - 1)}>
      {Array.from({ length: slots }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 位</option>)}
    </select></label>}
    {move.moved && <button type="button" className="owner-tier-reset" onClick={move.reset}>恢复自动分档</button>}
  </div>;
}

function ConflictFields({ conflicts, guide, choices, names, resolve, close }: {
  conflicts: { name: string; local: unknown; cloud: unknown }[]; guide: boolean; choices: RecommendationChoice[]; names?: Record<string, string>;
  resolve: (cloud: Set<string>) => void; close: () => void;
}) {
  const [picks, setPicks] = useState<Record<string, string>>({});
  return <div className="owner-conflict-review">
    <p>两边都改了以下内容。为每项选一个版本，其余修改已合并。</p>
    {conflicts.map(({ name, local, cloud }) => <fieldset key={name}><legend>{fieldLabel(name, guide)}</legend>
      {([["local", "此标签页", local], ["cloud", "云端最新版", cloud]] as const).map(([id, title, value]) =>
        <label key={id}><input type="radio" name={"compare-" + name} checked={picks[name] === id}
          onChange={() => setPicks({ ...picks, [name]: id })} /><span><strong>{title}</strong><span>{explainValue(name, value, choices, undefined, names)}</span></span></label>)}
    </fieldset>)}
    <div className="owner-compare-actions"><button type="button" onClick={close}>稍后处理</button>
      <button type="button" className="owner-page-primary" disabled={conflicts.some(f => !picks[f.name])}
        onClick={() => resolve(new Set(Object.keys(picks).filter(key => picks[key] === "cloud")))}>应用选择</button></div>
  </div>;
}

function PagePublishChanges({ published, working, section, impactLabels }: {
  published: Fields; working: Fields; section?: Section; impactLabels?: Record<string, string>;
}) {
  const changes: [string, string, string][] = [];
  for (const name of changedFields(published, working) as string[]) {
    if (name === "lineupNotes" && "lineupNotes" in working && "lineupNotes" in published) {
      const before = published.lineupNotes, after = working.lineupNotes;
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (before[id] !== after[id]) changes.push([impactLabels?.[id] ?? "阵容点评", before[id] || "空白", after[id] || "已清空"]);
      }
    } else {
      const text = (fields: Fields) => explainValue(name, fields[name as keyof Fields], [], section);
      changes.push([fieldLabel(name, !!section), text(published), text(working)]);
    }
  }
  return <dl className="owner-publish-diff owner-page-comparison">{changes.map(([title, before, after], index) =>
    <div key={index}><dt>{title}</dt>
      <dd><small>当前公开版</small><span>{before}</span></dd>
      <dd><small>本次发布</small><span>{after}</span></dd>
    </div>)}</dl>;
}

function PublishChanges({ published, working, scope, choices, project, tierItems, tierNames, section }: {
  published: Fields; working: Fields; scope: string; choices: RecommendationChoice[]; project?: ProjectPlacements; tierItems?: Item[];
  tierNames?: Record<string, string>; section?: Section;
}) {
  const guide = "boardTitle" in working;
  const names = changedFields(published, working) as string[];
  const changes: [string, string][] = [];
  for (const name of names) {
    if (name === "cardNotes" || name === "tierConditions") {
      const before = (published as HomeFields)[name] ?? {};
      const after = (working as HomeFields)[name] ?? {};
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (JSON.stringify(before[id]) === JSON.stringify(after[id])) continue;
        const board = choices.find(choice => choice.teamId === id);
        if (name === "tierConditions") {
          const { label, itemId } = tierConditionForBoard(id, after);
          const item = itemId ? tierItems?.find(item => item.id === itemId) : undefined;
          changes.push([board?.boardTitle || board?.title || "梯队条件",
            "条件 · " + (label.trim() || "已隐藏") + (item ? " · 图标 " + item.name : "")]);
        } else {
          const detail = after[id] === undefined ? "恢复原文" : String(after[id]) || "已隐藏";
          changes.push([board?.boardTitle || board?.title || "攻略卡片短评", detail]);
        }
      }
    } else if (name === "tierPlacements") {
      const before = (published as HomeFields).tierPlacements ?? {};
      const after = (working as HomeFields).tierPlacements ?? {};
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (JSON.stringify(before[id]) === JSON.stringify(after[id])) continue;
        const board = choices.find(choice => choice.teamId === id);
        changes.push([tierNames?.[id] || board?.boardTitle || board?.title || "梯队排位", "排位 · " + tierPlacementText(after[id])]);
      }
    } else if (name === "recommendations") {
      const before = (published as HomeFields).recommendations ?? [];
      const after = (working as HomeFields).recommendations ?? [];
      const positions = (rows: typeof before) => {
        const slots = project?.(rows) ?? [];
        return new Map(recommendationGroups.flatMap(group => slots.filter(slot => slot.group === group.id)
          .map((slot, i) => [slot.teamId, { title: slot.title, group: group.label, position: i + 1 }] as const)));
      };
      const previous = positions(before);
      const updated = positions(after);
      const reported = new Set<string>();
      for (const id of new Set([...after, ...before].map(row => row.teamId))) {
        const old = before.find(row => row.teamId === id);
        const next = after.find(row => row.teamId === id);
        if (JSON.stringify(old) === JSON.stringify(next)) continue;
        const board = choices.find(c => c.teamId === id);
        const start = previous.get(id), end = updated.get(id);
        let detail = next ? rowDescription(next) : "恢复自动推荐";
        if (end && next?.position && (old?.position !== next.position || old?.override !== next.override || start?.group !== end.group)) {
          const placement = start && start.group === end.group && start.position !== end.position
            ? `从第 ${start.position} 位移到第 ${end.position} 位`
            : `${start ? "固定在" : "加入"}第 ${end.position} 位`;
          detail = end.group + " · " + placement;
          if (next.timing !== old?.timing) detail += " · " + (next.timing === undefined ? "恢复默认进场时机" : next.timing || "隐藏进场时机");
          if (next.upgrade !== old?.upgrade) detail += " · " + (next.upgrade === undefined ? "恢复默认升等" : next.upgrade || "隐藏升等");
        } else if (start && end && start.group !== end.group) {
          detail = "从" + start.group + "移到" + end.group + " · " + detail;
        }
        if (next?.tier !== old?.tier) detail += " · " + (next?.tier ? "评级 " + next.tier : "取消评级");
        changes.push([board?.boardTitle || board?.title || "已归档棋盘", detail]);
        reported.add(id);
      }
      for (const [id, old] of previous) if (!updated.has(id) && !reported.has(id)) {
        changes.push([old.title, old.group + " · 移出本版推荐"]);
      }
      if (!changes.length) changes.push(["本版推荐", "更新推荐顺序"]);
    } else changes.push([fieldLabel(name, guide), explainValue(name, working[name as keyof Fields], choices, section)]);
  }
  return <><p className="owner-review-scope">{scope}</p>
    <dl className="owner-publish-diff">{changes.map(([title, detail], i) => <div key={i}><dt>{title}</dt><dd>{detail}</dd></div>)}</dl>
    </>;
}

export function OwnerPageDrawer({ editor, ...props }: ({ editor: Editor<GuideFields>; kind: "guide"; scope: string; section: Section; board: Team; data: Season } |
  { editor: Editor<HomeFields>; kind: "home"; scope: string; choices: RecommendationChoice[]; project: ProjectPlacements;
    onPlaced: (teamId: string) => void; tierConditionName?: string; tierItems: Item[]; tierMove?: TierMove;
    tierNames?: Record<string, string> } |
  { editor: Editor<AnnouncementFields>; kind: "announcement"; scope: string; impactLabels: Record<string, string> })) {
  const highlightForm = "owner-announcement-highlights";
  const canPublish = useCan("publish");
  const canRestore = useCan("draft:write");
  const panel = editor.active;
  const reviewForm = "owner-page-publish-review";
  if (!panel || !editor.working) return null;
  const issues = panel.kind === "review" && props.kind === "guide" && editor.published
    ? guideOverlayIssues(props.section, editor.published as GuideFields, editor.working as GuideFields, props.data) : [];
  const warnings = [...new Set(issues.filter(issue => issue.severity === "warning").map(issue => issue.message))];
  const errors = issues.filter(issue => issue.severity === "error");
  let body: ReactNode;
  if (panel.kind === "discard") {
    body = <p>{editor.hasCloudDraft ? "将恢复到上次保存的云端草稿。" : "将恢复到当前公开版。"}</p>;
  } else if (panel.kind === "compare") {
    body = <ConflictFields conflicts={editor.conflicts ?? []} guide={props.kind === "guide"} choices={props.kind === "home" ? props.choices : []}
      names={props.kind === "home" ? props.tierNames : undefined}
      resolve={editor.resolveConflict} close={editor.close} />;
  } else if (panel.kind === "review" && editor.published) {
    body = <>{props.kind === "home"
      ? <PublishChanges published={editor.published} working={editor.working} scope={props.scope} choices={props.choices}
        project={props.project} tierItems={props.tierItems} tierNames={props.tierNames} />
      : <PagePublishChanges published={editor.published} working={editor.working} section={props.kind === "guide" ? props.section : undefined}
        impactLabels={props.kind === "announcement" ? props.impactLabels : undefined} />}
      <form id={reviewForm} onSubmit={event => {
        event.preventDefault();
        if (!errors.length) void editor.persist(true, props.kind === "guide" ? warnings : undefined);
      }}>
        {!!errors.length && <ul className="owner-guide-issues" role="alert">{errors.map(({ message }, index) =>
          <li key={index} data-severity="error">{message}</li>)}</ul>}
        {!!warnings.length && <fieldset className="owner-guide-confirm">
          <legend>逐条确认发布提示</legend>
          {warnings.map(message => <label key={message} className="owner-guide-check">
            <input type="checkbox" required />{message}
          </label>)}
        </fieldset>}
      </form>
    </>;
  } else if (props.kind === "announcement") {
    const fields = editor.working as AnnouncementFields;
    const change = editor.change as (fields: Partial<AnnouncementFields>) => void;
    if (panel.kind === "announcementTitle") body = <label>标题<input required maxLength={120} value={fields.announcementTitle}
      onChange={event => change({ announcementTitle: event.target.value })} /></label>;
    if (panel.kind === "highlights") body = <AnnouncementHighlightFields id={highlightForm} rows={fields.highlights}
      onChange={highlights => change({ highlights })} />;
    if (panel.kind === "environment") body = <label>观察正文<textarea rows={7} value={fields.environment.join("\n")}
      onChange={event => change({ environment: event.target.value.split("\n") })} /></label>;
    if (panel.kind === "lineup") body = <>
      <label>阵容观察正文<textarea rows={4} maxLength={1800} value={fields.lineupIntro}
        onChange={event => change({ lineupIntro: event.target.value })} /></label>
      {Object.entries(props.impactLabels).map(([id, label]) => <label key={id}>{label}
        <textarea rows={3} maxLength={1200} value={fields.lineupNotes[id] ?? ""}
          onChange={event => change({ lineupNotes: { ...fields.lineupNotes, [id]: event.target.value } })} />
      </label>)}
    </>;
  } else if (props.kind === "guide") {
    const fields = editor.working as GuideFields;
    const change = editor.change as (fields: Partial<GuideFields>) => void;
    if (panel.kind === "identity") body = <label>攻略名称<input required maxLength={120} value={fields.title} onChange={event => change({ title: event.target.value })} /></label>;
    if (panel.kind === "board") body = <label>棋盘名称<input required maxLength={120} value={fields.boardTitle} onChange={event => change({ boardTitle: event.target.value })} /></label>;
    if (panel.kind === "copy") body = <>
      <label>当前棋盘的运营<textarea rows={7} maxLength={6000} value={fields.notes} onChange={event => change({ notes: event.target.value })} /></label>
      <label>全攻略进场说明<textarea rows={4} maxLength={1800} value={fields.opening} onChange={event => change({ opening: event.target.value })} /></label>
    </>;
    if (panel.kind === "layout") body = <OrderFields order={fields.blocks ?? [...guideContentBlocks]} labels={guideBlocks}
      onChange={blocks => change({ blocks: blocks as GuideFields["blocks"] })} />;
    if (panel.kind === "unlockExample" && canPublish) body = <OwnerGuideUnlockFields value={fields.unlockExample}
      units={props.data.units} pending={editor.guideOverlayConflicts?.unlockExample} change={unlockExample => change({ unlockExample })} />;
    if (panel.kind === "stageBoards" && canPublish) body = <OwnerGuideStageFields rows={fields.stageBoards ?? []}
      repositoryIds={editor.guideStageRepositoryIds ?? []} parent={props.board} section={props.section} data={props.data}
      startNew={panel.entry === "new"} pending={editor.guideOverlayConflicts?.stageBoards} change={stageBoards => change({ stageBoards })} />;
  } else {
    const fields = editor.working as HomeFields;
    const change = editor.change as (fields: Partial<HomeFields>) => void;
    if (panel.kind === "tierCondition" && panel.entry) {
      const teamId = panel.entry;
      const condition = tierConditionForBoard(teamId, fields.tierConditions);
      const item = props.tierItems.find(item => item.id === condition.itemId);
      const setCondition = (label: string, itemId?: string) => {
        const tierConditions = { ...fields.tierConditions };
        const base = tierConditionForBoard(teamId);
        const next = { label, itemId: label.trim() ? itemId : undefined };
        if (next.label === base.label && next.itemId === base.itemId) delete tierConditions[teamId];
        else tierConditions[teamId] = next;
        change({ tierConditions });
      };
      const move = props.tierMove;
      body = <>
        {move && <TierMoveFields move={move} />}
        <label>条件标记<input maxLength={tierConditionMaxLength} value={condition.label}
          placeholder="如 K/DA 转，留空隐藏" onChange={event => setCondition(event.target.value, condition.itemId)} /></label>
        <label><span>装备图标{item && <ItemIcon key={item.id} item={item} size={22} />}</span>
          <select value={item?.id ?? ""} onChange={event => {
            const next = props.tierItems.find(item => item.id === event.target.value);
            setCondition(condition.label || next?.name.slice(0, tierConditionMaxLength) || "", next?.id);
          }}>
            <option value="">仅显示文字</option>
            {props.tierItems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </>;
    }
    if (panel.kind === "intro") body = <>
      <label>标题<input maxLength={120} value={fields.introTitle} onChange={event => change({ introTitle: event.target.value })} /></label>
      <label>首页介绍<textarea rows={6} maxLength={1800} value={fields.intro} onChange={event => change({ intro: event.target.value })} /></label>
    </>;
    if (panel.kind === "recommendations") body = <>
      <RecommendationFields fields={fields} choices={props.choices} selected={panel.entry} select={entry => editor.open(panel.kind, entry)}
        update={change} place={entry => editor.open("addRecommendation", entry)} />
      <RecommendationHistory history={editor.previousRecommendations} choices={props.choices} rows={fields.recommendations ?? []}
        disabled={editor.busy || editor.conflict} onChange={recommendations => change({ recommendations })} />
    </>;
    if (panel.kind === "addRecommendation") body = <RecommendationPlacement choices={props.choices} rows={fields.recommendations ?? []}
      initialTeam={props.choices.find(choice => choice.sectionId + ":" + choice.teamId === panel.entry)?.teamId} project={props.project}
      close={editor.close} apply={(recommendations, teamId) => { change({ recommendations }); editor.close(); props.onPlaced(teamId); }} />;
    if (panel.kind === "layout") body = <OrderFields order={fields.blocks ?? [...homeContentBlocks]} labels={homeBlocks}
      onChange={blocks => change({ blocks: blocks as HomeFields["blocks"] })} />;
  }
  const heading = panel.kind === "addRecommendation"
    ? panel.entry ? "调整摆放位置" : headings[panel.kind]
    : headings[panel.kind];
  const subtitle = props.kind !== "home" ? props.scope : panel.kind === "tierCondition" ? props.tierConditionName : undefined;
  const fieldPanel = !["discard", "review", "addRecommendation", "compare", "history"].includes(panel.kind);
  const missingTitle = "announcementTitle" in editor.working ? !editor.working.announcementTitle.trim() && "请填写公告标题"
    : "boardTitle" in editor.working && ((!editor.working.title.trim() && "请填写攻略名称") ||
      (!editor.working.boardTitle.trim() && "请填写棋盘名称"));
  const showFeedback = fieldPanel || panel.kind === "review" || panel.kind === "history";
  const feedback = showFeedback && <>
    <small className="owner-drawer-status" role="status">{draftStatus(editor)}</small>
    {(missingTitle || editor.error) && <span className="owner-page-error" role="alert">{missingTitle || editor.error}</span>}
  </>;
  let actions: ReactNode;
  if (editor.conflict && panel.kind !== "compare") {
    actions = <button type="button" disabled={editor.busy} className="owner-page-primary"
      onClick={() => void editor.compareLatest()}>读取最新版并比较</button>;
  } else if (panel.kind === "discard") {
    actions = <>
      <button type="button" onClick={editor.close}>返回</button>
      <button type="button" onClick={editor.discardLocal}>确认放弃</button>
    </>;
  } else if (panel.kind === "review") {
    actions = <>
      <button type="button" disabled={editor.busy} onClick={editor.close}>返回</button>
      {canPublish && <button type="submit" form={reviewForm} className="owner-page-primary"
        disabled={editor.busy || !!missingTitle || !!errors.length}>发布到公开站</button>}
    </>;
  } else if (fieldPanel) {
    actions = <>
      {props.kind === "announcement" && panel.kind === "highlights" && <button type="submit" form={highlightForm} className="owner-highlight-add"
        disabled={editor.busy || (editor.working as AnnouncementFields).highlights.length >= 32}><Plus size={16} aria-hidden />添加一条</button>}
      {editor.panelChanged && <button type="button" className="owner-discard" onClick={editor.discardPanel} disabled={editor.busy}>撤销本次</button>}
      {props.kind === "home" && <button type="button" disabled={editor.busy} onClick={editor.close}>收起</button>}
      <button type="button" className="owner-page-primary" disabled={!editor.unsaved || editor.busy || !!missingTitle}
        onClick={() => void editor.persist(false)}>保存草稿</button>
    </>;
  }
  return <OwnerDrawer key={panel.key + panel.kind} label={heading} subtitle={subtitle} busy={editor.busy}
    wide={panel.kind === "stageBoards" ? "stage" : panel.kind === "unlockExample" ? "unlock" : undefined} close={editor.close}
    footer={(feedback || actions) && <>{feedback}{actions}</>}>
    {editor.savedFields && editor.revision !== undefined && panel.kind !== "discard" && panel.kind !== "compare" && panel.kind !== "addRecommendation" &&
      <ContentHistoryPanel url={editor.historyUrl} version={editor.revision} fields={editor.savedFields}
        initiallyOpen={panel.kind === "history"} busy={editor.busy} onRestore={canRestore ? editor.restore : undefined}
        blocked={editor.conflict ? "请先读取最新版" : editor.unsaved ? "请先保存或放弃未保存的修改" : undefined}
        label={name => props.kind === "announcement" && name in announcementFieldNames
          ? announcementFieldNames[name as keyof AnnouncementFields] : fieldLabel(name, props.kind === "guide")}
        format={(name, value) => name === "lineupNotes" && props.kind === "announcement" && value && typeof value === "object"
          ? Object.entries(value).filter(([, note]) => note).map(([id, note]) => (props.impactLabels[id] ?? "阵容") + " · " + note).join("\n") || "空白"
          : explainValue(name, value, props.kind === "home" ? props.choices : [], props.kind === "guide" ? props.section : undefined,
            props.kind === "home" ? props.tierNames : undefined)} />}
    <Suspense fallback={<small role="status">正在载入编辑面板…</small>}>{body}</Suspense>
  </OwnerDrawer>;
}
