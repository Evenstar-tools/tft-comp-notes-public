"use client";

import { ChevronDown, ChevronUp, LayoutList, Pencil, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RecommendationPlacement, type ProjectPlacements, type RecommendationChoice } from "./RecommendationPlacement";
import { guideContentBlocks, homeContentBlocks, type GuideFields, type HomeFields, type OwnerContentTarget } from "@/domain/owner-content";
import { recommendationTiers } from "@/domain/patch-recommendations";
import { RecommendationGuidePicker } from "./RecommendationGuidePicker";
import { RequestError, request } from "./api";
import { changedFields, fieldNames, readRecovery, reconcilePage, storeRecovery, type FieldConflict, type PageFields, type PageSnapshot } from "./owner-page-recovery";
import currentPatch from "@/data/current-patch.json";
import { recommendationGroups } from "@/domain/guide-family-stats";
import "./owner-page-editor.css";

type Fields = PageFields;
type RecordState<T extends Fields> = PageSnapshot<T> & { working: T; conflicts?: FieldConflict<T>[]; stale?: boolean };
type Panel = "identity" | "board" | "copy" | "layout" | "intro" | "cardNote" | "recommendations" | "addRecommendation" | "review" | "compare" | "discard";
type Recommendation = NonNullable<HomeFields["recommendations"]>[number];

const guideBlocks = { equipment: "核心配装", body: "节奏与解锁要点", conditions: "定阵条件", stats: "对局表现" } as const;
const homeBlocks = { intro: "首页介绍", recommendations: "本版推荐" } as const;
const headings = {
  identity: "攻略名称", board: "棋盘名称", copy: "攻略文案", layout: "区块顺序",
  intro: "首页介绍", cardNote: "攻略卡片短评", recommendations: "本版推荐", addRecommendation: "添加阵容", review: "确认发布", compare: "比较草稿版本", discard: "放弃此页未存修改？",
};

function targetKey(target?: OwnerContentTarget) {
  return !target ? "" : "home" in target ? "home" : target.sectionId + ":" + target.teamId;
}

function markEditingInUrl(enabled: boolean) {
  const url = new URL(location.href);
  if (enabled) url.searchParams.set("ownerEdit", "1");
  else url.searchParams.delete("ownerEdit");
  window.history.replaceState(window.history.state, "", url);
}

