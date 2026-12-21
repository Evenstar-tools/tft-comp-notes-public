"use client";
import { GameIconImage } from "./GameIconImage";
import { Fragment, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import dynamic from "next/dynamic";
import { itemMap, season, unitMap, unitLabel } from "@/data";
import currentPatch from "@/data/current-patch.json";
import { itemReference } from "@/data/item-reference";
import type { ItemWearers, WearerSnapshot } from "@/data/item-wearers";
import gearIndex from "@/.gear-index/index.json";
import { guideLink } from "@/domain/guide-reading";
import { releasedItemUses, type AtlasReleases } from "@/domain/guide-atlas-releases";
import { useGuideReleases } from "@/hooks/use-guide-releases";
import { rankedWearerEvidence } from "@/domain/site-search";
import { compareGearSamples, currentEmblemSnapshot, currentWearerSnapshot, gearSampleMinimum, visibleGearSample } from "@/domain/gear-wearer";
import { compareGearWearerSamples, cookware, emblemMatches, filterGear, gearFilters, gearGroups, gearHref, gearMatches, gearWearerStats, isCookRecipe, itemName, recipeParts, searchGear, selectableWearers,
  type GearFilters, type GearGroup, type GearOrder, type ItemGroup, type ItemGuideUse } from "@/domain/gear-library";
import { emblemItemId, type itemGuideOrigin } from "@/domain/links";
import { itemAliases } from "@/domain/roster-import";
import { withStatPeriod } from "@/domain/stat-periods";
import type { Item } from "@/domain/types";
import { isLiveLaunchTransition } from "@/domain/version-updates";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { formatGameCount } from "@/lib/game-count";
import { ItemIcon } from "./ItemIcon";
import { ItemInfoButton } from "./ItemInfoButton";
import { ItemRequestsReady } from "./item-library-requests";
import { usePageReturnView } from "./usePageReturnView";
import { WearerExclusion } from "./WearerExclusion";
import { GearCategoryEmpty, GearCategoryNav } from "./GearCategoryNav";
import { GearSortButton, GearSortSelect } from "./GearSortControls";
import { GearWearerSearch } from "./GearWearerSearch";
import { StatPeriodSelect, useClientStatPeriod, useStatArchive } from "./StatPeriod";

const ConditionalGear = dynamic(() => import("./ConditionalGear").then(module => module.ConditionalGear), {
  loading: () => <p className="gear-empty" role="status">正在加载三件套…</p>,
});

type GuideOrigin = NonNullable<ReturnType<typeof itemGuideOrigin>>;
type ItemBoardUse = { href: string; label: string; holders: Set<string>; unitIds: Set<string>; sectionId: string; title: string };
type ReverseGearRow = { entry: Item; category: GearGroup; sample: ReturnType<typeof gearWearerStats>; rankedMinimum: number; rate?: number; trait: string };
type EmblemLibrary = typeof import("@/domain/emblem-library");
type EquipmentStats = { standard: WearerSnapshot; special: WearerSnapshot; emblems?: EmblemLibrary };
type HolderOrder = "mean" | "games";
type ItemView = GearFilters & { holderOrder?: HolderOrder; detailFirst?: boolean };
const gearPanels = [".gear-index-list", ".gear-wearer-table-scroll"];

// Avoid shipping a JS inflater on every cold visit just to decode a small list.
async function itemGuideUses(item: string, signal: AbortSignal): Promise<ItemGuideUse[]> {
  const plain = "/api/item-guide-uses?" + new URLSearchParams({ item });
  const packed = typeof DecompressionStream === "function";
  let response = await fetch(packed ? "/api/item-guide-uses/" + encodeURIComponent(item) : plain, { signal });
  if (packed && response.status === 404) response = await fetch(plain, { signal });
  if (!response.ok) throw new Error("Item guide uses unavailable");
  const result = await response.json() as { packed: string } | { uses: ItemGuideUse[] };
  if ("uses" in result) return result.uses;
  const bytes = Uint8Array.from(atob(result.packed), character => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}

const { defaultItem } = gearIndex;
const initialWearerRows = 12;
const rankedGroup = (view: ItemGroup) => view === "special" || view === "radiant";
const isReverseView = (view: ItemGroup, wearer: string) => !!wearer && view !== "component" && view !== "craft";
const defaultSelection = (view: ItemGroup, filters: GearFilters) =>
  rankedGroup(view) || isReverseView(view, filters.wearer) || filters.query.trim() ? "" : defaultItem;
const categoryNames: Record<string, string> = {
  component: "散件", completed: "成装", "team-size": "人口装", emblem: "转职纹章",
  artifact: "神器", support: "辅助装", radiant: "光明装",
};
const shortItemNames = new Map(Object.entries(itemAliases).filter(([alias, name]) => name.length > 6 && alias.length < name.length)
  .map(([alias, name]) => [name, alias]));
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const gearRateLabel = (rate: number) => rate > 0 && rate < 0.0005 ? "<0.1%" : percent.format(rate);
const isGlossary = (line: string) => /^(?:灼烧|重伤|技能暴击|魔抗击碎|护甲击碎)[：:]/.test(line);
const duringLaunch = isLiveLaunchTransition(currentPatch);

function displayCurrentWearers(snapshot: WearerSnapshot): WearerSnapshot {
  if (!duringLaunch) return snapshot;
  if (!currentWearerSnapshot(snapshot, currentPatch)) return { ...snapshot, items: {} };
  return { ...snapshot, items: Object.fromEntries(Object.entries(snapshot.items).map(([id, sample]) => [
    id, { ...sample, rows: sample.rows.filter(row => row.games >= gearSampleMinimum(itemMap.get(id)?.category, snapshot.minGames)) },
  ])) };
}

const gearParts: Record<string, string> = gearIndex.parts;
type GearPart = WearerSnapshot["items"];

function useCurrentEquipment(items: Item[], needEmblems: boolean) {
  const ready = useContext(ItemRequestsReady);
  const [loaded, setLoaded] = useState<Record<string, GearPart>>({});
  const [emblems, setEmblems] = useState<EmblemLibrary>();
  const [failure, setFailure] = useState("");
  const keys = [...new Set(items.map(item => gearParts[item.id]).filter(key => key && !loaded[key]))].sort();
  if (needEmblems && !emblems) keys.push("emblems");
  const missing = keys.join(",");
  useEffect(() => {
    if (!ready || !missing || failure === missing) return;
    let current = true;
    const groups = missing.split(",");
    const loadParts = Promise.all(groups.filter(key => key !== "emblems").map(async key => {
      const part = await import(`../.gear-index/chunks/${key}.json`);
      return [key, part.default] as const;
    }));
    const loadEmblems = groups.includes("emblems") ? import("@/domain/emblem-library") : undefined;
    Promise.all([loadParts, loadEmblems]).then(([parts, traits]) => {
      if (!current) return;
      if (traits) setEmblems(traits);
      if (parts.length) setLoaded(previous => ({ ...previous, ...Object.fromEntries(parts) }));
    }).catch(() => {
      if (current) setFailure(missing);
    });
    return () => { current = false; };
  }, [ready, missing, failure]);
  const data = useMemo(() => {
    const standard: GearPart = { ...gearIndex.standard.items };
    const special: GearPart = {};
    for (const [key, part] of Object.entries(loaded)) {
      Object.assign(key.startsWith("standard-") ? standard : special, part);
    }
    return {
      standard: displayCurrentWearers({ ...gearIndex.standard, items: standard }),
      special: displayCurrentWearers({ ...gearIndex.special, items: special }),
      emblems: emblems && (!duringLaunch || currentEmblemSnapshot(emblems.emblemSnapshot, currentPatch)) ? emblems : undefined,
    };
  }, [loaded, emblems]);
  return { data: missing ? undefined : data, failed: !!missing && failure === missing, retry: () => setFailure("") };
}

function itemSampleMinimum(item: Item, snapshot: WearerSnapshot) {
  return gearSampleMinimum(item.category, snapshot.minGames);
}

function itemPerformance(item: Item, snapshot: WearerSnapshot) {
  const entry = snapshot.items[item.id];
  return entry && (entry.totalGames ?? 0) >= itemSampleMinimum(item, snapshot) ? entry : undefined;
}

function placementTone(mean: number | null | undefined, games: number, rankedMinimum: number) {
  if (mean == null || games < rankedMinimum) return;
  return mean < 4 ? "good" : mean >= 4.5 ? "weak" : undefined;
}

function periodGearHref(period: string | undefined, ...args: Parameters<typeof gearHref>) {
  const href = gearHref(...args);
  return args[0] === "emblems" ? href : withStatPeriod(href, period);
}

function itemGroup(item: Item | undefined): ItemGroup {
  if (!item) return "all";
  if (isCookRecipe(item)) return "craft";
  if (item.category === "artifact" || item.category === "support") return "special";
  if (item.category === "radiant") return "radiant";
  return item.category === "component" ? "component" : "completed";
}

function viewFor(view: string | null | undefined, id: string | undefined): ItemGroup {
  if (view && view !== "emblems" && Object.hasOwn(gearGroups, view)) return view as ItemGroup;
  const item = id ? itemMap.get(id) : undefined;
  const kind = itemGroup(item);
  return kind === "craft" || kind === "special" || kind === "radiant" ? kind : "all";
}

function specificItemFilters(item: Item, filters: GearFilters) {
  return gearMatches(item, filters.query) ? filters : { ...filters, query: "" };
}

export function ItemLibrary({ itemId, unitId, initialView, initialFilters, initialPeriod, origin, openBuilds }: {
  itemId?: string; unitId?: string; initialView?: string; initialFilters: GearFilters; initialPeriod?: string;
  origin?: GuideOrigin; openBuilds?: boolean;
}) {
  const { boards } = useGuideReleases();
  const initialGroup = viewFor(initialView, itemId);
  const [selected, setSelected] = useState(itemId && itemMap.has(itemId) ? itemId : defaultSelection(initialGroup, initialFilters));
  const [wearer, setWearer] = useState(unitId && unitMap.has(unitId) ? unitId : "");
  const [group, setGroup] = useState(initialGroup);
  const [showAllWearers, setShowAllWearers] = useState(false);
  useEffect(() => setShowAllWearers(true), []);
  const [savedFilters, setFilters] = usePageReturnView<ItemView>("gearLibraryVisit",
    { ...initialFilters, detailFirst: Boolean(itemId && itemMap.has(itemId)) }, gearPanels);
  const holderOrder = savedFilters.holderOrder ?? "mean";
  const holderSort = { order: holderOrder, onChange: (order: HolderOrder) => setFilters(view => ({ ...view, holderOrder: order })) };
  const filters = Array.isArray(savedFilters.excluded) ? savedFilters : { ...savedFilters, excluded: initialFilters.excluded };
  const { period, selectPeriod } = useClientStatPeriod(initialPeriod);
  const archive = useStatArchive<EquipmentStats>(period, "equipment");
  const itemHref = (...args: Parameters<typeof gearHref>) => periodGearHref(period?.id, ...args);
  const { query, order, excluded } = filters;
  const reverseWearer = unitMap.get(filters.wearer);
  const reverse = isReverseView(group, filters.wearer);
  const ranking = rankedGroup(group) || reverse;
  const clicked = useRef<{ element: HTMLAnchorElement; top: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const beforeSearch = useRef<{ group: ItemGroup; selected: string; top: number } | undefined>(undefined);
  const indexPosition = useRef<{ id: string; top: number } | undefined>(undefined);
  const restoreList = useRef<number | undefined>(undefined);
  const detail = useRef<HTMLElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const { named, recipes } = searchGear(group, query);
  const visible = [...named, ...recipes.map(result => result.item)];
  const item = visible.find(entry => entry.id === selected) ?? visible[0];
  const current = useCurrentEquipment(period ? [] : ranking ? visible : item ? [item] : [],
    !period && ((reverse && group === "all") || item?.category === "emblem"));
  const equipment = period ? archive.status === "ready" ? archive.data : undefined : current.data;
  const specialStats = equipment?.special;
  const statsMessage = !equipment && <p className="gear-empty gear-archive-status" role="status">
    {period ? archive.status === "loading" ? "读取历史战绩…" : "历史战绩读取失败。"
      : current.failed ? <>战绩加载失败。<button className="text-link" onClick={current.retry}>重试</button></> : "读取战绩…"}
  </p>;
  const reverseRows = reverse ? visible.flatMap<ReverseGearRow>(entry => {
    if (!equipment) return [];
    const snapshot = equipment.special.items[entry.id] ? equipment.special : equipment.standard;
    const stats = snapshot.items[entry.id];
    const row = stats?.rows.find(sample => sample.unitId === filters.wearer);
    if (!row || entry.category === "component" || entry.category === "emblem" ||
        !visibleGearSample(entry.category, stats?.totalGames) || !visibleGearSample(entry.category, row.games)) return [];
    const category = snapshot === equipment.standard ? "completed" : entry.category === "radiant" ? "radiant" : "special";
    const minGames = itemSampleMinimum(entry, snapshot);
    return [{ entry, category, sample: gearWearerStats(row, minGames), rankedMinimum: minGames,
      rate: row.games >= minGames ? row.rate : undefined, trait: "" }];
  }) : [];
  if (reverse && group === "all" && !period && equipment?.emblems) {
    const { filterEmblems, emblemSnapshot } = equipment.emblems;
    for (const [trait, stats] of filterEmblems(query)) {
      const entry = itemMap.get(emblemItemId(trait));
      const holder = stats.holders.find(row => row.unitId === filters.wearer);
      if (entry && holder && visibleGearSample("emblem", stats.games) && visibleGearSample("emblem", holder.games)) {
        reverseRows.push({ entry, category: "emblems", sample: holder, rankedMinimum: gearSampleMinimum("emblem", emblemSnapshot.minGames), trait });
      }
    }
  }
  const hasWins = reverseRows.some(({ sample }) => sample.winRate != null);
  const hasRate = reverseRows.some(({ rate }) => rate != null);
  const shownOrder = reverse && !hasWins && (order === "wins" || order === "wins-asc") ? "mean" : order;
  reverseRows.sort((a, b) => compareGearWearerSamples(a.sample, b.sample, shownOrder, 0));
  const reverseGroups: GearGroup[] = group === "all" ? ["completed", "special", "radiant", "emblems"] : [group];
  useLayoutEffect(() => {
    const row = clicked.current;
    clicked.current = null;
    if (row?.element.isConnected) window.scrollBy({ top: row.element.getBoundingClientRect().top - row.top, behavior: "instant" });
  }, [selected]);
  const initialRankReady = !!equipment && group === initialGroup && selected === itemId;
  useEffect(() => {
    if (!initialRankReady || !(rankedGroup(initialGroup) || isReverseView(initialGroup, initialFilters.wearer)) ||
      !itemId || history.state?.gearLibraryVisit?.url === location.href) return;
    const frame = requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(".gear-rank-entry[data-open], .gear-reverse-entry[data-open]");
      if (row && row.getBoundingClientRect().top > window.innerHeight / 2) row.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [initialRankReady, initialFilters.wearer, initialGroup, itemId]);

  useEffect(() => {
    function restore() {
      const params = new URLSearchParams(window.location.search);
      const id = params.get("item") ?? "";
      const next = params.get("parts") ? "all" : viewFor(params.get("view"), id);
      const unit = params.get("unit") ?? "";
      const visit = history.state?.gearLibraryVisit;
      const fromUrl = gearFilters(Object.fromEntries(params));
      const restored = visit?.url === location.href ? { ...fromUrl, ...visit.view, excluded: fromUrl.excluded, wearer: fromUrl.wearer } : fromUrl;
      setSelected(itemMap.has(id) ? id : defaultSelection(next, restored));
      setWearer(unitMap.has(unit) ? unit : "");
      setGroup(next);
      setFilters({ holderOrder: visit?.view?.holderOrder, detailFirst: !!id, ...restored });
      restoreList.current = visit?.url === location.href ? visit.panels?.[0] : undefined;
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [setFilters]);

  useEffect(() => {
    const container = list.current;
    const active = container?.querySelector("[aria-current='true']");
    if (!container || !active) return;
    if (restoreList.current !== undefined) {
      container.scrollTop = restoreList.current;
      restoreList.current = undefined;
      return;
    }
    const bounds = container.getBoundingClientRect(), row = active.getBoundingClientRect();
    if (row.top < bounds.top || row.bottom > bounds.bottom)
      container.scrollTop += row.top - bounds.top;
  }, [item?.id, group, query, savedFilters.detailFirst]);

  function navigate(id: string, next: ItemGroup, nextFilters = filters, nextWearer = wearer) {
    setSelected(id);
    setWearer(nextWearer);
    const href = itemHref(next, nextFilters, { item: id, unit: nextWearer, from: origin?.href });
    if (window.location.pathname + window.location.search !== href)
      window.history.pushState(window.history.state, "", href);
  }

  function changeFilters(next: GearFilters) {
    if (!ranking && !query && next.query) beforeSearch.current = { group, selected, top: list.current?.scrollTop ?? 0 };
    const reset = !next.query && !next.wearer && query && beforeSearch.current?.group === group ? beforeSearch.current : undefined;
    if (reset) {
      beforeSearch.current = undefined;
      restoreList.current = reset.top;
    }
    const selectionChanged = next.wearer !== filters.wearer || (next.query !== query && (!ranking || reverse));
    const id = selectionChanged ? reset?.selected ?? defaultSelection(group, next) : new URLSearchParams(window.location.search).get("item");
    if (selectionChanged) setSelected(id ?? "");
    setFilters(view => ({ ...view, ...next, detailFirst: selectionChanged ? false : view.detailFirst }));
    window.history.replaceState(window.history.state, "", itemHref(group, next, {
      item: id ?? undefined, unit: wearer, from: origin?.href,
    }));
  }

  function clearSearch() {
    changeFilters({ ...filters, query: "" });
    searchBox.current?.focus();
  }

  function openItem(event: MouseEvent<HTMLAnchorElement>, entry: Item, targetGroup?: ItemGroup, showDetail = true) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (list.current && !targetGroup) indexPosition.current = { id: entry.id, top: list.current.scrollTop };
    let nextFilters = filters;
    if (targetGroup) {
      nextFilters = specificItemFilters(entry, filters);
      setGroup(targetGroup);
    }
    setFilters({ ...nextFilters, holderOrder, detailFirst: true });
    navigate(entry.id, targetGroup ?? group, nextFilters);
    if (showDetail && window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => {
        detail.current?.focus({ preventScroll: true });
        detail.current?.scrollIntoView({ block: "start" });
      });
    }
  }

  function returnToIndex() {
    const position = indexPosition.current;
    if (position && position.id === item?.id) restoreList.current = position.top;
    setFilters(view => ({ ...view, detailFirst: false }));
    requestAnimationFrame(() => {
      const active = list.current?.querySelector<HTMLAnchorElement>("a[aria-current=true]");
      (active ?? searchBox.current)?.focus({ preventScroll: true });
      list.current?.closest("aside")?.scrollIntoView({ block: "start" });
    });
  }

  function groupLink(target: GearGroup) {
    if (target === "emblems") return itemHref(target, filters);
    if (target === group) return itemHref(target, filters, { item: selected, unit: wearer, from: origin?.href });
    const matches = filterGear(target, query);
    const active = matches.find(entry => entry.id === selected);
    return itemHref(target, filters, { item: rankedGroup(target) || isReverseView(target, filters.wearer) ? "" : (active ?? matches[0])?.id,
      unit: wearer, from: origin?.href });
  }

  function switchGroup(event: MouseEvent<HTMLAnchorElement>, next: GearGroup) {
    if (next === "emblems" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (next === group) return;
    setFilters(view => ({ ...view, detailFirst: false }));
    setGroup(next);
    navigate(new URL(event.currentTarget.href).searchParams.get("item") ?? "", next);
  }

  function openWearer(event: MouseEvent<HTMLAnchorElement>, id: string, unit: string) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (ranking && selected !== id) {
      clicked.current = { element: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top };
    }
    navigate(id, group, filters, unit);
  }

  function wearerLink(id: string, unit: string) {
    return itemHref(group, filters, { item: id, unit, from: origin?.href });
  }

  function renderIndex(entry: Item, index: number, matches?: Item[]) {
    const isList = group === "craft" || group === "special";
    const parts = isList ? recipeParts(entry) : matches;
    const name = itemName(entry);
    const shortName = isList ? name : shortItemNames.get(name) ?? name;
    return <a key={entry.id} href={itemHref(group, filters, { item: entry.id, unit: wearer, from: origin?.href })}
      aria-current={entry.id === item?.id ? "true" : undefined} title={name} onClick={event => openItem(event, entry)}>
      <ItemIcon item={entry} size={34} defer={index >= 28} />
      <span className="gear-list-name">{shortName === name ? name : <><span aria-hidden="true">{shortName}</span><span className="sr-only">{name}</span></>}
        {!!parts?.length && <small>{parts.map((part, index) => <span key={index}>
          {index > 0 && (isList ? " + " : " · ")}
          {matches?.some(match => match.id === part.id)
            ? <strong className="gear-recipe-match">{itemName(part)}</strong> : itemName(part)}
        </span>)}</small>}
      </span>
    </a>;
  }

  const search = <GearWearerSearch filters={filters} onChange={changeFilters} inputRef={searchBox} label="搜装备、散件或英雄" />;
  const categoryProps = { current: group, filters, hrefFor: groupLink, onNavigate: switchGroup };
  const radiantCount = group === "all" ? reverseRows.filter(row => row.category === "radiant").length : 0;
  const rankedEntries = ranking && !reverse && specialStats ? visible.flatMap(entry => {
    const stats = specialStats.items[entry.id];
    if (!visibleGearSample(entry.category, stats?.totalGames)) return [];
    const holders = stats?.rows.filter(row => !excluded.includes(row.unitId) && unitMap.has(row.unitId) &&
      visibleGearSample(entry.category, row.games)) ?? [];
    const minimum = itemSampleMinimum(entry, specialStats);
    const ranked = rankedWearerEvidence(holders, minimum, minimum, 3, holderOrder);
    return [{ entry, stats, commonOnly: ranked.order === "games", best: ranked.holders, performance: itemPerformance(entry, specialStats) }];
  }).sort((a, b) => compareGearSamples(
    { games: a.stats?.totalGames, mean: a.performance?.mean, winRate: a.performance?.winRate },
    { games: b.stats?.totalGames, mean: b.performance?.mean, winRate: b.performance?.winRate }, order,
  )) : [];
  const referenceOnly = ranking && !reverse && specialStats && visible.find(entry =>
    entry.id === selected && !visibleGearSample(entry.category, specialStats.items[entry.id]?.totalGames));
  const holderModes = new Set(rankedEntries.filter(row => row.best.length).map(row => row.commonOnly ? "usual" : "best"));
  const holderMode = holderModes.size === 1 ? [...holderModes][0] : undefined;
  const holderHeading = holderMode === "usual" ? "使用者 · 按场次" : holderMode === "best" ? "使用者 · 按均名" : "使用者";
  const thresholds = specialStats ? [...new Set(rankedEntries.map(({ entry }) => itemSampleMinimum(entry, specialStats)))] : [];
  const sortProps = { order: shownOrder, onSort: (next: GearOrder) => changeFilters({ ...filters, order: next }) };
  const rankOrders = <GearSortSelect label="装备排行排序" includeWins={!reverse || hasWins} {...sortProps} />;
  return <>
    <div className={"page-heading gear-heading" + (ranking ? " gear-heading-ranked" : "")} data-wearer={reverse || undefined}>
      <h1>装备图鉴</h1>
      {origin && (ranking ? !visible.some(entry => entry.id === selected) : !item) &&
        <a className="text-link gear-origin-fallback" href={origin.href}>← 返回棋盘</a>}
      <div className="gear-catalog-tabs"><GearCategoryNav {...categoryProps} radiantCount={radiantCount} /></div>
      <div className="gear-release-controls">
        <StatPeriodSelect period={period} onChange={selectPeriod} />
      </div>
    </div>
    {reverse && reverseWearer ? <section className="gear-rank" data-wearer id="gear-rankings" aria-label={reverseWearer.name + "的" + gearGroups[group]}>
      <div className="gear-rank-tools" data-reverse>{search}{rankOrders}</div>
      {statsMessage || (reverseRows.length ? <div className="gear-reverse" data-wins={hasWins || undefined} data-rate={hasRate || undefined}>
        <div className="gear-reverse-head" role="group" aria-label="按实戴装备战绩排序">
          <span>装备 <small>{reverseRows.length} 件</small></span>
          <GearSortButton metric="mean" {...sortProps} />
          {hasWins && <GearSortButton metric="wins" {...sortProps} />}
          {hasRate && <span className="gear-wearer-rate">携带率</span>}
          <GearSortButton metric="games" {...sortProps} />
        </div>
        <ul className="gear-rank-list">{reverseGroups.map(category => {
          const rows = reverseRows.filter(row => row.category === category);
          if (!rows.length) return null;
          return <Fragment key={category}>
          {group === "all" && <li className="gear-reverse-group">{gearGroups[category]}</li>}
          {rows.map(({ entry, sample, rankedMinimum, rate, trait }) => {
          const open = selected === entry.id;
          const name = itemName(entry);
          const displayName = category === "radiant" ? name.replace(/^光明版/, "") : name;
          const href = trait ? itemHref("emblems", filters, { trait })
            : itemHref(group, filters, { item: open ? "" : entry.id, unit: wearer, from: origin?.href });
          return <li className="gear-rank-entry gear-reverse-entry" key={entry.id} data-open={open || undefined}>
            <div className="gear-rank-main">
            <ItemInfoButton item={entry} size={34} />
            <a className="gear-reverse-toggle" href={href} aria-expanded={trait ? undefined : open}
              onClick={event => {
                if (trait || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                clicked.current = { element: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top };
                navigate(open ? "" : entry.id, group);
              }}>
              <span className="gear-rank-identity">
                <span className="gear-rank-title" title={name}>{name !== displayName && <span className="sr-only">光明版</span>}{displayName}{entry.category === "support" && <small>辅助装</small>}</span>
                {trait ? <ArrowUpRight aria-hidden="true" size={14} /> : <ChevronDown aria-hidden="true" size={14} />}
              </span>
              <span className="gear-rank-number" data-tone={placementTone(sample.mean, sample.games, rankedMinimum)}>{sample.mean?.toFixed(2)}</span>
              {hasWins && <span className="gear-rank-number">{sample.winRate != null && percent.format(sample.winRate)}</span>}
              {hasRate && <span className="gear-rank-number gear-wearer-rate">{rate != null && gearRateLabel(rate)}</span>}
              <span className="gear-rank-number">{formatGameCount(sample.games)}</span>
            </a></div>
            {open && <div className="gear-rank-detail">
              <ItemReading boards={boards} item={entry} wearer={reverseWearer.id} filters={filters} equipment={equipment} period={period?.id} showAllWearers={showAllWearers}
                onRecipe={openItem} onWearer={(event, unit) => openWearer(event, entry.id, unit)}
                wearerHref={unit => wearerLink(entry.id, unit)} returnHref={itemHref(group, filters, { item: entry.id, unit: wearer })}
                inRanking origin={origin} />
            </div>}
          </li>;
          })}
          </Fragment>;
        })}</ul>
      </div> : <GearCategoryEmpty {...categoryProps} onClear={clearSearch} />)}
    </section> : ranking ? <section className="gear-rank" id="gear-rankings" aria-label={gearGroups[group] + "排行"} data-holder-mode={holderMode}>
      <div className="gear-rank-controls">
        <div className="gear-rank-tools">{search}
          <label className="gear-equipment-order">装备{rankOrders}</label>
          <WearerExclusion units={selectableWearers} excluded={excluded}
            onChange={excluded => changeFilters({ ...filters, excluded })} />
        </div>
      </div>
      {rankedEntries.length > 0 && <div className="gear-holder-order" role="group" aria-label="使用者排序">
        <strong>使用者</strong>
        <button type="button" aria-pressed={holderOrder === "mean"} onClick={() => holderSort.onChange("mean")}>按均名</button>
        <button type="button" aria-pressed={holderOrder === "games"} onClick={() => holderSort.onChange("games")}>常用 · 按场次</button>
        {thresholds.length === 1 && <span>满 {thresholds[0]} 场显示均名</span>}
      </div>}
      {referenceOnly && <div className="gear-rank-detail"><ItemReading boards={boards}
        item={referenceOnly} wearer={wearer} filters={filters}
        onRecipe={openItem} equipment={equipment} period={period?.id} showAllWearers={showAllWearers}
        onWearer={(event, unit) => openWearer(event, referenceOnly.id, unit)} wearerHref={unit => wearerLink(referenceOnly.id, unit)}
        returnHref={itemHref(group, filters, { item: referenceOnly.id, unit: wearer })} origin={origin} />
      </div>}
      {statsMessage || (rankedEntries.length && specialStats ? <>
        <div className="gear-rank-head" role="group" aria-label="按装备战绩排序">
          <span>装备</span>
          <GearSortButton metric="mean" {...sortProps} />
          <GearSortButton metric="wins" {...sortProps} />
          <GearSortButton metric="games" {...sortProps} />
          <span className="gear-holder-heading" title={holderMode === "usual" ? "按携带场数排序" : holderMode === "best" ? "按均名排序" : undefined}>
            {holderHeading}<small>均名 · 场数</small>
          </span>
        </div>
        <ul className="gear-rank-list">{rankedEntries.map(({ entry, stats, commonOnly, best, performance }) => {
          const mean = performance?.mean;
          const minGames = itemSampleMinimum(entry, specialStats);
          const open = selected === entry.id;
          const nextId = open ? "" : entry.id;
          const name = itemName(entry);
          return <li key={entry.id} className="gear-rank-entry" data-open={open || undefined}>
            <div className="gear-rank-row">
              <div className="gear-rank-main">
              <ItemInfoButton item={entry} size={34} />
              <a className="gear-rank-toggle" href={itemHref(group, filters, { item: nextId, unit: wearer, from: origin?.href })}
                aria-expanded={open} aria-label={name + "装备详情"}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
                  event.preventDefault();
                  clicked.current = { element: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top };
                  navigate(nextId, group);
                }}>
                <span className="gear-rank-identity">
                  <span className="gear-rank-title" title={name}>{group === "radiant" ? name.replace(/^光明版/, "") : name}
                    {entry.category === "support" && <small>辅助装</small>}
                  </span>
                  <ChevronDown aria-hidden="true" size={14} />
                </span>
                <span className="gear-rank-number" data-tone={placementTone(mean, stats?.totalGames ?? 0, specialStats.minGames)}><small>均名</small><strong>{mean?.toFixed(2) ?? "—"}</strong></span>
                <span className="gear-rank-number"><small>登顶率</small>{performance?.winRate != null ? percent.format(performance.winRate) : "—"}</span>
                <span className="gear-rank-number"><small>场数</small>{stats?.totalGames !== undefined ? formatGameCount(stats.totalGames) : "—"}</span>
              </a></div>
              <div className="gear-rank-holders" aria-label={commonOnly ? "常用使用者，按场次排序" : "使用者，按均名排序"}>
                {!!best.length && <span className="gear-pick-kind" data-kind={commonOnly ? "usual" : "best"} title={commonOnly ? "按携带场数排序" : "携带至少 " + minGames + " 场，按均名排序"}>{commonOnly ? "按场次" : "按均名"}{thresholds.length > 1 && <small>满 {minGames} 场</small>}</span>}
                {best.length ? best.map(row => {
                  const unit = unitMap.get(row.unitId)!;
                  return <a className={"gear-holder cost-" + unit.cost} key={unit.id} href={wearerLink(entry.id, unit.id)}
                    aria-label={name + " · " + unit.name + "使用战绩"}
                    aria-current={open && wearer === unit.id ? "true" : undefined}
                    onClick={event => openWearer(event, entry.id, unit.id)}>
                    <GameIconImage compact src={unit.image} alt="" width={25} height={25} loading="lazy" />
                    <span>{unit.name}</span><small>{row.games >= minGames && row.mean !== undefined && row.mean.toFixed(2) + " · "}<span>{formatGameCount(row.games)} 场</span></small>
                  </a>;
                }) : <small className="gear-holder-empty">暂无使用者数据</small>}
              </div>
            </div>
            {open && <div className="gear-rank-detail">
              <ItemReading boards={boards} item={entry} wearer={wearer} holderSort={holderSort} filters={filters} onRecipe={openItem} equipment={equipment} period={period?.id} showAllWearers={showAllWearers}
                onWearer={(event, unit) => openWearer(event, entry.id, unit)} wearerHref={unit => wearerLink(entry.id, unit)}
                returnHref={itemHref(group, filters, { item: entry.id, unit: wearer })}
                inRanking origin={origin} />
            </div>}
          </li>;
        })}</ul>
      </> : !referenceOnly && <GearCategoryEmpty {...categoryProps} onClear={clearSearch} />)}
    </section> : <div className="gear-library" data-detail-entry={savedFilters.detailFirst || undefined}>
      <aside className="gear-index" id="gear-rankings" aria-label="选择装备">
        {search}
        {visible.length ? <div className="gear-index-list" data-view={group} ref={list}>
          {named.map((entry, index) => renderIndex(entry, index))}
          {!!recipes.length && <h2 className="gear-recipe-results">可用该散件合成</h2>}
          {recipes.map(({ item, matches }, index) => renderIndex(item, named.length + index, matches))}
        </div> : <GearCategoryEmpty {...categoryProps} onClear={clearSearch} />}
      </aside>
      {item && <section className="gear-detail" ref={detail} tabIndex={-1} aria-labelledby="gear-item-name">
        <button type="button" className="gear-back-to-index text-link" onClick={returnToIndex}>返回装备列表</button>
        {statsMessage}
        <ItemReading boards={boards} key={item.id} item={item} wearer={wearer} filters={filters} onRecipe={openItem} equipment={equipment} period={period?.id} showAllWearers={showAllWearers}
          onWearer={(event, unit) => openWearer(event, item.id, unit)} wearerHref={unit => wearerLink(item.id, unit)}
          returnHref={itemHref(group, filters, { item: item.id, unit: wearer })}
          origin={origin} openBuilds={openBuilds} />
      </section>}
    </div>}
  </>;
}

function ItemReading({ boards, item, wearer, filters, holderSort, onRecipe, onWearer, wearerHref, equipment, period, showAllWearers, inRanking = false, origin, returnHref, openBuilds = false }: {
  boards: AtlasReleases;
  inRanking?: boolean;
  holderSort?: { order: HolderOrder; onChange: (order: HolderOrder) => void };
  openBuilds?: boolean;
  origin?: GuideOrigin;
  item: Item; wearer: string; filters: GearFilters; returnHref: string;
  showAllWearers: boolean;
  equipment: EquipmentStats | undefined; period?: string;
  onRecipe: (event: MouseEvent<HTMLAnchorElement>, entry: Item, targetGroup?: ItemGroup) => void;
  onWearer: (event: MouseEvent<HTMLAnchorElement>, unit: string) => void;
  wearerHref: (unit: string) => string;
}) {
  const reverse = inRanking && !!filters.wearer;
  const excluded = reverse ? [] : filters.excluded;
  const reference = itemReference.items[item.id];
  const snapshot = equipment?.special.items[item.id] ? equipment.special : equipment?.standard;
  // Emblems are keyed by trait and aren't included in archived equipment batches.
  const emblem = item.category === "emblem";
  const entry = emblem && item.traitId && !period ? equipment?.emblems?.emblemSnapshot.emblems[item.traitId] : undefined;
  const stats: Pick<ItemWearers, "totalGames" | "rows"> | undefined = emblem
    ? entry && { totalGames: entry.games, rows: entry.holders }
    : snapshot?.items[item.id];
  const sampled = stats && visibleGearSample(item.category, stats.totalGames) ? stats : undefined;
  const minGames = snapshot ? itemSampleMinimum(item, snapshot) : Infinity;
  const showBuildQuery = item.category === "completed" && item.id !== "TFT_Item_ThiefsGloves";
  const [buildsState, setBuildsState] = useState<"unopened" | "open" | "closed">(openBuilds ? "open" : "unopened");
  const buildsOpen = buildsState === "open";
  const [buildsRevision, setBuildsRevision] = useState(0);
  const [guideUseResult, setGuideUseResult] = useState<{ itemId: string; uses?: ItemGuideUse[] }>();
  const currentGuideUses = guideUseResult?.itemId === item.id ? guideUseResult : undefined;
  const buildsId = useId();
  const wearerTitle = useId();
  const buildsPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!buildsOpen || !window.matchMedia("(max-width: 760px)").matches) return;
    const frame = requestAnimationFrame(() => buildsPanel.current?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [buildsOpen]);
  const requestsReady = useContext(ItemRequestsReady);
  useEffect(() => {
    if (!requestsReady) return;
    const controller = new AbortController();
    itemGuideUses(item.id, controller.signal).then(uses => {
      if (!controller.signal.aborted) setGuideUseResult({ itemId: item.id, uses });
    }).catch(() => {
      if (!controller.signal.aborted) setGuideUseResult({ itemId: item.id });
    });
    return () => controller.abort();
  }, [item.id, requestsReady]);
  const radiant = item.category === "radiant";
  const special = item.category === "artifact" || item.category === "support";
  const cookRecipe = isCookRecipe(item);
  const cookComponent = cookware.has(item.id);
  const known = sampled?.rows.filter(row => !excluded.includes(row.unitId) && unitMap.has(row.unitId) &&
    visibleGearSample(item.category, row.games)) ?? [];
  const suitable = known.some(row => row.mean !== undefined && row.games >= minGames);
  const [localOrder, setLocalOrder] = useState<HolderOrder>();
  const defaultOrder = !inRanking && (radiant || special || emblem) && suitable ? "mean" : "games";
  const order = holderSort?.order ?? localOrder ?? defaultOrder;
  const setOrder = holderSort?.onChange ?? setLocalOrder;
  const wearerTable = useRef<HTMLDivElement>(null);
  const selectedWearer = wearer ? known.find(row => row.unitId === wearer) : undefined;
  const rankedMean = (row: (typeof known)[number]) => row.games >= minGames && row.mean !== undefined ? row.mean : Infinity;
  known.sort(order === "mean"
    ? (a, b) => rankedMean(a) - rankedMean(b) || b.games - a.games
    : (a, b) => b.games - a.games);
  // The browser already has the rows. Send only the initial rows and the linked wearer in HTML.
  const shown = showAllWearers ? known : known.slice(0, initialWearerRows);
  if (!showAllWearers && selectedWearer && !shown.includes(selectedWearer)) shown.push(selectedWearer);
  useEffect(() => {
    if (!showAllWearers || !selectedWearer) return;
    wearerTable.current?.querySelector<HTMLTableRowElement>("tr[data-selected]")?.scrollIntoView({ block: "nearest" });
  }, [item.id, selectedWearer?.unitId, showAllWearers]);
  const maxWearerGames = known.reduce((max, row) => Math.max(max, row.games), selectedWearer?.games || 1);
  const boardUses = new Map<string, ItemBoardUse>();
  const uses = useMemo(() => currentGuideUses?.uses && releasedItemUses(currentGuideUses.uses, item.id, boards),
    [currentGuideUses, item.id, boards]);
  const relevant = (uses ?? []).filter(use => (!reverse || use.unitId === filters.wearer) && unitMap.has(use.unitId) &&
    !(use.sectionId === origin?.sectionId && use.teamId === origin.teamId));
  for (const use of [...relevant.filter(use => use.unitId === wearer), ...relevant.filter(use => use.unitId !== wearer)]) {
    const href = withStatPeriod(guideLink(use.sectionId, use.teamId, reverse ? returnHref : undefined), period);
    const board = boardUses.get(href) ?? {
      href, label: use.boardName, holders: new Set<string>(), unitIds: new Set<string>(), sectionId: use.sectionId, title: use.title,
    };
    board.holders.add(use.unitId);
    for (const id of use.boardUnitIds) board.unitIds.add(id);
    boardUses.set(href, board);
  }
  const guideExamples = new Map<string, { title: string; boards: ItemBoardUse[] }>();
  for (const board of boardUses.values()) {
    const guide = guideExamples.get(board.sectionId) ?? { title: board.title, boards: [] };
    guide.boards.push(board);
    guideExamples.set(board.sectionId, guide);
  }
  const parts = recipeParts(item);
  const builds = item.category === "component" ? season.items.filter(entry => entry.components?.includes(item.id)) : [];
  const withRate = emblem || !radiant && known.some(row => row.rate !== undefined);
  const attributeText = reference?.stats.map(({ value, label }) => value + label).join("、");
  const lines = reference?.description.replace(/\s/g, "") === attributeText ? [] : reference?.description.split(/\n+/).filter(Boolean) ?? [];
  const effect = lines.filter(line => !isGlossary(line)).join("\n");
  const glossary = lines.filter(isGlossary);
  const placement = (special || radiant) && snapshot ? itemPerformance(item, snapshot)?.mean : undefined;
  const showWearers = snapshot && !reverse && (known.length > 0 ||
    !inRanking && (emblem || item.category === "completed" || item.category === "team-size" || item.category === "support"));
  const showBoardUses = guideExamples.size > 0 || !inRanking && showWearers && !emblem;
  const category = categoryNames[item.category ?? ""];
  const attributes = !!reference?.stats.length && <dl className="gear-attributes" aria-label="装备属性">{reference.stats.map(({ label, value }) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;

  function recipeLink(entry: Item, index: number) {
    const group = itemGroup(entry);
    return <a key={entry.id + index} href={periodGearHref(period, group, specificItemFilters(entry, filters), {
      item: entry.id, unit: wearer, from: origin?.href,
    })} onClick={event => onRecipe(event, entry, group)}>
      <ItemIcon item={entry} size={26} />{itemName(entry)}
    </a>;
  }

  function boardLink(board: ItemBoardUse, title?: string) {
    const units = [...new Set([...board.holders, ...board.unitIds])].flatMap(id => unitMap.get(id) ?? []).slice(0, 5);
    const otherHolders = [...board.holders].filter(id => !units.some(unit => unit.id === id));
    return <a key={board.href} className="gear-board-link" href={board.href}>
      <span className="gear-use-name">{title ?? board.label}
        {title && title !== board.label && <small>{board.label}</small>}
      </span>
      <span className="gear-guide-link-label">前往攻略<ArrowUpRight size={14} aria-hidden="true" /></span>
      <span className="gear-board-portraits">{units.map(unit => {
        const holder = board.holders.has(unit.id);
        const label = unit.name + (holder ? "（携带者）" : "");
        return <GameIconImage compact defer key={unit.id} className={"cost-" + unit.cost} data-holder={holder || undefined}
          src={unit.image} alt={label} title={label} width={28} height={28} loading="lazy" />;
      })}
      </span>
      {!!otherHolders.length && <small className="gear-use-holders">其他携带者 {otherHolders.map(id => unitMap.get(id)?.name).join("、")}</small>}
    </a>;
  }

  function showWearerBuilds() {
    setBuildsRevision(revision => revision + 1);
    setBuildsState("open");
    requestAnimationFrame(() => {
      const mobile = window.matchMedia("(max-width: 760px)").matches;
      buildsPanel.current?.scrollIntoView({ block: mobile ? "start" : "nearest" });
      buildsPanel.current?.focus({ preventScroll: true });
    });
  }

  return <>
    {origin && <a className="gear-origin text-link" href={origin.href}>← 返回棋盘</a>}
    <div className="gear-reading-reference">
      <div className="gear-reference-top">
        {!inRanking ? <header className="gear-detail-heading">
          <ItemInfoButton item={item} size={56} />
          <div className="gear-item-identity">
            <h2 id="gear-item-name">{itemName(item)}</h2>
            <div className="gear-item-tags">
              {category && <span className="gear-item-category">{category}</span>}
              {attributes}
            </div>
          </div>
          {snapshot && (special || radiant) && <div className="gear-detail-placement">
            {placement !== undefined && <strong>均名 {placement.toFixed(2)}</strong>}
            <small>{sampled?.totalGames === undefined ? "暂无数据" : formatGameCount(sampled.totalGames) + " 场"}</small>
          </div>}
        </header> : attributes}
        {!!parts.length && <section className="gear-recipe gear-visible-recipe" aria-label="合成配方">
          <span className="gear-recipe-label">合成</span>
          <div>{parts.map((entry, index) => <span key={entry.id + index}>
            {index > 0 && <span aria-hidden="true">+</span>}{recipeLink(entry, index)}
          </span>)}</div>
          {cookRecipe && item.traitId && <a className="gear-emblem-link" href={gearHref("emblems",
            emblemMatches(item.traitId, filters.query) ? filters : { ...filters, query: "" }, {
              trait: item.traitId, unit: wearer,
            })}>{period ? "当前纹章使用者" : "纹章使用者"}</a>}
        </section>}
      </div>
      {effect && <p className="gear-effect">{effect}</p>}
      {!!glossary.length && <details className="gear-glossary"><summary>效果术语</summary><p>{glossary.join("\n")}</p></details>}
      {!reference && <p className="gear-empty">暂无效果资料</p>}
      {showBuildQuery && (!inRanking || reverse) && <div className="gear-build-entry"><button type="button" className="gear-build-toggle" aria-expanded={buildsOpen}
        aria-controls={buildsId} onClick={() => setBuildsState(buildsOpen ? "closed" : "open")}>
        查三件套<ChevronDown size={15} aria-hidden="true" />
      </button></div>}
    </div>
    {showBuildQuery && <div className="gear-build-query" id={buildsId} ref={buildsPanel} tabIndex={-1} hidden={!buildsOpen}>
      {buildsState !== "unopened" && <ConditionalGear key={buildsRevision} lockedItems={[item]} wearer={wearer} wearerIds={sampled?.rows.filter(row => !excluded.includes(row.unitId)).map(row => row.unitId)} active={buildsOpen} period={period} />}
    </div>}
    {(showWearers || showBoardUses) && <div className="gear-reading-body" data-split={!!(showWearers && showBoardUses) || undefined}>
      {showWearers && <section className="gear-wearers" aria-labelledby={wearerTitle}>
          <header className="gear-section-heading">
            <h3 id={wearerTitle}>实战使用者{known.length > 0 && <small className="gear-wearer-count">{known.length} 位</small>}</h3>
            {!!known.length && <select aria-label="实战使用者排序" value={order} onChange={event => setOrder(event.target.value as typeof order)}>
              <option value="games">按场数</option>
              <option value="mean">按均名</option>
            </select>}
          </header>
          {shown.length > 0 && <p className="gear-wearer-threshold">携带满 {minGames} 场显示均名</p>}
          {shown.length ? <>
            <div ref={wearerTable} className="gear-wearer-table-scroll" role="region"
              aria-label="使用者战绩" tabIndex={0}>
            <table className="gear-wearers-table">
              <thead><tr><th scope="col">棋子</th><th scope="col">场数</th>{withRate && <th scope="col">{emblem ? "登顶率" : "携带率"}</th>}<th scope="col">均名</th></tr></thead>
              <tbody>{shown.map((row, index) => {
                const unit = unitMap.get(row.unitId)!;
                const active = unit.id === selectedWearer?.unitId;
                const label = unitLabel(unit);
                const rate = emblem ? row.winRate : row.rate;
                const mean = row.games >= minGames ? row.mean : undefined;
                const tone = mean == null ? undefined : mean <= 3.75 ? "good" : mean <= 4.15 ? "mid" : "low";
                return <Fragment key={unit.id}><tr data-selected={active || undefined}>
                  <th scope="row">
                    <div className="gear-wearer-choice">
                      <a className={"gear-unit cost-" + unit.cost} href={wearerHref(unit.id)}
                        aria-label={"查看" + unit.name + "使用战绩"} aria-current={active ? "true" : undefined}
                        onClick={event => onWearer(event, unit.id)}>
                        <GameIconImage compact defer={index >= initialWearerRows} src={unit.image} alt="" width={32} height={32} loading="lazy" />
                        <span>{label.base}{label.form && <small>{label.form}</small>}</span>
                      </a>
                      <a className="gear-wearer-hero" href={withStatPeriod("/heroes?unit=" + encodeURIComponent(unit.id), period)}
                        title={unit.name + "英雄资料"} aria-label={unit.name + "英雄资料"}>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                    </div>
                  </th>
                  <td className="gear-wearer-games"><span>{row.games < minGames ? row.games : formatGameCount(row.games)}</span>
                    <span className="gear-games-track" aria-hidden="true"><span style={{ inlineSize: `${row.games / maxWearerGames * 100}%` }} /></span>
                  </td>
                  {withRate && <td>{rate == null ? "—" : gearRateLabel(rate)}</td>}
                  <td><span className="gear-wearer-mean" data-tone={tone} title={row.games < minGames ? "满 " + minGames + " 场显示均名" : undefined}>
                    {mean?.toFixed(2) ?? "—"}
                  </span></td>
                </tr>{active && <tr className="gear-wearer-action" data-selected>
                  <td colSpan={withRate ? 4 : 3}><div>
                    {!inRanking && showBuildQuery && <button type="button" aria-controls={buildsId}
                      aria-label={"查" + unit.name + "的三件套"} onClick={showWearerBuilds}>查三件套</button>}
                    <a aria-label={"查" + unit.name + "携带" + itemName(item) + "的阵容"} href={withStatPeriod("/?" + new URLSearchParams({
                      q: unit.name + "携带" + item.name,
                      sort: "category",
                      fromItem: returnHref,
                    }), period)}>查阵容<ArrowUpRight size={14} aria-hidden="true" /></a>
                  </div></td>
                </tr>}</Fragment>;
              })}</tbody>
            </table>
            </div>
          </> : <p className="gear-empty">{emblem && period ? "该批次未收录纹章使用者" :
            sampled?.totalGames && minGames > 1 ? `暂无达到 ${minGames} 场的使用者` : "暂无携带数据"}</p>}
      </section>}

      {showBoardUses && <section className="gear-board-uses" aria-labelledby="gear-guide-title">
        <header className="gear-section-heading">
          <h3 id="gear-guide-title">实戴推荐阵容</h3>
          {!reverse && !!guideExamples.size && <a href={withStatPeriod("/?" + new URLSearchParams({ q: itemName(item) + "能玩什么", sort: "category", fromItem: returnHref }), period)}>找阵容</a>}
        </header>
        {guideExamples.size ? <ul>{[...guideExamples].slice(0, 5).map(([sectionId, { title, boards }]) => {
          const [first, ...others] = boards;
          return <li key={sectionId}>
            {boardLink(first, title)}
            {others.length > 0 && <details className="gear-guide-variants">
              <summary aria-label={title + "的其他棋盘（" + others.length + "）"}>其他棋盘（{others.length}）</summary>
              <div>{others.map(board => boardLink(board))}</div>
            </details>}
          </li>;
        })}</ul> : <p className="gear-empty" role="status">{!currentGuideUses ? "正在读取实戴阵容…" :
          currentGuideUses.uses ? "暂无实戴阵容" : "暂时无法读取实戴阵容"}</p>}
      </section>}
    </div>}
    {cookComponent && !!builds.length && <section className="gear-cook-results" aria-labelledby="gear-cook-title">
      <h3 id="gear-cook-title">可合成装备</h3>
      <ul>{builds.map(entry => <li key={entry.id}>
        <a href={periodGearHref(period, "craft", specificItemFilters(entry, filters), { item: entry.id, unit: wearer, from: origin?.href })}
          onClick={event => onRecipe(event, entry, "craft")}>
          <ItemIcon item={entry} size={32} />
          <span>{itemName(entry)}<small>{recipeParts(entry).map(itemName).join(" + ")}</small></span>
        </a>
      </li>)}</ul>
    </section>}
    {!cookComponent && !!builds.length && <details className="gear-recipe gear-recipe-options">
      <summary>可合成装备</summary>
      <div>{builds.map(recipeLink)}</div>
    </details>}
  </>;
}
