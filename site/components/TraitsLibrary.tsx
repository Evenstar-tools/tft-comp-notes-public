"use client";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { season } from "@/data";
import { traitLibraryLink } from "@/domain/library-navigation";
import type { Trait, Unit } from "@/domain/types";
import { unitSearchNames } from "@/domain/unit-search.mjs";
import { TraitBadge } from "@/components/Glyphs";
import { TraitNavigation } from "./TraitNavigation";
import { MatrixTraitDetails } from "@/components/MatrixDetails";

import { TierResults, SourceComparison } from "./TraitPerformance";
import type { TierCounts, TraitBoardIndex, TraitBoardLink, TraitCrosscheck } from "@/domain/trait-performance";
import "@/app/traits/performance.css";

const collectionDate = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: "Asia/Shanghai" });

const traitGroups = [
  { axis: "column", label: "职业" },
  { axis: "row", label: "阵营" },
  { axis: "special", label: "个人羁绊" },
] as const;

const s19RewardTabs: Partial<Record<string, string>> = {
  "true-damage": "true-damage",
  hyperpop: "glitter-bomb",
  "8-bit": "8bit",
  collab: "collabtest",
  tango: "tango-soul",
};

type TraitView = {
  query: string;
  linkedTrait?: string;
  tiers: Record<string, number | undefined>;
  comparison: string;
};
type TraitVisit = { url: string; view: TraitView; top: number; folds: string[]; member?: string };

const entries = season.traits.map(trait => {
  const members = season.units.filter(unit => unit.traits.includes(trait.id))
    .sort((first, second) => first.cost - second.cost);
  const traitNames = [trait.name, trait.nameEn, trait.gameName, ...(trait.aliases ?? [])]
    .flatMap(name => name ? [name.toLowerCase()] : []);
  const searchNames = [...traitNames, ...members.flatMap(unitSearchNames).map(name => name.toLowerCase())];
  return { trait, members, searchNames, traitNames };
});

function TraitEntry({ trait, members, memberQuery, overall, picked, onPick, links }: {
  trait: Trait; members: Unit[]; overall?: Record<string, number[]>; picked?: number; onPick: (tier?: number) => void;
  memberQuery: string[];
  links?: Record<string, TraitBoardLink[]>;
}) {
  const inlineMembers = trait.axis === "special" && members.length <= 2;
  const rewardTab = season.id.startsWith("s19-") ? s19RewardTabs[trait.id] : undefined;
  const rewardLabel = trait.id === "collab" ? "组合表" : "奖励";
  const lineupName = (picked ? picked + (trait.countMode === "stars" ? "星" : "") : "") + trait.name;
  const roster = members.length > 0 && <div className="trait-lookup-members">
    {members.map(unit => {
      const matches = memberQuery.some(term =>
        unitSearchNames(unit).some(name => name.toLowerCase().includes(term)));
      return <a key={unit.id} href={"/heroes?" + new URLSearchParams({ unit: unit.id, trait: trait.id })}
        className={"cost-" + unit.cost + (matches ? " matches-search" : "")} aria-label={unit.name} title={unit.name}>
        <img src={smallPortrait(unit.image)} alt="" width={36} height={36} loading="lazy" decoding="async" />
        <span>{unit.name}</span>
      </a>;
    })}
  </div>;
  return (
    <article className="trait-lookup-entry">
      <div className="trait-lookup-roster">
        <header className="trait-lookup-entry-heading">
          <div className="trait-lookup-title">
            <TraitBadge trait={trait} size={27} />
            <h3 id={"lookup-" + trait.id} tabIndex={-1} title={trait.nameEn}>{trait.name}</h3>
          </div>
          <div className="trait-entry-actions">
            {rewardTab && <a className="trait-reward-link" href={"https://www.datatft.com/rate?season=19#" + rewardTab}
              target="_blank" rel="noreferrer" aria-label={trait.name + rewardLabel + "（DataTFT）"}>
              {rewardLabel}<span aria-hidden="true"> ↗</span>
            </a>}
            <a href={"/?" + new URLSearchParams({ q: (picked ?? "") + trait.name, sort: "category" })}
              aria-label={"查" + lineupName + "阵容"}>阵容</a>
            <a href={traitLibraryLink(trait.id, picked, true)} aria-label="在羁绊网看搭配">羁绊网</a>
          </div>
          {inlineMembers && roster}
        </header>
        {!inlineMembers && roster}
      </div>
      <MatrixTraitDetails trait={trait} compact showBasicActivation={false} renderTiers={effects =>
        <TierResults trait={trait} effects={effects} overall={overall} picked={picked} onPick={onPick}
          links={links} />} />
    </article>
  );
}