export function useOwnerPageEditor<T extends Fields>(target?: OwnerContentTarget) {
  const router = useRouter();
  const key = targetKey(target);
  const cacheKey = "tftnotes:owner-page:" + currentPatch.build + ":" + key;
  const query = !target ? "" : "home" in target ? "home=1" : new URLSearchParams({ section: target.sectionId, team: target.teamId }).toString();
  const [mode, setMode] = useState<"read" | "edit" | "preview">("read");
  const [records, setRecords] = useState<Record<string, RecordState<T>>>({});
  const [panel, setPanel] = useState<{ key: string; kind: Panel; entry?: string }>();
  const [feedback, setFeedback] = useState<{ key: string; error?: string; status?: string }>();
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const panelStart = useRef<T | undefined>(undefined);
  const saving = useRef(false);
  const enabled = mode !== "read" && !!key;
  const editing = mode === "edit" && !!key;
  const record = records[key];
  const needsLoad = enabled && !record;
  const localError = feedback?.key === key ? feedback.error : undefined;
  const localStatus = feedback?.key === key ? feedback.status : undefined;
  const active = enabled && panel?.key === key ? panel : undefined;

  useEffect(() => {
    if (key && new URLSearchParams(location.search).get("ownerEdit") === "1") setMode("edit");
  }, [key]);

  useEffect(() => {
    if (!needsLoad) return;
    const controller = new AbortController();
    request<PageSnapshot<T>>("/api/owner/content?" + query, { signal: controller.signal, cache: "no-store" })
      .then(result => {
        if (controller.signal.aborted) return;
        const saved = readRecovery<T>(cacheKey);
        const next = saved ? reconcilePage(saved, result) : { ...result, working: result.draft ?? result.published };
        setRecords(previous => ({ ...previous, [key]: next }));
        if (saved) setFeedback({ key, status: "已找回此标签页的修改" });
      })
      .catch(error => {
        if (!controller.signal.aborted) setFeedback({ key, error: error.message });
      });
    return () => controller.abort();
  }, [key, cacheKey, needsLoad, query, retry]);

  function open(kind: Panel, entry?: string) {
    if (!enabled || busy || (!editing && kind !== "review" && kind !== "compare")) return;
    if (active?.kind !== kind) panelStart.current = record?.working;
    setPanel({ key, kind: record?.conflicts?.length ? "compare" : kind, entry });
  }

  function remember(current: PageSnapshot<T>, working: T) {
    const base = current.draft ?? current.published;
    const saved = changedFields(base, working).length ? { revision: current.revision, base, working } : undefined;
    return storeRecovery(cacheKey, saved);
  }

  function replaceWorking(working?: T) {
    if (!record || !working || busy || record.conflicts?.length) return;
    const kept = remember(record, working);
    setRecords(previous => ({ ...previous, [key]: { ...record, working } }));
    setFeedback(kept ? undefined : { key, error: "浏览器暂时无法留存输入，请在离开前保存草稿。" });
  }

  function change(fields: Partial<T>) {
    if (record) replaceWorking({ ...record.working, ...fields });
  }

  async function compareLatest() {
    if (!record || saving.current) return;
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
    if (!record?.conflicts?.length) return;
    const working = { ...record.working };
    for (const field of record.conflicts) if (useCloud.has(String(field.name))) working[field.name] = field.cloud;
    remember(record, working);
    setRecords(previous => ({ ...previous, [key]: { ...record, working, conflicts: undefined } }));
    setPanel(undefined);
    setFeedback({ key, status: "已应用比较结果" });
  }

  async function persist(publish: boolean) {
    if (!target || !record || record.stale || record.conflicts?.length || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await request<PageSnapshot<T>>("/api/owner/content", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, revision: record.revision, fields: record.working, publish }),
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

  const working = record?.working;
  const changed = Boolean(record && changedFields(record.published, record.working).length);
  const unsaved = Boolean(record && changedFields(record.draft ?? record.published, record.working).length);
  const previewFields = mode === "preview" && record && key ? Object.fromEntries(Object.keys(record.working).flatMap(field => {
    const name = field as keyof T;
    return JSON.stringify(record.published[name]) === JSON.stringify(record.working[name]) ? [] : [[field, record.working[name]]];
  })) as Partial<T> : undefined;
  return {
    available: !!key, enabled, editing, previewing: mode === "preview" && !!key, active, working, published: record?.published, changed, unsaved,
    previewFields, authoringMode: mode === "edit",
    busy, error: localError, status: localStatus, open, change, persist, compareLatest, resolveConflict,
    hasCloudDraft: !!record?.draft, conflict: !!record?.stale || !!record?.conflicts?.length, conflicts: record?.conflicts,
    previousRecommendations: record?.previousRecommendations,
    discardPanel: () => { replaceWorking(panelStart.current); setPanel(undefined); },
    discardLocal: () => { replaceWorking(record?.draft ?? record?.published); setPanel(undefined); },
    panelChanged: !!(record && panelStart.current && changedFields(record.working, panelStart.current).length),
    retry: () => { setFeedback(undefined); setRetry(value => value + 1); },
    close: () => setPanel(undefined),
    toggle: () => { markEditingInUrl(!enabled); setMode(enabled ? "read" : "edit"); setPanel(undefined); },
    viewPublished: () => {
      markEditingInUrl(false);
      setPanel(undefined); setMode("read"); router.refresh();
    },
    preview: () => { setMode(mode === "preview" ? "edit" : "preview"); setPanel(undefined); },
  };
}

type Editor<T extends Fields> = ReturnType<typeof useOwnerPageEditor<T>>;

export function OwnerEditFlag<T extends Fields>({ editor }: { editor: Editor<T> }) {
  if (!editor.available) return null;
  const label = editor.enabled ? "退出编辑" : "编辑本页";
  return <button type="button" className="owner-page-flag" title={label}
    aria-pressed={editor.enabled} disabled={editor.busy} onClick={editor.toggle}>
    {editor.enabled ? <X size={15} aria-hidden /> : <Pencil size={15} aria-hidden />}<span>{label}</span>
  </button>;
}

export function OwnerInlineEdit({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="owner-page-pencil" title={label} aria-label={label} onClick={onClick}>
    <Pencil size={15} aria-hidden />
  </button>;
}

export function OwnerEditBar<T extends Fields>({ editor, onAddRecommendation }: {
  editor: Editor<T>; onAddRecommendation?: () => void;
}) {
  if (!editor.enabled) return null;
  return <div className="owner-page-bar" aria-label="页面编辑操作">
    <span role="status">{editor.previewing ? "草稿预览" : editor.status ?? (editor.unsaved ? "仅在此标签页" : editor.hasCloudDraft ? "云端草稿 · 待发布" : "编辑模式")}</span>
    {editor.error && <span role="alert" className="owner-page-error">{editor.error}</span>}
    {!editor.working && editor.error && <button type="button" onClick={editor.retry}>重试</button>}
    {editor.conflict && <button type="button" disabled={editor.busy} onClick={() => void editor.compareLatest()}>读取最新版并比较</button>}
    {editor.status === "已发布" && <button type="button" onClick={editor.viewPublished}>查看公开页面</button>}
    {editor.editing && <div className="owner-bar-actions">
      {onAddRecommendation && <>
        <button type="button" className="owner-add-recommendation" disabled={!editor.working || editor.busy}
          onClick={onAddRecommendation}><Plus size={16} aria-hidden />添加阵容</button>
        <button type="button" disabled={!editor.working || editor.busy} onClick={() => editor.open("recommendations")}>管理推荐</button>
      </>}
      <button type="button" className="owner-page-layout" title="区块顺序"
        disabled={!editor.working || editor.conflict || editor.busy} onClick={() => editor.open("layout")}><LayoutList size={16} aria-hidden />区块顺序</button>
    </div>}
    <div className="owner-bar-actions">
      <button type="button" disabled={!editor.working || editor.busy} onClick={editor.preview}>{editor.previewing ? "返回编辑" : "预览草稿"}</button>
      {editor.editing && <button type="button" disabled={!editor.unsaved || editor.busy || editor.conflict} onClick={() => void editor.persist(false)}>保存草稿</button>}
      <button type="button" className="owner-page-primary" disabled={!editor.changed || editor.busy || editor.conflict} onClick={() => editor.open("review")}>发布</button>
    </div>
    {editor.editing && editor.unsaved && !editor.conflict && <button type="button" className="owner-bar-discard" disabled={editor.busy} onClick={() => editor.open("discard")}>放弃未存修改</button>}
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
  function edit(option: RecommendationChoice, patch: Partial<Recommendation>, feature = false) {
    const previous = rows.find(row => id(row) === id(option));
    const next: Recommendation = { sectionId: option.sectionId, teamId: option.teamId, ...previous, ...patch };
    if (feature) {
      next.group = "featured";
      if (!next.override || next.override === "exclude") next.override = "include";
    }
    if (previous?.group !== next.group) delete next.position;
    const revised = next.override || next.timing !== undefined || next.upgrade !== undefined || next.group || next.tier || next.position !== undefined ?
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
    {choice && !removed && <fieldset className="owner-recommendation-options owner-recommendation-copy">
      <legend>推荐卡文案</legend>
      <label>进场时机<textarea rows={2} maxLength={240} value={current?.timing ?? choice.inheritedTiming ?? ""}
        placeholder="留空隐藏" onChange={event => edit(choice, { timing: event.target.value })} /></label>
      <label>升等<textarea rows={2} maxLength={240} value={current?.upgrade ?? choice.inheritedUpgrade ?? ""}
        placeholder="留空隐藏" onChange={event => edit(choice, { upgrade: event.target.value })} /></label>
      {((choice.inheritedTiming && current?.timing !== undefined && current.timing !== choice.inheritedTiming) ||
        (choice.inheritedUpgrade && current?.upgrade !== undefined && current.upgrade !== choice.inheritedUpgrade)) &&
        <button type="button" onClick={() => edit(choice, { timing: undefined, upgrade: undefined })}>恢复默认文案</button>}
    </fieldset>}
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
            onClick={() => edit(choice, { tier: current?.tier === tier ? undefined : tier })}><span>{tier.replace("-", "–")}</span></button>)}
          <button type="button" aria-pressed={!current?.tier} onClick={() => edit(choice, { tier: undefined })}>无评级</button>
        </div>
      </fieldset>
      {!removed && <label>本版推荐<select value={current?.override ?? ""} onChange={event => edit(choice, {
        override: (event.target.value || undefined) as Recommendation["override"], position: undefined,
      })}>
        <option value="">自动</option><option value="pin">置顶</option><option value="include">手动补入</option>
      </select></label>}
    </>}
  </>;
}

