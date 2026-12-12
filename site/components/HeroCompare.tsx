"use client";

import { useEffect, useRef, useState } from "react";
import { Columns2, X } from "lucide-react";
import { season, traitMap, unitMap } from "@/data";
import { compareWith, portraitIndex, restoreComparison, type HeroComparison } from "@/domain/hero-comparison";
import { traitLibraryLink } from "@/domain/library-navigation";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import type { Unit } from "@/domain/types";
import { unitSearchNames } from "@/domain/unit-search.mjs";
import { unlockText } from "@/domain/unlocks";
import "./hero-compare.css";

const shelfKey = "tft-compare:" + season.id;
const portraits = portraitIndex(season.units);
const options = season.units.map(unit => ({
  unit, names: unitSearchNames(unit).map(name => name.toLowerCase()),
})).sort((a, b) => a.unit.cost - b.unit.cost);

function readShelf(): HeroComparison {
  try {
    return restoreComparison(JSON.parse(sessionStorage.getItem(shelfKey) ?? "null"), unitMap);
  } catch {
    return { open: false, ids: [] };
  }
}

function Profile({ unit, shared, remove }: { unit: Unit; shared: string[]; remove: () => void }) {
  const condition = unlockText(unit);
  return <article className={"hc-entry cost-" + unit.cost} aria-label={unit.name + "常规资料"}>
    <header>
      <img src={smallPortrait(unit.image)} width={40} height={40} alt="" />
      <div>
        <a href={"/heroes?" + new URLSearchParams({ unit: unit.id })}>{unit.name} ↗</a>
        <span>{unit.cost} 费{unit.mana && "　法力 " + unit.mana}</span>
      </div>
      <button type="button" aria-label={"移除对照中的" + unit.name} onClick={remove}><X size={16} aria-hidden /></button>
    </header>
    <div className="hc-traits">{unit.traits.map(id => <a key={id} data-shared={shared.includes(id) || undefined}
      href={traitLibraryLink(id)}>{traitMap.get(id)?.name}</a>)}</div>
    {condition && <p className="hc-unlock"><b>解锁</b>　{condition}</p>}
    <p><b>{unit.abilityName || "常规技能"}</b>　{unit.ability}</p>
    <div className="hc-links">
      <a href={"/items?" + new URLSearchParams({ view: "completed", wearer: unit.id })}>实战装备</a>
      <a href={"/emblems?" + new URLSearchParams({ wearer: unit.id })}>纹章适配</a>
    </div>
  </article>;
}

export function HeroCompare() {
  const [shelf, setShelf] = useState<HeroComparison>();
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1200px)");
    const restore = () => setShelf(wide.matches ? readShelf() : undefined);
    function onPortrait(event: MouseEvent) {
      if (!wide.matches || event.defaultPrevented || event.button !== 0 || !event.shiftKey ||
          event.ctrlKey || event.altKey || event.metaKey || !(event.target instanceof HTMLImageElement) ||
          !event.target.closest("#main") || event.target.closest(".hero-compare,dialog,[contenteditable]")) return;
      const id = portraits.get(event.target.getAttribute("src") ?? "");
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      setShelf(previous => ({ open: true, ids: compareWith(previous?.ids ?? [], id) }));
    }
    restore();
    wide.addEventListener("change", restore);
    window.addEventListener("pageshow", restore);
    document.addEventListener("click", onPortrait, true);
    return () => {
      wide.removeEventListener("change", restore);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("click", onPortrait, true);
    };
  }, []);

  useEffect(() => {
    if (!shelf) return;
    try { sessionStorage.setItem(shelfKey, JSON.stringify(shelf)); }
    catch { /* The current page still works when browser storage is unavailable. */ }
  }, [shelf]);

  if (!shelf) return null;
  const { open, ids } = shelf;
  const selected = ids.map(id => unitMap.get(id)!);
  const shared = selected.length === 2 ? selected[0].traits.filter(id => selected[1].traits.includes(id)) : [];
  const term = query.trim().toLowerCase();
  const results = options.filter(({ unit, names }) => !ids.includes(unit.id) && names.some(name => name.includes(term)));
  function choose(unit: Unit) {
    setShelf({ open: true, ids: compareWith(ids, unit.id) });
    setQuery("");
    search.current?.focus();
  }
  function toggle() {
    const params = new URLSearchParams(location.search);
    const current = params.get("unit") || params.get("wearer");
    setShelf({ open: !open, ids: !open && !ids.length && current && unitMap.has(current) ? [current] : ids });
    setQuery("");
    requestAnimationFrame(() => (open ? trigger : search).current?.focus());
  }

  return <aside className="hero-compare" aria-label="英雄对照" data-open={open || undefined}>
    <button ref={trigger} className="hc-trigger" type="button" aria-expanded={open} aria-controls="hero-comparison"
      title="Shift + 点击英雄头像加入对照" onClick={toggle}>
      <Columns2 size={16} aria-hidden />{open ? "收起对照" : "英雄对照"}
      {!open && ids.length > 0 && <span>{ids.length}</span>}
    </button>
    {open && <div id="hero-comparison" onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.stopPropagation();
        if (query) setQuery(""); else toggle();
      }
    }}>
      <header>
        <h2>英雄对照</h2>
        <button type="button" onClick={toggle} aria-label="关闭英雄对照"><X size={18} aria-hidden /></button>
      </header>
      <p className="hc-hint">Shift + 点击英雄头像{ids.length === 2 ? "替换第二位" : "加入对照"}</p>
      <input ref={search} type="search" aria-label="搜索对照英雄" placeholder={ids.length === 2 ? "更换第二位英雄" : "搜英雄或外号"}
        value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && term && !event.nativeEvent.isComposing && results.length === 1) choose(results[0].unit);
        }} />
      {(term || !ids.length) && <div className="hc-pool" data-empty={!ids.length || undefined}>
        {results.map(({ unit }) => <button key={unit.id} type="button" aria-label={"对照" + unit.name}
          className={"cost-" + unit.cost} onClick={() => choose(unit)}>
          <img src={smallPortrait(unit.image)} width={30} height={30} loading="lazy" alt="" />{unit.name}
        </button>)}
        {!results.length && <p role="status">没有可添加的英雄</p>}
      </div>}
      {selected.length === 2 && <p className="hc-summary" role="status">{shared.length
        ? "共同羁绊　" + shared.map(id => traitMap.get(id)?.name).join(" · ")
        : "没有共同羁绊"}</p>}
      {selected.map(unit => <Profile key={unit.id} unit={unit} shared={shared}
        remove={() => setShelf({ open: true, ids: ids.filter(id => id !== unit.id) })} />)}
    </div>}
  </aside>;
}