export function TraitsLibrary({ initialQuery, initialTrait, initialTier, meta, overall, links, comparison, boardReturn, indexError, onRetry }: {
  boardReturn?: string; indexError: boolean; onRetry?: () => void;
  initialQuery: string; initialTrait?: string; initialTier?: number;
  meta: { patch: string; queue: string; on: string; days: number; url?: string; current: boolean };
  overall: TierCounts;
  links: TraitBoardIndex; comparison: TraitCrosscheck | null;
}) {
  const [view, setView] = useState<TraitView>({
    query: initialQuery, linkedTrait: initialTrait,
    tiers: initialTrait && initialTier ? { [initialTrait]: initialTier } : {}, comparison: "",
  });
  const { query, linkedTrait } = view;
  const searchInput = useRef<HTMLInputElement>(null);
  const [returnVisit, setReturnVisit] = useState<TraitVisit>();
  useLayoutEffect(() => {
    const visit: TraitVisit | undefined = history.state?.tftTraitVisit;
    if (visit?.url === location.href) {
      setView(visit.view);
      setReturnVisit(visit);
    }
  }, []);
  useLayoutEffect(() => {
    if (!returnVisit) return;
    document.querySelectorAll<HTMLDetailsElement>("details[data-trait-fold]").forEach(fold => {
      fold.open = returnVisit.folds.includes(fold.dataset.traitFold!);
    });
    const member = Array.from(document.querySelectorAll<HTMLAnchorElement>(".trait-lookup-members a, .trait-entry-actions a, .tier-notes a"))
      .find(link => link.getAttribute("href") === returnVisit.member);
    member?.focus({ preventScroll: true });
    const restoreScroll = () => window.scrollTo({ top: returnVisit.top, behavior: "instant" });
    restoreScroll();
    const frame = requestAnimationFrame(restoreScroll);
    return () => cancelAnimationFrame(frame);
  }, [returnVisit]);
  useEffect(() => {
    const url = location.href;
    function remember(member?: string) {
      if (location.href !== url) return;
      const folds = Array.from(document.querySelectorAll<HTMLDetailsElement>("details[data-trait-fold][open]"), fold => fold.dataset.traitFold!);
      const visit: TraitVisit = { url, view, top: window.scrollY, folds, member };
      history.replaceState({ ...history.state, tftTraitVisit: visit }, "");
    }
    function leaving(event: MouseEvent) {
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (link && link.target !== "_blank" && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        remember(link.getAttribute("href") ?? undefined);
      }
    }
    const hide = () => remember(document.activeElement?.closest("a")?.getAttribute("href") ?? undefined);
    document.addEventListener("click", leaving, true);
    window.addEventListener("pagehide", hide);
    return () => {
      document.removeEventListener("click", leaving, true);
      window.removeEventListener("pagehide", hide);
    };
  }, [view]);
  function changeQuery(value: string) {
    const url = new URL(location.href);
    for (const key of ["guide", "team", "trait", "tier", "lineup", "lookup"]) url.searchParams.delete(key);
    if (value) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
    history.replaceState({ ...history.state, tftTraitVisit: undefined }, "", url);
    setView({ ...view, query: value, linkedTrait: undefined, tiers: {} });
  }

  const search = query.trim().toLowerCase();
  const terms = entries.some(entry => entry.searchNames.includes(search))
    ? [search] : search.split(/[\s,，、+＋]+/).filter(Boolean);
  const matches = linkedTrait && entries.some(entry => entry.trait.id === linkedTrait && entry.trait.name === query)
    ? entries.filter(entry => entry.trait.id === linkedTrait)
    : entries.filter(({ searchNames }) => terms.every(term => searchNames.some(name => name.includes(term))));
  const visibleGroups = traitGroups.map(group => ({
    ...group, entries: matches.filter(({ trait }) => trait.axis === group.axis),
  })).filter(group => group.entries.length > 0);
  const visibleCount = visibleGroups.length;
  const singleTrait = visibleCount === 1 && visibleGroups[0].entries.length === 1;

  return (
    <>
      <div className="page-heading trait-lookup-heading">
        <div className="trait-lookup-intro">
          <TraitNavigation current="/traits" />
          <div className="trait-data-heading trait-lookup-source">
            {boardReturn && linkedTrait && <a href={boardReturn}>← 返回棋盘</a>}
            {meta.current ? <details className="trait-lookup-source-details">
              <summary>数据来源</summary>
              <div>
                {meta.url && <a href={meta.url} target="_blank" rel="noreferrer">MetaTFT ↗</a>}
                <span>{meta.queue === "PBE" ? "PBE" : "正式服"} {meta.patch} · <time dateTime={meta.on} title="北京时间">{collectionDate.format(new Date(meta.on))}</time></span>
              </div>
            </details> : <span>本版本战绩待更新</span>}
          </div>
        </div>
        <div className="trait-lookup-controls">
          <input
            ref={searchInput}
            type="search"
            aria-label="搜索羁绊或英雄"
            placeholder="搜羁绊或英雄，如 寒冰 宝石"
            value={query}
            onChange={event => changeQuery(event.target.value)}
          />
        </div>
      </div>
      {indexError && <div className="trait-guide-context">
        <p role="status">关联攻略暂时无法读取。</p>
        <button className="text-link" type="button" onClick={onRetry}>重试</button>
      </div>}
      {visibleCount === 0 && <div className="trait-lookup-empty">
        <span role="status">{terms.length > 1 ? "没有同时匹配的羁绊" : "没有匹配的羁绊或英雄"}</span>
        <button type="button" onClick={() => {
          changeQuery("");
          searchInput.current?.focus();
        }}>清除搜索</button>
      </div>}
      <div className="trait-lookup-columns" data-visible-count={visibleCount} data-single-trait={singleTrait || undefined}>
        {visibleGroups.map(group => (
          <section key={group.axis} id={`trait-column-${group.axis}`}
            aria-labelledby={`trait-group-${group.axis}`} className="trait-lookup-group">
            <header className="trait-group-heading">
              <h2 id={`trait-group-${group.axis}`}>{group.label}{search && <span aria-hidden>{group.entries.length}</span>}</h2>
              {group.entries.length > 1 && <select value="" aria-label={"在" + group.label + "栏定位"}
                onChange={event => {
                  const heading = document.getElementById("lookup-" + event.currentTarget.value);
                  heading?.focus({ preventScroll: true });
                  heading?.scrollIntoView({ block: "start" });
                }}>
                <option value="" disabled>跳到…</option>
                {group.entries.map(({ trait }) => <option key={trait.id} value={trait.id}>{trait.name}</option>)}
              </select>}
            </header>
            {group.entries.map(entry => <TraitEntry key={entry.trait.id} trait={entry.trait} members={entry.members}
              memberQuery={entry.traitNames.includes(search) ? [] : terms}
              overall={overall[entry.trait.id]} picked={view.tiers[entry.trait.id]}
              onPick={tier => setView({ ...view, tiers: { ...view.tiers, [entry.trait.id]: tier } })} links={links[entry.trait.id]} />)}
          </section>
        ))}
      </div>
      {comparison && <SourceComparison data={comparison} filter={view.comparison} onFilter={comparison => setView({ ...view, comparison })} />}
    </>
  );
}