function OwnerDrawer({ label, close, children, footer }: { label: string; close: () => void; children: ReactNode; footer: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="owner-page-drawer" aria-labelledby={heading} onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2 id={heading}>{label}</h2><button type="button" aria-label="关闭编辑面板" onClick={close}><X size={20} aria-hidden /></button></header>
    <div className="owner-page-fields">{children}</div>
    {footer && <footer>{footer}</footer>}
  </dialog>;
}

const blockNames: Record<string, string> = { ...homeBlocks, ...guideBlocks };

function fieldLabel(name: string, guide: boolean) {
  return name === "blocks" ? (guide ? "当前棋盘 · 区块顺序" : "首页区块顺序") : fieldNames[name] ?? name;
}

function rowDescription(row: Recommendation) {
  const placement = row.position ? "组内第 " + row.position + " 位" : "";
  const action = row.override && { pin: "置顶", include: "补入推荐", exclude: "撤下推荐" }[row.override];
  return [row.group === "featured" ? "独立「推荐」" : recommendationGroups.find(group => group.id === row.group)?.label, action, placement]
    .filter(Boolean).join(" · ") || "自动";
}

function explainValue(name: string, value: unknown, choices: RecommendationChoice[], cardTitles?: ReadonlyMap<string, string>) {
  if (name === "blocks" && Array.isArray(value)) return value.map(id => blockNames[id]).join(" → ");
  if (name === "recommendations" && Array.isArray(value)) return value.map((row: Recommendation) => {
    const choice = choices.find(c => c.teamId === row.teamId);
    return [choice?.boardTitle || choice?.title || "已归档棋盘", rowDescription(row), row.tier && "评级 " + row.tier,
      row.timing !== undefined && "时机：" + (row.timing || "隐藏"), row.upgrade !== undefined && "升等：" + (row.upgrade || "隐藏")]
      .filter(Boolean).join(" · ");
  }).join("\n") || "自动推荐";
  if (name === "cardNotes") return Object.entries((value ?? {}) as Record<string, string>)
    .map(([id, note]) => (cardTitles?.get(id) ?? "已归档棋盘") + " · " + note).join("\n") || "无短评";
  return String(value ?? "") || "空白";
}

function ConflictFields({ conflicts, guide, choices, cardTitles, resolve, close }: {
  conflicts: { name: string; local: unknown; cloud: unknown }[]; guide: boolean; choices: RecommendationChoice[];
  cardTitles?: ReadonlyMap<string, string>; resolve: (cloud: Set<string>) => void; close: () => void;
}) {
  const [picks, setPicks] = useState<Record<string, string>>({});
  return <div className="owner-conflict-review">
    <p>两边都改了以下内容。为每项选一个版本，其余修改已合并。</p>
    {conflicts.map(({ name, local, cloud }) => <fieldset key={name}><legend>{fieldLabel(name, guide)}</legend>
      {([["local", "此标签页", local], ["cloud", "云端最新版", cloud]] as const).map(([id, title, value]) =>
        <label key={id}><input type="radio" name={"compare-" + name} checked={picks[name] === id}
          onChange={() => setPicks({ ...picks, [name]: id })} /><span><strong>{title}</strong><span>{explainValue(name, value, choices, cardTitles)}</span></span></label>)}
    </fieldset>)}
    <div className="owner-compare-actions"><button type="button" onClick={close}>稍后处理</button>
      <button type="button" className="owner-page-primary" disabled={conflicts.some(f => !picks[f.name])}
        onClick={() => resolve(new Set(Object.keys(picks).filter(key => picks[key] === "cloud")))}>应用选择</button></div>
  </div>;
}

function PublishChanges({ published, working, scope, choices, project, cardTitles }: {
  published: Fields; working: Fields; scope: string; choices: RecommendationChoice[]; project?: ProjectPlacements;
  cardTitles?: ReadonlyMap<string, string>;
}) {
  const guide = "boardTitle" in working;
  const names = changedFields(published, working) as string[];
  const changes: [string, string][] = [];
  for (const name of names) {
    if (name === "cardNotes") {
      const before = (published as HomeFields).cardNotes ?? {};
      const after = (working as HomeFields).cardNotes ?? {};
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[id] !== after[id]) {
        changes.push([cardTitles?.get(id) ?? "攻略卡片短评", after[id] || "移除短评"]);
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
        } else if (start && end && start.group !== end.group) {
          detail = "从" + start.group + "移到" + end.group + " · " + detail;
        }
        for (const [key, label] of [["timing", "时机"], ["upgrade", "升等"]] as const) {
          const value = next?.[key];
          if (value !== old?.[key]) detail += " · " + label + "：" + (value === undefined ? "恢复默认" : value || "隐藏");
        }
        if (next?.tier !== old?.tier) detail += " · " + (next?.tier ? "评级 " + next.tier : "取消评级");
        changes.push([board?.boardTitle || board?.title || "已归档棋盘", detail]);
        reported.add(id);
      }
      for (const [id, old] of previous) if (!updated.has(id) && !reported.has(id)) {
        changes.push([old.title, old.group + " · 移出本版推荐"]);
      }
      if (!changes.length) changes.push(["本版推荐", "更新推荐顺序"]);
    } else changes.push([fieldLabel(name, guide), explainValue(name, working[name as keyof Fields], choices)]);
  }
  return <><p className="owner-review-scope">{scope}</p>
    <dl className="owner-publish-diff">{changes.map(([title, detail], i) => <div key={i}><dt>{title}</dt><dd>{detail}</dd></div>)}</dl>
    {guide && <small>此次发布更新攻略页面。站位和配装在对应棋盘单独发布。</small>}</>;
}

