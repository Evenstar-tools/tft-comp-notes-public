"use client";

import { ArrowLeft, ArrowUpRight, ChevronDown, SquarePen } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { season, traitMap, unitLabel } from "@/data";
import type { HeroGuideIndex } from "@/domain/hero-guides";
import type { Unit } from "@/domain/types";
import { heroAugmentForUnit } from "@/domain/hero-augments";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import { TraitBadge } from "./Glyphs";
import { HeroBoardContext } from "./HeroBoardContext";
import { HeroAugmentGear } from "./HeroAugmentDetails";
import { HeroArtwork } from "./HeroArtwork";
import { UnitDetails } from "./UnitBrowser";
import "@/app/heroes/hero-profile.css";

const costGroups = [...new Set(season.units.map(unit => unit.cost))].sort((a, b) => a - b);

export function HeroProfile({ unit, guides, retryGuides, boardId, selectBoard, statsContent, returnHref, backLabel, onBack, onSelect, editorHref, augmentId, onAugmentChange }: {
  unit: Unit;
  guides: HeroGuideIndex[string] | null | undefined;
  retryGuides: () => void;
  boardId: string | null;
  selectBoard: (id: string) => void;
  statsContent: ReactNode;
  returnHref: string;
  backLabel: string;
  onBack: () => void;
  onSelect: (id: string) => void;
  editorHref?: string;
  augmentId?: string;
  onAugmentChange: (id: string) => void;
}) {
  const { base, form } = unitLabel(unit);
  const augment = heroAugmentForUnit(unit.id, season.id);
  const enhanced = !!augment && augment.id === augmentId;
  const related = guides && guides.filter(guide => enhanced ? guide.augmentId === augment?.id : !guide.augmentId);
  const boardContext = <HeroBoardContext unit={unit} guides={related} returnHref={returnHref} hideGear={enhanced}
    retryGuides={retryGuides} boardId={boardId} selectBoard={selectBoard} />;
  // The profile mounts after hydration. Its guide and item rows can load in either order.
  useEffect(() => {
    if (location.hash !== "#hero-gear" || history.state?.heroLibraryVisit) return;
    const profile = document.getElementById("hero-gear")?.closest(".hero-profile");
    if (!profile) return;
    const interaction = new AbortController();
    const observer = new ResizeObserver(() => {
      if (location.hash === "#hero-gear") document.getElementById("hero-gear")?.scrollIntoView({ behavior: "instant" });
    });
    observer.observe(profile);
    const timer = window.setTimeout(stop, 6_000);
    function stop() {
      observer.disconnect();
      interaction.abort();
      window.clearTimeout(timer);
    }
    for (const name of ["pointerdown", "touchstart", "wheel", "keydown", "hashchange"]) {
      window.addEventListener(name, stop, { signal: interaction.signal, passive: true });
    }
    return stop;
  }, []);
  return (
    <div className={"hero-profile" + (enhanced ? " is-augmented" : "")}>
      <div className="hero-profile-bar">
        <button type="button" className="hero-profile-back" onClick={onBack}><ArrowLeft size={17} aria-hidden />{backLabel}</button>
        <label className="hero-profile-picker">
          <select aria-label="切换英雄" value={unit.id} onChange={event => onSelect(event.target.value)}>
            {costGroups.map(cost => <optgroup key={cost} label={cost + " 费"}>
              {season.units.filter(option => option.cost === cost).map(option =>
                <option key={option.id} value={option.id}>{option.name}</option>)}
            </optgroup>)}
          </select>
          <ChevronDown size={14} aria-hidden />
        </label>
      </div>
      <header className={`hero-profile-banner cost-${unit.cost}${unit.splashImage ? " has-splash" : ""}`}>
        <HeroArtwork unit={unit} className="hero-profile-splash" eager size="splash" />
        <div className="hero-profile-title">
          <img className="hero-profile-portrait" src={smallPortrait(unit.image)} alt="" width={80} height={80} />
          <div className="hero-profile-labels">
            <span className="hero-profile-cost">{unit.cost} 费</span>
            <h1 tabIndex={-1}>{base} {form && <small>{form}</small>}</h1>
            <div className="hero-profile-traits">
              {unit.traits.map(id => {
                const trait = traitMap.get(id);
                return trait && <a href={"/traits?trait=" + encodeURIComponent(id)} key={id}>
                  <TraitBadge trait={trait} size={15} />{trait.name}
                </a>;
              })}
            </div>
          </div>
        </div>
        {unit.splashImage && <a className="hero-profile-art" href={unit.splashImage}
          target="_blank" rel="noreferrer" aria-label="查看高清原画" title="查看高清原画"><ArrowUpRight size={17} aria-hidden /></a>}
      </header>
      <nav className="hero-profile-jump" aria-label="定位英雄资料" onClick={event => {
        if (!(event.target instanceof HTMLAnchorElement) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const target = document.getElementById(event.target.hash.slice(1));
        if (!target) return;
        event.preventDefault();
        history.replaceState(history.state, "", event.target.hash);
        target.focus({ preventScroll: true });
        target.scrollIntoView();
      }}>
        <a href="#hero-skill">技能</a>
        <a href="#hero-boards">阵容{related?.length ? " " + related.length : ""}</a>
        {!enhanced && <a href="#hero-data">实战数据</a>}
        <a href="#hero-gear">配装</a>
      </nav>
      <div className="hero-profile-columns">
        <div className="hero-profile-context">
          <div className="hero-profile-reference">
            <UnitDetails unit={unit} embedded action={enhanced ? undefined : boardContext} showAugmentGear={false}
              skillSectionId="hero-skill" augmented={enhanced}
              onAugmentedChange={value => onAugmentChange(value ? augment?.id ?? "" : "")} />
          </div>
          {editorHref && <a className="hero-profile-build-link" href={editorHref}><SquarePen size={16} aria-hidden />用此英雄构建阵容</a>}
        </div>
        {enhanced ? <div className="hero-profile-evidence">
          <div className="hero-profile-gear" id="hero-gear" tabIndex={-1}><HeroAugmentGear augment={augment} /></div>
          <div className="hero-profile-support hero-profile-performance">{boardContext}</div>
        </div> : <div className="hero-profile-evidence">
          {statsContent}
        </div>}
      </div>
    </div>
  );
}
