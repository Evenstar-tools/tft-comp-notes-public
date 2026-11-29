"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, Info } from "lucide-react";
import { itemMap, season } from "@/data";
import currentPatch from "@/data/current-patch.json";
import buildSource from "@/data/conditional-gear-unit-ids.json";
import { itemName } from "@/domain/gear-library";
import type { HeroItemSample, HeroItemSource } from "@/domain/hero-insights";
import type { Item, Unit } from "@/domain/types";
import { formatGameCount } from "@/lib/game-count";
import { formatHeroItemDelta, HeroItemPlacementDelta, heroItemDeltaHint } from "./HeroItemPlacementDelta";
import { ItemIcon } from "./ItemIcon";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import "./editor-gear-recommendations.css";

const rate = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const starChoices = [1, 2, 3];

type BuildSample = {
  rows: { items: [string, string, string]; games: number; mean: number | null }[];
  patch: string;
  windowDays: number;
  minGames: number;
  asOf: string;
  sourceUrl: string;
};

const freshFor = 2 * 60_000;
const keepFor = 15 * 60_000;
type CachedBuilds = { at: number; sample: BuildSample };

function readCachedBuilds(key: string): CachedBuilds | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const entry: CachedBuilds = JSON.parse(raw);
    const age = Date.now() - entry.at;
    if (Number.isFinite(age) && age >= 0 && age < keepFor && Array.isArray(entry.sample?.rows)
        && entry.sample.rows.every(row => Array.isArray(row.items) && row.items.length === 3
          && typeof row.games === "number" && (row.mean === null || typeof row.mean === "number"))
        && typeof entry.sample.asOf === "string"
        && new URL(entry.sample.sourceUrl).origin === "https://www.metatft.com") return entry;
    sessionStorage.removeItem(key);
  } catch { /* Storage can be unavailable in restricted browser sessions. */ }
}