export function OwnerPageDrawer({ editor, ...props }: ({ editor: Editor<GuideFields>; kind: "guide"; scope: string } |
  { editor: Editor<HomeFields>; kind: "home"; scope: string; choices: RecommendationChoice[]; project: ProjectPlacements;
    cardTitles: ReadonlyMap<string, string>; onPlaced: (teamId: string) => void })) {
  const panel = editor.active;
  if (!panel || !editor.working) return null;
  let body: ReactNode;
  if (panel.kind === "discard") {
    body = <p>{editor.hasCloudDraft ? "将恢复到上次保存的云端草稿。" : "将恢复到当前公开版。"}</p>;
  } else if (panel.kind === "compare") {
    body = <ConflictFields conflicts={editor.conflicts ?? []} guide={props.kind === "guide"} choices={props.kind === "home" ? props.choices : []}
      cardTitles={props.kind === "home" ? props.cardTitles : undefined}
      resolve={editor.resolveConflict} close={editor.close} />;
  } else if (panel.kind === "review" && editor.published) {
    body = <PublishChanges published={editor.published} working={editor.working} scope={props.scope} choices={props.kind === "home" ? props.choices : []}
      cardTitles={props.kind === "home" ? props.cardTitles : undefined}
      project={props.kind === "home" ? props.project : undefined} />;
  } else if (props.kind === "guide") {
    const fields = editor.working as GuideFields;
    const change = editor.change as (fields: Partial<GuideFields>) => void;
    if (panel.kind === "identity") body = <label>攻略名称<input maxLength={120} value={fields.title} onChange={event => change({ title: event.target.value })} /></label>;
    if (panel.kind === "board") body = <label>棋盘名称<input maxLength={120} value={fields.boardTitle} onChange={event => change({ boardTitle: event.target.value })} /></label>;
    if (panel.kind === "copy") body = <>
      <label>全攻略进场说明<textarea rows={4} maxLength={1800} value={fields.opening} onChange={event => change({ opening: event.target.value })} /></label>
      <label>当前棋盘的运营<textarea rows={7} maxLength={6000} value={fields.notes} onChange={event => change({ notes: event.target.value })} /></label>
    </>;
    if (panel.kind === "layout") body = <OrderFields order={fields.blocks ?? [...guideContentBlocks]} labels={guideBlocks}
      onChange={blocks => change({ blocks: blocks as GuideFields["blocks"] })} />;
  } else {
    const fields = editor.working as HomeFields;
    const change = editor.change as (fields: Partial<HomeFields>) => void;
    if (panel.kind === "intro") body = <>
      <label>标题<input maxLength={120} value={fields.introTitle} onChange={event => change({ introTitle: event.target.value })} /></label>
      <label>首页介绍<textarea rows={6} maxLength={1800} value={fields.intro} onChange={event => change({ intro: event.target.value })} /></label>
    </>;
    if (panel.kind === "cardNote" && panel.entry) {
      const id = panel.entry;
      body = <>
        <strong>{props.cardTitles.get(id)}</strong>
        <label>卡片短评<textarea rows={3} maxLength={240} placeholder="留空隐藏" value={fields.cardNotes?.[id] ?? ""}
          onChange={event => {
            const cardNotes = { ...fields.cardNotes };
            if (event.target.value) cardNotes[id] = event.target.value;
            else delete cardNotes[id];
            change({ cardNotes });
          }} /></label>
      </>;
    }
    if (panel.kind === "recommendations") body = <RecommendationFields
      fields={fields} choices={props.choices} selected={panel.entry} select={entry => editor.open(panel.kind, entry)}
      update={change} place={entry => editor.open("addRecommendation", entry)} />;
    if (panel.kind === "addRecommendation") body = <RecommendationPlacement choices={props.choices} rows={fields.recommendations ?? []}
      initialTeam={props.choices.find(choice => choice.sectionId + ":" + choice.teamId === panel.entry)?.teamId} project={props.project}
      close={editor.close} apply={(recommendations, teamId) => { change({ recommendations }); editor.close(); props.onPlaced(teamId); }} />;
    if (panel.kind === "layout") body = <OrderFields order={fields.blocks ?? [...homeContentBlocks]} labels={homeBlocks}
      onChange={blocks => change({ blocks: blocks as HomeFields["blocks"] })} />;
  }
  const heading = panel.kind === "addRecommendation"
    ? panel.entry ? "调整摆放位置" : headings[panel.kind]
    : headings[panel.kind];
  return <OwnerDrawer key={panel.key + panel.kind} label={heading} close={editor.close} footer={
    panel.kind === "discard" ? <>
      <button type="button" onClick={editor.close}>返回</button><button type="button" onClick={editor.discardLocal}>确认放弃</button>
    </> : panel.kind === "review" ? <>
      <button type="button" disabled={editor.busy} onClick={editor.close}>返回</button>
      <button type="button" className="owner-page-primary" disabled={editor.busy} onClick={() => void editor.persist(true)}>发布到公开站</button>
    </> : panel.kind === "addRecommendation" || panel.kind === "compare" ? null : <>
      {editor.panelChanged && <button type="button" className="owner-discard" onClick={editor.discardPanel} disabled={editor.busy}>放弃本次编辑</button>}
      <button type="button" onClick={editor.close}>收起</button>
      <button type="button" className="owner-page-primary" disabled={!editor.unsaved || editor.busy || editor.conflict} onClick={() => void editor.persist(false)}>保存草稿</button>
    </>
  }>
    {body}
    {editor.error && <p className="owner-page-error" role="alert">{editor.error}</p>}
    {editor.status && panel.kind !== "review" && <small role="status">{editor.status}</small>}
  </OwnerDrawer>;
}
