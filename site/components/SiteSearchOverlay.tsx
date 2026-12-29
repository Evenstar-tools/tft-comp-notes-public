"use client";

import dynamic from "next/dynamic";
import type { GearPeek } from "@/domain/gear-board-browser";
import { Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { extractPublicGuideIdFromHref } from "@/domain/analytics";
import { searchModeSwitch } from "@/domain/guide-search";
import { ownerEditorPath } from "@/domain/links";
import { requiresSearchSubmit, searchQueryLimit, searchStrategies, withoutSearchCondition, type SiteSearchContext } from "@/domain/site-search";
import { rememberGuideEntry, trackSearchResultOpen, trackSearchResults } from "@/lib/analytics";
import "./desktop-search.css";
import { enterOwnerPage, useOwnerReturn } from "./owner-reader";
import { OwnerGate } from "./OwnerGate";
import { SiteSearchResults, useSiteSearch } from "./SiteSearchResults";

const GearBoardSearch = dynamic(() => import("./GearBoardSearch"), { loading: () => <p role="status">正在打开棋盘…</p> });
const desktopSearchMedia = "(min-width: 1000px)";
const examples = [
  { label: "我合了羊刀", query: "我合了羊刀" },
  { label: "84 + 八级 + 金克丝", query: "84 + 八级 + 金克丝" },
  { label: "救生员", query: "救生员" },
];
type SearchVisit = { gearPeek?: GearPeek; group?: string; query: string; exclude?: string; top: number; resultTop?: number; href?: string; index?: number;
  folds?: string[]; includeSeven?: boolean; submission?: { context?: SiteSearchContext; attempt: number } };

export function SiteSearchOverlay({ inlineQuery, initialContext, initialSeven }: {
  inlineQuery?: string; initialContext?: SiteSearchContext; initialSeven?: boolean;
} = {}) {
  const inline = inlineQuery !== undefined;
  useOwnerReturn();
  const liveManager=process.env.NEXT_PUBLIC_TFT_LIVE_RELEASES==="1";
  const typed=useRef(false);
  const [visit, setVisit] = useState<SearchVisit | undefined>(() => inline ? { query: inlineQuery, top: 0,
    includeSeven: initialSeven,
    submission: initialContext || requiresSearchSubmit(inlineQuery) ? { context: initialContext, attempt: 0 } : undefined } : undefined);
  useEffect(() => {
    function shortcut(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey ||
          !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" ||
          !window.matchMedia(desktopSearchMedia).matches || document.querySelector("dialog[open]")) return;
      const source = event.target;
      if (source instanceof HTMLElement && source !== input.current && source.closest("input,textarea,select,[contenteditable=true]")) return;
      event.preventDefault();
      if (inline) {
        input.current?.focus();
        input.current?.select();
      } else trigger.current?.click();
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [inline]);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(desktopSearchMedia);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [isComposing, setIsComposing] = useState(false);
  const open = !!visit;
  const query = visit?.query ?? "";
  const ownerSearch = !isComposing && /^(站主|站主登录)$/.test(query.trim());
  // Only a locally typed exact match opens the manager. Links and history cannot trigger a login.
  useEffect(()=>{
    if (!ownerSearch || !liveManager || !typed.current) return;
    const id=window.setTimeout(()=>{
      if(!closing.current && !composing.current) enterOwnerPage(originTop.current);
    },380);
    return ()=>window.clearTimeout(id);
  },[ownerSearch,liveManager,query]);
  const pending = isComposing || (!!visit && !visit.submission && requiresSearchSubmit(visit.query));
  const search = useSiteSearch(ownerSearch ? "" : query, visit?.exclude, undefined, undefined, true,
    { pending, includeSeven: visit?.includeSeven, submission: visit?.submission });
  const priorContext = useRef<SiteSearchContext | undefined>(undefined);
  const [undo, setUndo] = useState<{ next: string; previous: SearchVisit }>();
  const attempt = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement & { finishEarlySearch?: () => boolean }>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const restore = useRef<SearchVisit | undefined>(undefined);
  const restoredSearchKey = useRef<string | null>(null);
  const lastReportedSearchKey = useRef<string | null>(null);
  const originTop = useRef(0);
  const composing = useRef(false);
  const closing = useRef(false);

  useEffect(() => {
    function readHistory() {
      const saved: SearchVisit | undefined = history.state?.[inline ? "findSearchVisit" : "siteSearchVisit"];
      closing.current = false;
      if (saved) originTop.current = saved.top;
      restore.current = saved;
      restoredSearchKey.current = saved?.query.trim() ? `${saved.query.trim()}\0${saved.exclude ?? ""}` : null;
      if (saved || !inline) setVisit(saved);
    }
    const early = inline ? input.current?.closest<HTMLElement & {
      takeFindSearch?: () => { query: string; submitted: boolean } | undefined;
    }>(".task-page")?.takeFindSearch?.() : undefined;
    if (early) {
      typed.current = true;
      refine({ query: early.query, exclude: undefined, includeSeven: undefined,
        submission: early.submitted && early.query.trim() ? { attempt: ++attempt.current } : undefined });
      if (document.activeElement === document.body) input.current?.focus({ preventScroll: true });
    } else readHistory();
    window.addEventListener("popstate", readHistory);
    window.addEventListener("pageshow", readHistory);
    return () => {
      window.removeEventListener("popstate", readHistory);
      window.removeEventListener("pageshow", readHistory);
    };
  }, [inline]);

  useEffect(() => {
    if (search.phase === "ready" && !search.refreshing) priorContext.current = search.result.context;
  }, [search]);

  useLayoutEffect(() => {
    const layer = dialog.current;
    if (!layer) return;
    if (layer.finishEarlySearch) {
      const submitted = layer.finishEarlySearch();
      if (layer.open) {
        // The early overlay opens only on a local click or Ctrl+K. Preserve
        // its input as a user action when the React handlers take over.
        const earlyQuery = input.current?.value ?? "";
        typed.current = !!earlyQuery;
        show(earlyQuery, submitted);
        return;
      }
    }
    if (open) {
      const bottom = trigger.current?.closest("header")?.getBoundingClientRect().bottom ?? 0;
      layer.style.setProperty("--site-search-top", Math.max(bottom + 12, 20) + "px");
      if (!layer.open) {
        layer.showModal();
        input.current?.focus({ preventScroll: true });
      }
    } else if (!open && layer.open) {
      layer.close();
      trigger.current?.focus({ preventScroll: true });
      window.scrollTo({ top: originTop.current, behavior: "instant" });
    }
  }, [open]);

  function restoreResult() {
    const saved = restore.current;
    const list = results.current;
    if (!saved || !list || search.phase !== "ready" || search.refreshing || search.result.query !== saved.query.trim()) return;
    restore.current = undefined;
    if (saved.folds) for (const fold of list.querySelectorAll<HTMLDetailsElement>("details[data-search-fold]")) {
      fold.open = saved.folds.includes(fold.dataset.searchFold!);
    }
    if (saved.resultTop !== undefined) {
      if (inline) window.scrollTo({ top: saved.resultTop, behavior: "instant" });
      else list.scrollTop = saved.resultTop;
    }
    if (saved.href) {
      const links = Array.from(list.querySelectorAll<HTMLAnchorElement>("a[data-search-result]"));
      const prior = links[saved.index ?? -1];
      const link = prior?.href === saved.href ? prior : Array.from(list.querySelectorAll<HTMLAnchorElement>("a[href]"))
        .find(link => link.href === saved.href);
      (link ?? input.current)?.focus({ preventScroll: true });
    }
  }

  useLayoutEffect(() => {
    // Gear results fetch the roster after the initial lookup. Restore focus once it is mounted.
    if (!restore.current?.gearPeek) restoreResult();
  }, [inline, search]);

  useEffect(() => {
    if (!open) {
      lastReportedSearchKey.current = null;
      return;
    }
    if (isComposing || composing.current) return;
    const term = visit?.query.trim() ?? "";
    if (!term || (search.phase !== "error" && search.phase !== "ready") ||
      (search.phase === "ready" && (search.refreshing || search.result.query !== term))) return;
    const queryKey = `${term}\0${visit?.exclude ?? ""}`;
    if (restoredSearchKey.current === queryKey) {
      restoredSearchKey.current = null;
      lastReportedSearchKey.current = queryKey;
      return;
    }
    const result = search.phase === "ready" ? search.result : undefined;
    const found = result?.groups.some(group => group.hits.length > 0);
    const state = !result || result.unavailable ? (found ? "partial" : "unavailable")
      : result.invalid ? "invalid" : found ? "has_results" : "no_results";
    if (lastReportedSearchKey.current === queryKey) return;
    const timer = window.setTimeout(() => {
      if (composing.current || lastReportedSearchKey.current === queryKey) return;
      lastReportedSearchKey.current = queryKey;
      trackSearchResults(state, inline ? "find" : "overlay", result?.groups[0]?.kind);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, inline, isComposing, visit?.query, visit?.exclude, search]);

  function show(query = "", submitted = false) {
    if (open) return;
    const next: SearchVisit = { query, top: window.scrollY };
    if (submitted && query.trim()) next.submission = { attempt: ++attempt.current };
    originTop.current = next.top;
    priorContext.current = undefined;
    restoredSearchKey.current = null;
    lastReportedSearchKey.current = null;
    history.pushState({ ...history.state, siteSearchVisit: next }, "");
    setVisit(next);
  }

  function close() {
    typed.current=false;
    if (!open || closing.current) return;
    closing.current = true;
    history.back();
  }

  function refine(changes: Partial<SearchVisit>) {
    if (!visit) return;
    restore.current = undefined;
    restoredSearchKey.current = null;
    const next = { ...visit, group: undefined, gearPeek: undefined, ...changes, resultTop: undefined, href: undefined, index: undefined, folds: undefined };
    const key = inline ? "findSearchVisit" : "siteSearchVisit";
    let url: URL | undefined;
    if (inline && (next.submission || !requiresSearchSubmit(next.query))) {
      url = new URL(location.href);
      for (const name of ["q", "seven", "ctx"]) url.searchParams.delete(name);
      if (next.query.trim()) url.searchParams.set("q", next.query.trim());
      if (next.includeSeven !== undefined) url.searchParams.set("seven", next.includeSeven ? "1" : "0");
      if (next.submission?.context) url.searchParams.set("ctx", JSON.stringify(next.submission.context));
    }
    history.replaceState({ ...history.state, [key]: next }, "", url);
    setVisit(next);
    if (results.current) results.current.scrollTop = 0;
  }

  function changeQuery(query: string) {
    typed.current=true;
    setUndo(undefined);
    refine({ query, exclude: undefined, includeSeven: undefined, submission: undefined });
  }

  function submit(query: string) {
    if (!query.trim() || composing.current) return;
    if (ownerSearch) {
      if(liveManager){enterOwnerPage(originTop.current);return}
      results.current?.querySelector<HTMLInputElement>('input[type="password"]')?.focus();
      return;
    }
    if (query === visit?.query && (search.phase === "loading" || search.phase === "ready" && !search.refreshing)) return;
    refine({ query, exclude: undefined, includeSeven: undefined,
      submission: { context: priorContext.current, attempt: ++attempt.current } });
  }

  function retry() {
    lastReportedSearchKey.current = null;
    refine({ submission: { context: visit?.submission?.context, attempt: ++attempt.current } });
  }

  function applySuggestion(query: string, includeSeven?: boolean) {
    priorContext.current = undefined;
    setUndo(visit && search.phase === "ready" && search.result.relaxed?.some(row => row.query === query)
      ? { next: query, previous: visit } : undefined);
    refine({ query, exclude: undefined, includeSeven, submission: { attempt: ++attempt.current } });
    input.current?.focus({ preventScroll: true });
  }

  function rememberResult(event: MouseEvent<HTMLDivElement>) {
    if (!visit || event.defaultPrevented) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link) return;
    const links = Array.from(results.current?.querySelectorAll<HTMLAnchorElement>("a[data-search-result]") ?? []);
    const index = links.indexOf(link);
    if (index >= 0) {
      const resultType = link.getAttribute("data-search-result-type") || link.getAttribute("href") || "other";
      trackSearchResultOpen({ resultType, positionOneBased: index + 1, surface: inline ? "find" : "overlay" });
      const guideId = extractPublicGuideIdFromHref(link.getAttribute("href"));
      if (guideId) rememberGuideEntry(guideId, "site_search");
    }

    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.target && link.target !== "_self") return;
    history.replaceState({ ...history.state, [inline ? "findSearchVisit" : "siteSearchVisit"]: {
      ...visit, href: link.href, index,
      folds: Array.from(results.current?.querySelectorAll<HTMLDetailsElement>("details[data-search-fold][open]") ?? [],
        node => node.dataset.searchFold!),
      resultTop: inline ? window.scrollY : results.current?.scrollTop ?? 0,
    } }, "");
  }

  function handleSearchKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.isDefaultPrevented() || event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
    if (event.key === "Escape" && !inline) {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "Enter" && event.target === input.current && query.trim() && !ownerSearch &&
        search.phase === "ready" && !search.refreshing && search.result.query === query.trim() &&
        window.matchMedia(desktopSearchMedia).matches) {
      const first = Array.from(results.current?.querySelectorAll<HTMLAnchorElement>("a[data-search-result]") ?? [])
        .find(link => link.getClientRects().length > 0 && !link.closest("details:not([open])"));
      if (first) { event.preventDefault(); first.click(); }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = Array.from(results.current?.querySelectorAll<HTMLAnchorElement>("a[data-search-result]") ?? [])
      .filter(link => link.getClientRects().length > 0 && !link.closest("details:not([open])"));
    if (!links.length) return;
    const index = links.findIndex(link => link === event.target);
    if (event.target !== input.current && index < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && index === 0) {
      input.current?.focus({ preventScroll: true });
      return;
    }
    const next = event.key === "ArrowDown" ? Math.min(index + 1, links.length - 1) : index < 0 ? links.length - 1 : index - 1;
    links[next]?.focus();
  }

  const active = search.phase === "ready" ? search.result : undefined;
  const groups = active?.groups ?? [];
  const selected = wide ? groups.find(group => visit?.group === group.kind) : undefined;
  const conditions = active?.conditions ?? [];
  const currentContext = active?.context;
  const gearHit = currentContext?.item && (!selected || selected.kind === "gear")
    ? groups.find(group => group.kind === "gear")?.hits.find(hit => hit.id === currentContext.item && hit.gear) : undefined;
  const gear = gearHit?.gear;
  function previewGear(next?: GearPeek) {
    refine({ gearPeek: next, group: visit?.group });
  }
  const modeSwitch = !isComposing && !ownerSearch && searchModeSwitch(query);
  const hasConditions = conditions.length > 1 || Boolean(currentContext?.boardLookup && conditions.length);

  function clearConditions() {
    const base = currentContext?.item || currentContext?.augmentId ? conditions[0] :
      currentContext?.boardLookup?.group ? searchStrategies[currentContext.boardLookup.group] : "";
    priorContext.current = undefined;
    changeQuery(base ?? "");
    input.current?.focus({ preventScroll: true });
  }

  const body = <div className="site-search-inner">
    <form className="site-search-bar" role="search" onSubmit={event => { event.preventDefault(); submit(visit?.query ?? ""); }}>
      <label>
        <Search size={19} aria-hidden />
        <input ref={input} type="search" value={visit?.query ?? ""} maxLength={searchQueryLimit} autoComplete="off"
          aria-label="搜索英雄、阵容、装备与羁绊" placeholder="搜阵容、英雄或装备"
          onChange={event => changeQuery(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }}
          onCompositionStart={() => { composing.current = true; setIsComposing(true); }}
          onCompositionEnd={() => { composing.current = false; setIsComposing(false); }} />
      </label>
      <button type="submit" className="site-search-submit" aria-label="搜索">搜索</button>
      {!inline && <button type="button" aria-label="关闭搜索" title="关闭搜索" onClick={close}><X size={21} aria-hidden /></button>}
    </form>
    {wide && groups.length > 1 && <div className="desktop-result-types" role="group" aria-label="按类型看搜索结果">
      <button type="button" aria-pressed={!selected} onClick={() => refine({})}>全部</button>
      {groups.map(group => <button type="button" key={group.kind} aria-pressed={selected === group}
        onClick={() => refine({ group: group.kind })}>{group.title} <span>{group.hits.length}</span></button>)}
    </div>}
    <div ref={results} className="site-search-dialog-results" onClickCapture={rememberResult}>
      {gearHit && gear && currentContext && visit?.gearPeek ?
        <GearBoardSearch hit={gearHit} gear={gear} context={currentContext} view={visit.gearPeek} change={previewGear} onReady={restoreResult} />
        : <>
      {gearHit && gear && gear.examplesAvailable && <div className="site-search-conditions gear-follow-ups" aria-label="装备追问">
        <strong>{gearHit.name}</strong>
        <button type="button" onClick={() => previewGear({level:8})}>那八级呢？</button>
        <button type="button" onClick={() => previewGear({level:9})}>看九级</button>
        {currentContext?.level && ![8,9].includes(currentContext.level) &&
          <button type="button" onClick={() => previewGear({level:currentContext.level})}>看 {currentContext.level} 级</button>}
        {gear.type === "artifact" && !!gear.holders.length &&
          <button type="button" onClick={() => previewGear({related:true, level:currentContext?.level})}>神器适配</button>}
      </div>}
      {(hasConditions || modeSwitch || undo?.next === query) && <div className="site-search-conditions" aria-label="当前检索条件">
        {undo?.next === query && <button type="button" onClick={() => {
          refine(undo.previous);
          setUndo(undefined);
          input.current?.focus({ preventScroll: true });
        }}>撤销放宽</button>}
        {modeSwitch && <><span className="search-mode">{modeSwitch.mode}</span>
          <button type="button" onClick={() => applySuggestion(modeSwitch.query)}>{modeSwitch.label}</button></>}
        {hasConditions && active && conditions.map((condition, index) => {
          const remaining = withoutSearchCondition(active, index);
          return remaining ? <button type="button" className="site-search-remove" key={index} aria-label={`移除「${condition}」`}
            onClick={() => applySuggestion(remaining, currentContext?.includeSeven)}>
            {condition}<X size={13} aria-hidden />
          </button> : <span key={index}>{condition}</span>;
        })}
        {(conditions.length > 1 || currentContext?.boardLookup && !currentContext.boardLookup.group) &&
          <button type="button" onClick={clearConditions}>清除条件</button>}
      </div>}
      {ownerSearch ? liveManager ? <p className="site-lookup-message" role="status">站主登录 · 按回车进入管理站</p> : <OwnerGate fromSearch>
        <a className="text-link" href={ownerEditorPath}>进入阵容编辑器</a>
      </OwnerGate> : search.phase === "idle" ? <div className="site-search-examples" aria-label="搜索示例">
        {examples.map(({ label, query }) => <button key={query} type="button" onClick={() => {
          submit(query);
          input.current?.focus({ preventScroll: true });
        }}>{label}</button>)}
      </div> : <SiteSearchResults filter={selected ? group => group === selected : undefined} search={search} onRetry={retry} onRefine={applySuggestion} onToggleSeven={includeSeven => refine({ includeSeven })}
        onCarry={gearHit ? unit => previewGear({unit, level:currentContext?.level}) : undefined} />}
      </>}
    </div>
    {!ownerSearch && (pending || groups.length > 0) && <div className="desktop-search-keys">
      <span>↑ ↓ 切换</span><span>Enter {pending ? "提交搜索" : "打开"}</span>
      {!inline && <span>Esc 关闭</span>}
    </div>}
  </div>;

  if (inline) return <div className="site-search-page" onKeyDown={handleSearchKeys}>{body}</div>;

  return (
    <>
      <button ref={trigger} className="site-search-trigger" aria-label="站内搜索" title="站内搜索 (Ctrl + K)" aria-keyshortcuts={wide ? "Control+k Meta+k" : undefined} aria-haspopup="dialog"
        aria-expanded={open} type="button" onClick={() => show()}><Search size={19} aria-hidden /><kbd>Ctrl K</kbd></button>
      <dialog ref={dialog} suppressHydrationWarning className="site-search-dialog" aria-label="站内搜索"
        onCancel={event => { event.preventDefault(); if (!composing.current) close(); }}
        onClick={event => { if (event.target === event.currentTarget) close(); }}
        onKeyDown={handleSearchKeys}>
        {body}
      </dialog>
    </>
  );
}