export function EditorGearRecommendations({ unit, items, gearSource, onEquip, onApplyBuild }: {
  unit: Unit;
  items: readonly HeroItemSample[];
  gearSource: HeroItemSource;
  onEquip: (item: Item) => void;
  onApplyBuild: (itemIds: readonly string[]) => void;
}) {
  const [stars, setStars] = useState(2);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; sample: BuildSample | null }>();
  const supportsBuilds = season.id.startsWith(`s19-pbe-${buildSource.patch}.`) && Object.hasOwn(buildSource.units, unit.id);
  const key = `tft-editor-builds/v1/${season.id}/${currentPatch.build}/${unit.id}/${stars}`;

  useEffect(() => {
    if (!supportsBuilds) return;
    const cached = readCachedBuilds(key);
    if (cached) {
      setResult({ key, sample: cached.sample });
      if (Date.now() - cached.at < freshFor) return;
    }
    const controller = new AbortController();
    const query = new URLSearchParams({ unit: unit.id, stars: String(stars) });
    fetch("/api/gear-builds?" + query, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Build samples unavailable");
        const sample: BuildSample = await response.json();
        if (!Array.isArray(sample.rows)) throw new Error("Invalid build samples");
        if (controller.signal.aborted) return;
        setResult({ key, sample });
        try {
          sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), sample }));
        } catch { /* The current result is usable without browser storage. */ }
      })
      .catch(() => {
        if (!controller.signal.aborted && !cached) setResult({ key, sample: null });
      });
    return () => controller.abort();
  }, [attempt, key, stars, supportsBuilds, unit.id]);

  const current = result?.key === key ? result : undefined;
  const common = items.flatMap(sample => {
    const item = itemMap.get(sample.itemId);
    return item ? [{ ...sample, item }] : [];
  }).slice(0, 4);
  const hasPlacementDelta = common.some(row => row.placementDelta !== undefined);
  const sample = current?.sample;
  const builds = (sample?.rows ?? []).flatMap(row => {
    const gear = row.items.map(id => itemMap.get(id));
    if (row.mean === null || gear.length !== 3 || !gear.every((item): item is Item => !!item)) return [];
    return [{ ...row, gear }];
  }).slice(0, 3);

  return (
    <div className="editor-gear-recommendations">
      <section aria-label="常用装备">
        <div className="editor-gear-heading">
          <h3>常用装备</h3>
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="editor-gear-source-button" aria-label="配装数据来源">
                {hasPlacementDelta ? "名次差" : "数据来源"}<Info size={13} aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent className="editor-gear-source" align="end" aria-label="配装数据来源"
              onEscapeKeyDown={event => event.stopPropagation()}>
              <p><strong>常用装备</strong><br />{gearSource.source} · {gearSource.version} · {gearSource.window} · {gearSource.date}</p>
              {hasPlacementDelta && <p>{heroItemDeltaHint}</p>}
              {sample && <p><a href={sample.sourceUrl} target="_blank" rel="noreferrer">
                三件套原始数据<ArrowUpRight size={11} aria-hidden />
              </a><br />{sample.patch} · 近 {sample.windowDays} 天 · {sample.asOf.slice(0, 10)}<br />{sample.minGames} 场起展示，按场数排序。</p>}
            </PopoverContent>
          </Popover>
        </div>
        {common.length ? (
          <div className="editor-common-gear-list">
            {common.map(({ item, games, mean, rate: carryRate, placementDelta }) => {
              const name = itemName(item);
              const detail = [
                `${formatGameCount(games)} 场`,
                mean === undefined ? undefined : `均名 ${mean.toFixed(2)}`,
                placementDelta === undefined ? undefined : `名次差 ${formatHeroItemDelta(placementDelta)}`,
                carryRate === undefined ? undefined : `携带率 ${rate.format(carryRate)}`,
              ].filter(Boolean).join(" · ");
              return (
                <button type="button" key={item.id} onClick={() => onEquip(item)}
                  aria-label={`装备${name}，${detail}`} title={`${name} · ${detail}`}>
                  <ItemIcon item={item} size={24} />
                  <small>{formatGameCount(games)} 场</small>
                  {hasPlacementDelta && <small className="editor-common-gear-delta">
                    {placementDelta === undefined ? "—" : <HeroItemPlacementDelta value={placementDelta} />}
                  </small>}
                </button>
              );
            })}
          </div>
        ) : <p className="editor-gear-status">暂无达到 {gearSource.minGames} 场的单件样本。</p>}
      </section>
      <section className="editor-build-recommendations" aria-label="三件套推荐">
        <div className="editor-gear-heading">
          <h3>三件套</h3>
          {supportsBuilds && <select aria-label="三件套样本星级" value={stars} onChange={event => setStars(Number(event.target.value))}>
            {starChoices.map(value => <option value={value} key={value}>{value} 星</option>)}
          </select>}
        </div>
        {builds.length ? (
          <>
            <div className="editor-build-columns" aria-hidden="true"><span>装备</span><span>场数</span><span>均名</span><span /></div>
            {builds.map(({ items: ids, gear, games, mean }) => {
              const names = gear.map(itemName).join("、");
              return (
                <button className="editor-build-choice" type="button" key={ids.join("|")} onClick={() => onApplyBuild(ids)}
                  aria-label={`套用${names}，${formatGameCount(games)} 场，均名 ${mean?.toFixed(2)}`}
                  title={`套用三件套 · ${names}`}>
                  <span className="editor-build-icons">{gear.map((item, index) =>
                    <ItemIcon key={index} item={item} size={20} />
                  )}</span>
                  <span>{formatGameCount(games)}</span>
                  <strong>{mean?.toFixed(2)}</strong>
                  <span className="editor-build-apply">套用</span>
                </button>
              );
            })}
          </>
        ) : (
          <div className="editor-gear-status" role="status">
            {!supportsBuilds ? "暂无数据" :
              !current ? "加载中…" :
                !sample ? <>加载失败<button type="button" onClick={() => setAttempt(value => value + 1)}>重试</button></> :
                  `暂无满 ${sample.minGames} 场的组合`}
          </div>
        )}
      </section>
    </div>
  );
}
