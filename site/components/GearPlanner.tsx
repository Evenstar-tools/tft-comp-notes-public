"use client";

import { ArrowLeft, ChevronRight, Search, X } from "lucide-react";
import Image from "next/image";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import gearIndex from "@/.gear-index/index.json";
import currentPatch from "@/data/current-patch.json";
import type { WearerSnapshot } from "@/data/item-wearers";
import { currentWearerSnapshot, gearSampleMinimum } from "@/domain/gear-wearer";
import { equipmentLabel } from "@/domain/guide-equipment";
import { guideConditionName } from "@/domain/guide-equipment-conditions";
import { boardLevel, guideActionSummary, guideBoardName, guideLink } from "@/domain/guide-reading";
import { boardTitle } from "@/domain/guide-families";
import { boardDetailName } from "@/domain/board-label";
import { compTiers, type OverviewTiersByBoard } from "@/domain/comp-overview";
import { exactGuideUnits, guideSearchKey, guideWearerQuery, splitGuideConditions } from "@/domain/guide-search";
import { gearFilterView, inventoryItemKey, inventoryLimit as maximum, selectableGear, type GearSlot } from "@/domain/gear-planner";
import { pickBoards, suggestBoards, type PickEntry, type PickResult } from "@/domain/gear-suggestions";
import { itemLink } from "@/domain/links";
import { makeItemSearchTerms } from "@/domain/item-search";
import type { Item, Season, Team } from "@/domain/types";
import type { Section } from "@/domain/document";
import { homeCardTarget, homeGuideReturn } from "@/lib/home-position";
import { ItemIcon } from "./ItemIcon";
import "./gear-planner.css";

const tabs = { completed: "成装", component: "散件", artifact: "神器定阵" };
type Tab = keyof typeof tabs;
const examples = [
  ["TFT_Item_GuinsoosRageblade", "TFT_Item_RecurveBow", "TFT_Item_RecurveBow"],
  ["DA_Artifact_LichBane"],
  ["TFT_Item_SpearOfShojin", "TFT_Item_TearOfTheGoddess"],
];

const gearParts: Record<string, string> = gearIndex.parts;

