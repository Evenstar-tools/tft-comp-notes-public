"use client";

import { useMemo, useState } from "react";
import { season } from "@/data";
import type { Unit } from "@/domain/types";
import { unitSearchNames } from "@/domain/unit-search.mjs";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import { exactUnits, planChanges, planCosts, planHref, planPopulation, readPlan, splitTraitSearch,
  type PickedUnit, type TraitPlan } from "@/domain/trait-planner";
import "./trait-planner.css";

const heroes = season.units.map(unit => ({ unit, names: unitSearchNames(unit).map(name => name.toLowerCase()) }));
const label = (t: { name: string; level: number; countMode?: string }) =>
  t.level + (t.countMode === "stars" ? "星 " : " ") + t.name;

function Portrait({ unit }: { unit: Unit }) {
  return <img src={smallPortrait(unit.image)} alt="" width={32} height={32} className={"cost-" + unit.cost} />;
}

export function TraitPlanner({ initial }: { initial: string }) {
  const [plan, setPlan] = useState(() => readPlan(new URLSearchParams(initial), season.units));
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState<"done" | "manual">();
  const { picks, replace, maxCost, candidate = "" } = plan;
  const population = planPopulation(picks);
  const { current, choices: allChoices } = useMemo(() => planChanges(plan, season.units, season.traits), [plan]);
  const filter = candidate.trim().toLowerCase();
  const choices = allChoices.filter(row => filter
    ? unitSearchNames(row.unit).some(name => name.toLowerCase().includes(filter))
    : row.gained.length > 0);
  const terms = splitTraitSearch(query);
  const selected = new Set(picks.map(p => p.unit.nameEn));
  const phrase = query.trim().toLowerCase();
  const matches = terms.length > 1 && !heroes.some(({ names }) => names.includes(phrase))
    ? exactUnits(terms, season.units) : heroes.filter(({ names }) =>
    !terms.length || names.some(name => name.includes(phrase))).map(row => row.unit);
  const available = matches.filter(unit => !selected.has(unit.nameEn)
    && planPopulation([...picks, { unit, stars: 1 }]) <= 10);
  const showAll = expanded || Boolean(phrase) || !picks.length;
  const shareHref = planHref(plan);
  function change(next: TraitPlan) {
    history.replaceState({ ...history.state }, "", planHref(next));
    setPlan(next);
    setCopy(undefined);
  }
  function update(next: PickedUnit[]) {
    change({ picks: next, replace: "", maxCost });
    setQuery("");
    setExpanded(false);
  }
  function add(units: Unit[]) {
    update([...picks, ...units.map(unit => ({ unit, stars: 1 as const }))]);
  }
  return <section className="trait-plan" aria-label="补位试算">
    <header><h1>补位试算</h1><a href="/traits">羁绊速查</a>
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(new URL(shareHref, location.origin).href); setCopy("done"); }
        catch { setCopy("manual"); }
      }}>{copy === "done" ? "链接已复制" : "复制链接"}</button></header>
    {copy === "manual" && <input aria-label="手动复制补位链接" readOnly value={new URL(shareHref, location.origin).href}
      onFocus={event => event.target.select()} />}
    <div className="trait-plan-layout">
      <div>
        <div className="tp-bar"><h2>场上 · {population} 人口</h2>
          {picks.length > 0 && <button type="button" onClick={() => update([])}>清空</button>}</div>
        <ul className="tp-roster">{picks.map(({ unit, stars }) =>
          <li key={unit.id}><Portrait unit={unit} /><span>{unit.name}</span>
            <select aria-label={unit.name + "星级"} value={stars} onChange={event => {
              const value = Number(event.target.value) as PickedUnit["stars"];
              change({ ...plan, picks: picks.map(p => p.unit.id === unit.id ? { unit, stars: value } : p) });
            }}>{[1, 2, 3].map(n => <option key={n} value={n}>{n} 星</option>)}</select>
            <button type="button" aria-label={"移除" + unit.name} onClick={() => update(picks.filter(p => p.unit.id !== unit.id))}>×</button>
          </li>)}</ul>
        {!!current.length && <p className="tp-active">已开　{current.map(label).join(" · ")}</p>}
        {population < 10 && <>
          <div className="tp-find">
            <input type="search" aria-label="添加场上英雄" placeholder="加英雄，如 寒冰 宝石 俄洛伊"
              value={query} onChange={event => setQuery(event.target.value)} />
            {!query && picks.length > 0 && <button type="button" aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}>{expanded ? "收起" : "选人"}</button>}
          </div>
          {showAll && <>
            {terms.length > 1 && available.length > 1 &&
              planPopulation([...picks, ...available.map(unit => ({ unit, stars: 1 as const }))]) <= 10 &&
              <button className="tp-add-all" type="button" onClick={() => add(available)}>全部加入 · {available.length} 人</button>}
            {available.length ? <div className="tp-pool">{available.map(unit =>
              <button key={unit.id} type="button" aria-label={"添加" + unit.name} onClick={() => add([unit])}>
                <Portrait unit={unit} />{unit.name}
              </button>)}</div> : <p role="status">{matches.length ? "已在场或人口不足" : "未能确定英雄，请逐个搜索选择。"}</p>}
          </>}
        </>}
        <p className="tp-note">只算固有职业与阵营。合奏、纹章和任务档位另计。补入按 1 星试算。</p>
      </div>
      {picks.length > 0 && <div>
        <div className="tp-bar"><h2>{replace ? "换人" : "补位"}</h2>
          <select aria-label="选择下场英雄" value={replace} onChange={event => change({ ...plan, replace: event.target.value })}>
            <option value="">加人口</option>
            {picks.map(({ unit }) => <option key={unit.id} value={unit.id}>换下{unit.name}</option>)}
          </select>
          <select aria-label="补位费用上限" value={maxCost} onChange={event => change({ ...plan, maxCost: Number(event.target.value) })}>
            {planCosts.map(cost => <option key={cost} value={cost}>{cost === 7 ? "全部费用" : cost + " 费以内"}</option>)}
          </select>
        </div>
        {(replace || population < 10) && <input className="tp-filter" type="search" aria-label="指定补位英雄"
          placeholder="查指定英雄，核对得失" value={candidate} maxLength={48} onChange={event => change({ ...plan, candidate: event.target.value })} />}
        {!choices.length && <p role="status">{population === 10 && !replace ? "已满 10 人口，请选一名下场英雄。" :
          filter ? "没有匹配人选，请核对费用、人口和场上英雄。" : "没有能新开或提升羁绊的英雄，可更换下场人选或调整费用。"}</p>}
        <ul className="tp-options">{choices.map(({ unit, next, gained, lost }) =>
          <li key={unit.id}>
            <a href={"/heroes?unit=" + encodeURIComponent(unit.id)} aria-label={"查看" + unit.name}><Portrait unit={unit} /></a>
            <div><b>{unit.name}</b> · {unit.cost} 费{unit.unlock && <a href={"/heroes?unit=" + encodeURIComponent(unit.id)}>需解锁 ↗</a>}
              <p>{gained.map(label).join(" · ") || (lost.length ? "无新增羁绊" : "档位不变")}</p>
              {lost.length > 0 && <p className="tp-loss">失去 {lost.map(t => label(t) + (t.to ? " → " + t.to : "")).join(" · ")}</p>}
            </div>
            <button type="button" aria-label={(replace ? "换上" : "补上") + unit.name} onClick={() => update(next)}>{replace ? "换上" : "补上"}</button>
          </li>)}</ul>
      </div>}
    </div>
  </section>;
}