function useArtifactStats(id?: string) {
  const [data, setData] = useState<WearerSnapshot["items"]>();
  const [failed, setFailed] = useState(false);
  const key = id && gearParts[id];
  const current = currentWearerSnapshot(gearIndex.special, currentPatch);
  useEffect(() => {
    if (!key || data || failed || !current) return;
    let live = true;
    import(`../.gear-index/chunks/${key}.json`).then(part => {
      if (live) setData(part.default);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [key, data, failed, current]);
  const min = gearSampleMinimum("artifact", gearIndex.special.minGames);
  const stats = useMemo(() => id && data && current ?
    data[id]?.rows.filter(row => row.games >= min && Number.isFinite(row.mean)) ?? [] : [], [data,id,min,current]);
  return { stats, loading: key && current && !data && !failed, failed, retry: () => setFailed(false), min };
}

function slotSummary(slots: GearSlot[]) {
  const byUnit = new Map<string,string[]>();
  for (const slot of slots) {
    const name = slot.member.unit.name;
    const group = byUnit.get(name) ?? [];
    group.push(equipmentLabel(slot.item));
    byUnit.set(name,group);
  }
  return [...byUnit].map(([name,items]) => name + " " + items.join("、")).join(" · ");
}

function Result({ result, artifact, items, from, count, tier }: {
  result: PickResult; artifact?: Item; items: Map<string,Item>; from: string; count: number; tier?: string;
}) {
  const {section,team,fit,options,use,required,next,kind} = result;
  const key = "build-" + team.id;
  const fullTitle = boardTitle(section, team);
  // A non-primary board can append its entire stage name to the guide title.
  // Keep the stage on the level line, but retain dedicated carry names.
  const title = fullTitle.startsWith(section.title + " · ") ? section.title : fullTitle;
  const ranking = compTiers.find(row => row.id === tier);
  const population = boardLevel(section, team);
  const stage = team.ownerBoardTitle || boardDetailName(guideBoardName(team), population, title);
  const holders = fit ? [fit,...options.filter(o => o !== fit)] : [];
  const unit = fit?.member.unit ?? use.ready[0]?.member.unit ?? use.crafted[0]?.member.unit ?? use.partial[0]?.slot.member.unit;
  const description = guideActionSummary(result.opening, 57);
  const action = guideActionSummary(result.action, 72);
  const missing = next && items.get(next);
  const matched = use.covered + Number(!!artifact);
  const ready = matched - use.partial.length;
  const evidence = fit?.source === "worn" ? "原盘已带" : fit?.source === "guide" || result.general
    ? (fit?.rule?.kind === "required" ? "攻略定阵" : "攻略推荐") : "携带者参考";
  const sample = (holder: typeof options[number]) => holder.sample?.mean !== undefined &&
    <small>{holder.sample.mean.toFixed(2)} · {holder.sample.games.toLocaleString("en-US")} 场</small>;
  return <article className="pick-result" id={"guide-card-" + key}>
    <a className="pick-target" data-home-board={team.id} href={guideLink(section, team.id, homeGuideReturn(from, key, team.id))}>
      {unit?.image && <Image unoptimized src={smallPortrait(unit.image)} alt="" className={"guide-piece-portrait cost-" + unit.cost} width={38} height={38}/>}
      <span><strong>{title}</strong><small>{ranking && <b className="pick-tier" data-tier={tier}>{ranking.label} · </b>}{population} 级 · {kind}{stage && stage !== "成型" && stage !== kind && stage !== title ? " · " + stage : ""}</small></span>
      <b data-full={ready === count && (!artifact || result.confidence > 1) && !required.length && tier !== "trap"}>
        {artifact && count === 1 ? evidence : <>
          {ready ? "可用 " + ready + "/" + count : "待合 " + use.partial.length + "/" + count}
          {!!ready && !!use.partial.length && <small>待合 {use.partial.length}</small>}
        </>}
      </b>
      <ChevronRight size={17} aria-hidden/>
    </a>
    {artifact && <div className="pick-holders">
      {count > 1 && <small>{evidence}</small>}
      {holders.slice(0,3).map(h => <div key={h.member.piece.instanceId}>
        {h.member.unit.image && <Image unoptimized src={smallPortrait(h.member.unit.image)} alt=""
          className={"guide-piece-portrait cost-" + h.member.unit.cost} width={25} height={25}/>}
        <span>{h.member.unit.name} · <span className="pick-swap">
          {h.swapped ? (h.replaced ? "换下" : "可换下") + equipmentLabel(h.swapped.item) :
            h.source === "worn" ? "已佩戴" : "有空位"}</span></span>
        {sample(h)}
      </div>)}
      {!fit && <p>攻略未指定携带者</p>}
    </div>}
    {!!use.ready.length && <p><b>已备</b><span>{slotSummary(use.ready)}</span></p>}
    {!!use.crafted.length && <p><b>可合</b><span>{slotSummary(use.crafted)}</span></p>}
    {use.partial.map(({slot, missing}, i) => {
      const held = items.get(slot.parts[0] === missing ? slot.parts[1] : slot.parts[0])!;
      const need = items.get(missing)!;
      return <p key={i}><b>待合</b><span><ItemIcon item={held} size={18}/>{held.name} → {slot.member.unit.name} · {equipmentLabel(slot.item)}<span className="pick-lacks">（缺{need.name}）</span></span></p>;
    })}
    {missing && <p><b>再拿</b><span><ItemIcon item={missing} size={18}/>{missing.name}</span></p>}
    {!!use.unused.length && <p className="pick-note"><b>多余</b><span>{use.unused.map(id=>items.get(id)?.name).join("、")}</span></p>}
    {!!required.length && <p className="pick-required"><b>还需</b><span>{required.map(group => group.map(guideConditionName).join("或")).join("、")}</span></p>}
    {description && !action.includes(description) && <p className="pick-note"><b>思路</b><span>{description}</span></p>}
    {action && <p className="pick-note pick-action"><b>节奏</b><span>{action}</span></p>}
  </article>;
}

export default function GearPlanner({ season, entries, heroEntries, value, focus, onChange, onClose, from, canSuggest, tiers }: {
  season: Season; entries: PickEntry[]; heroEntries: PickEntry[];
  value: string; focus: string; onChange: (value: string, focus: string) => void; onClose: () => void; from: string;
  canSuggest: (section: Section, team: Team) => boolean;
  tiers: OverviewTiersByBoard;
}) {
  const {items, selectable, terms} = useMemo(() => {
    const items = new Map(season.items.map(i=>[i.id,i]));
    const selectable = season.items.filter(selectableGear);
    return {items, selectable, terms: makeItemSearchTerms(selectable, item=>[item.name, equipmentLabel(item)])};
  },[season]);
  const inventory = useMemo(() => {
    const picked: Item[] = [];
    for (const key of value.split(".").slice(0,maximum)) {
      const item = selectable.find(i => inventoryItemKey(i) === key);
      if (item && !(item.category === "artifact" && picked.some(i => i.category === "artifact"))) picked.push(item);
    }
    return picked;
  }, [selectable,value]);
  const artifact = inventory.find(i=>i.category === "artifact");
  const [tab, setTab] = useState<Tab>(artifact || value === "artifact" ? "artifact" : inventory[0]?.category === "component" ? "component" : "completed");
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState(false);
  const unitInput = useRef<HTMLInputElement>(null);
  const [limit, setLimit] = useState(8);
  const {stats,loading,failed,retry,min} = useArtifactStats(artifact?.id);
  const boards = useMemo(() => pickBoards([...entries, ...heroEntries],season,currentPatch.build), [entries,heroEntries,season]);
  const results = useMemo(() => suggestBoards(boards.filter(({ section, team }) => canSuggest(section, team)),
    inventory, stats, focus.trim(), tiers, season.units), [boards, inventory, stats, focus, canSuggest, tiers, season.units]);
  const restoredCard = useRef<string | null>(null);
  useEffect(() => {
    if (loading) return;
    const target = homeCardTarget(window.location.hash);
    if (!target?.board || target.card === restoredCard.current) return;
    const index = results.findIndex(row => row.team.id === target.board);
    if (index < 0) return;
    // The results load after the homepage's normal return-position handler.
    // Reveal the page containing the linked board before scrolling to it.
    const frame = requestAnimationFrame(() => {
      if (index >= limit) {
        setLimit(Math.ceil((index + 1) / 8) * 8);
        return;
      }
      restoredCard.current = target.card;
      const card = document.getElementById(target.card);
      card?.querySelector<HTMLAnchorElement>(".pick-target")?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, limit, results]);
  const needle = guideSearchKey(filter);
  const choices = selectable.filter(item => needle ? terms(item).some(name => guideSearchKey(name).includes(needle)) : item.category === tab);
  const { text, wearer, wearers } = gearFilterView(focus);
  const heroes = exactGuideUnits(season.units, text);
  const hero = heroes.length === 1 ? heroes[0] : undefined;
  const wearable = [...new Set(inventory.filter(i => i.category !== "component"))];
  const selected = wearer && wearable.find(item => terms(item).some(term => guideSearchKey(term) === guideSearchKey(wearer.item)));
  function refine(unit: string) {
    onChange(value, unit);
    setLimit(8);
  }
  function change(list: Item[]) {
    const unit = splitGuideConditions(focus).map(term => {
      const condition = guideWearerQuery(term);
      if (!condition || list.some(i => terms(i).some(name =>
        guideSearchKey(name) === guideSearchKey(condition.item)))) return term;
      return condition.unit;
    }).join(" + ");
    setLimit(8);
    onChange(list.map(inventoryItemKey).join(".") || (tab === "artifact" ? "artifact" : "pick"), list.length ? unit : "");
  }
  function add(item: Item) {
    const kept = item.category === "artifact" ? inventory.filter(i=>i.category !== "artifact") : inventory;
    if (kept.length >= maximum) return;
    change([...kept,item]);
    setFilter("");
    setTab(item.category as Tab);
    setExpanded(true);
  }
  return <section className="gear-planner" aria-label="装备选阵">
    <div className="pick-top">
      <h2>装备选阵</h2>
      <button type="button" onClick={onClose}><ArrowLeft size={15} aria-hidden/>返回阵容</button>
    </div>
    <div className="pick-workspace">
      <div className="pick-input">
        <div className="pick-row">
          <h3>已有装备 <small>{inventory.length} / {maximum}</small></h3>
          <button type="button" disabled={!inventory.length && !filter && !focus}
            onClick={() => {change([]);setFilter("");setExpanded(false);}}>清空</button>
        </div>
        <div className="pick-bag" aria-live="polite">
          {!inventory.length && (focus ? <button type="button" onClick={() => refine("")} aria-label={"移除" + focus}>
            {focus}<X size={14} aria-hidden />
          </button> : <span>点下方装备加入，散件和成装可重复选</span>)}
          {inventory.map((item,i) => <button type="button" key={i} onClick={()=>change(inventory.filter((_,n)=>n!==i))}
            title={"移除" + item.name} aria-label={"移除" + item.name}>
            <ItemIcon item={item} size={23}/>{equipmentLabel(item)}<X size={13} aria-hidden/>
          </button>)}
        </div>
        {!!inventory.length && <button className="pick-toggle" type="button" aria-expanded={expanded}
          aria-controls="pick-controls" onClick={() => setExpanded(!expanded)}>
          {expanded ? loading ? "收起装备栏" : "收起装备栏 · " + results.length + " 套" : "添加装备或散件"} <ChevronRight size={16} aria-hidden />
        </button>}
        <div id="pick-controls" data-collapsed={!!inventory.length && !expanded || undefined}>
          <div className="pick-tabs" role="group" aria-label="装备类别">
            {(Object.keys(tabs) as Tab[]).map(t=><button key={t} type="button" aria-pressed={t===tab && !needle}
              onClick={()=>{setTab(t);setFilter("");}}>{tabs[t]}</button>)}
          </div>
          <label className="pick-search"><Search size={16} aria-hidden/>
            <input type="search" value={filter} placeholder="搜装备或简称，如羊刀、巫妖" aria-label="搜索可选装备"
              onChange={e=>setFilter(e.target.value)} onKeyDown={e=>{
                if(e.key==="Enter" && !e.nativeEvent.isComposing && choices[0])add(choices[0]);
              }}/>
          </label>
          <div className="pick-icons">
            {choices.map(item=>{
              const n = inventory.filter(i=>i.id===item.id).length;
              return <button key={item.id} type="button" data-picked={!!n || undefined} title={item.name}
                aria-label={"选择" + item.name} onClick={()=>add(item)}
                disabled={inventory.length===maximum && !(artifact && item.category==="artifact")}>
                <ItemIcon item={item} size={33}/>{!!n && <b>{n}</b>}
              </button>;
            })}
          </div>
          {!choices.length && <p className="pick-note">没有找到这件装备，试试其他简称。</p>}
          {inventory.length===maximum ? <p className="pick-note">已选满，点上方装备移除。</p> :
            tab === "artifact" && <p className="pick-note">一次比较一件神器，点其他神器可替换。</p>}
        </div>
        <details>
          <summary>如何选阵</summary>
          <p>可用按手里的件数算，包括能直接合成的散件。待合还缺另一件散件。梯队沿用本版标记。先分配已有成装，再用剩下的散件合成，优先凑出更多整件。每件只用一次，缺一件时优先提示主 C 和主坦。</p>
          <p>优先展示原盘已有和攻略指定的神器。其他搭配参考本版本携带者战绩，至少 {min} 场，优先主 C 和主坦，同档优先千场以上。每套攻略保留一张最匹配的盘。</p>
          <p>“换下”按攻略指定。“可换下”按手中装备搭配，能用的件数相同时优先保留成装和可合装备，再从原盘最后一件普通成装开始替换。均名和场数只统计携带者。</p>
        </details>
      </div>
      <div className="pick-output">
        {!inventory.length ? <div className="pick-examples">
          <h3>试试这些开局</h3>
          {examples.map(ids=>{
            const kit = ids.flatMap(id=>items.get(id) ?? []);
            return kit.length === ids.length && <button type="button" key={ids[0]} onClick={()=>{
              setTab(kit[0].category as Tab);setFilter("");setExpanded(false);change(kit);
            }}>
              <span>{kit.map((i,n)=><ItemIcon key={n} item={i} size={29}/>)}</span>
              <strong>{kit.map((item, i) => <span key={i}>{i ? " + " : ""}{equipmentLabel(item)}</span>)}</strong><ChevronRight size={16} aria-hidden/>
            </button>;
          })}
        </div> : <>
          <div className="pick-row pick-filters">
            <h3 aria-live="polite">{artifact ? "神器定阵" : "适配阵容"} <small>{loading ? "核对中" : results.length + " 套"}</small></h3>
            <input ref={unitInput} type="search" placeholder="筛阵容、棋子" aria-label="筛选适配阵容" value={text} maxLength={36}
              onChange={e => refine(e.target.value)}/>
            {hero && !!wearable.length && (!wearer || selected) ? <div className="pick-worn" role="group" aria-label={hero.name + "装备筛选"}>
              <button type="button" aria-pressed={!wearer} onClick={() => refine(text)}>{hero.name}在场</button>
              {wearable.map(item => <button key={item.id} type="button"
                aria-pressed={selected === item}
                onClick={() => refine(text.trim() + (wearer?.carry ? "主C携带" : "携带") + equipmentLabel(item))}>
                <ItemIcon item={item} size={19} />{wearer?.carry && "主C"}带{equipmentLabel(item)}
              </button>)}
            </div> : !!wearers.length && <div className="pick-worn">
              <button type="button" onClick={() => refine(text)} title="取消携带条件">
                {wearers.map(w => w.unit + (w.carry ? "主C带" : "带") + w.item).join("、")}<X size={14} aria-hidden />
              </button>
            </div>}
          </div>
          {artifact && <p className="pick-caption"><a href={itemLink(artifact.id)}>{artifact.name} ↗</a>
            {failed ? <> 携带者战绩未加载 <button type="button" onClick={retry}>重试</button></> :
              loading ? " 正在读取携带者战绩…" : stats.length ?
                " · " + currentPatch.label + " 全阵容携带均名与场数（不代表本盘）" : " · 暂无本版足量携带记录"}</p>}
          {!loading && !results.length && <div className="pick-empty" role="status">
            <p>{wearer ? "没有" + wearer.unit + "带" + wearer.item + "的适配盘。" : focus ? "没有符合筛选的适配盘。" : "当前没有匹配的攻略，换件装备试试。"}</p>
            {focus && <button type="button" onClick={() => { refine(""); unitInput.current?.focus(); }}>清除筛选，保留装备</button>}
          </div>}
          <div className="pick-list">
            {results.slice(0,limit).map(result=><Result key={result.team.id} result={result} artifact={artifact}
              items={items} from={from} count={inventory.length} tier={tiers[result.team.id]}/>)}
          </div>
          {results.length>limit && <button className="pick-more" type="button" onClick={()=>setLimit(limit+8)}>查看更多阵容</button>}
        </>}
      </div>
    </div>
  </section>;
}
