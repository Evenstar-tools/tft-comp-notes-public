"use client";

import { useState } from "react";
import { ArrowUpRight, Plus, X } from "lucide-react";
import { season, unitMap } from "@/data";
import { gearHref, gearMatches, itemName, type GearFilters } from "@/domain/gear-library";
import { GearWearerSearch } from "./GearWearerSearch";
import type { currentArtifactRanking } from "@/server/artifact-trend";
import { formatGameCount } from "@/lib/game-count";
import { ItemIcon } from "./ItemIcon";
import "./artifact-trend-ranking.css";

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function ArtifactTrendRanking({ ranking }: { ranking: ReturnType<typeof currentArtifactRanking> }) {
  const { href, data: model } = ranking;
  const [open, setOpen] = useState(false);
  const comparing = !!model?.rows.length && open;
  return <section id="artifact-trends" className="artifact-trend-ranking" aria-labelledby="artifact-trend-title">
    <header className="artifact-trend-header">
      <div className="artifact-trend-heading">
        <h2 id="artifact-trend-title">神器登顶率</h2>
        {model && <small title={model.source}>≥{model.minGames} 场</small>}
      </div>
      {model?.rows.length ? <button type="button" className="artifact-compare-toggle" aria-pressed={comparing}
        onClick={() => setOpen(!comparing)}>{comparing ? "返回前六" : "神器对比"}</button> : null}
      <a href={href}>查看装备榜 <ArrowUpRight size={14} aria-hidden="true" /></a>
    </header>
    {!!model?.rows.length && <ArtifactComparison model={model} hidden={!comparing} />}
    {!comparing && (model?.rows.length ? <ol className="artifact-trend-list" role="list">
      {model.rows.map(({ item, name, href: itemHref, games, winRate, order, holders }, index) => {
        const orderDescription = order === "mean" ? `达到 ${model.minGames} 场的使用者按均名排序` : "均名样本不足，按场数排序";
        return <li className="artifact-trend-entry" key={item.id}>
          <a className="artifact-trend-item" href={itemHref} aria-label={name + "战绩"}>
            <span className="artifact-trend-rank" aria-hidden="true">{index + 1}</span>
            <ItemIcon item={item} size={36} />
            <strong>{name}</strong>
          </a>
          <div className="artifact-trend-score">
            <strong>{percent.format(winRate)}</strong>
            <small>{formatGameCount(games)} 场</small>
          </div>
          <div className="artifact-trend-holders">
            {holders.length && order === "games" && <small className="artifact-trend-holder-order" title={orderDescription}>常用</small>}
            {holders.length ? <ul className="artifact-trend-wearers" aria-label={orderDescription} role="list">
              {holders.map(({ unit, games: count, mean, href: wearerHref }) => <li key={unit.id}>
                <a href={wearerHref} aria-label={`${unit.name}的${name}战绩${mean === undefined ? "" : "，均名 " + mean.toFixed(2)}，${count} 场`}>
                  <img src={unit.image} width={27} height={27} alt="" loading="lazy" decoding="async" />
                  <span><b>{unit.name}</b>
                    <small>{mean !== undefined && <>{mean.toFixed(2)} · </>}{formatGameCount(count)} 场</small>
                  </span>
                </a>
              </li>)}
            </ul> : <small className="artifact-trend-status">暂无使用者数据</small>}
          </div>
        </li>;
      })}
    </ol> : <p className="artifact-trend-status">{model ? "这一批暂无达到样本门槛的神器。" : "当前版本暂无可用神器战绩。"}</p>)}
  </section>;
}

type Ranking = NonNullable<ReturnType<typeof currentArtifactRanking>["data"]>;
const artifacts = season.items.filter(item => item.category === "artifact");

function ArtifactComparison({ model, hidden }: { model: Ranking; hidden: boolean }) {
  const [filters, setFilters] = useState<GearFilters>({ query: "", wearer: "", order: "wins", excluded: [] });
  const [selected, setSelected] = useState<string[]>([]);
  if (hidden) return null;
  const wearer = unitMap.get(filters.wearer);
  const samples = new Map(model.comparison.map(sample => [sample.id, sample]));
  const entries = artifacts.map(item => {
    const sample = samples.get(item.id);
    const holder = wearer && sample?.wearers.find(row => row[0] === wearer.id);
    return { item, total: sample?.winRate, mean: holder?.[2],
      wins: wearer ? holder?.[3] : sample?.winRate, games: wearer ? holder?.[1] : sample?.games };
  });
  const sorting = (a: typeof entries[number], b: typeof entries[number]) =>
    (b.wins ?? -1) - (a.wins ?? -1) || (b.games ?? 0) - (a.games ?? 0);
  const choices = entries.filter(row => !selected.includes(row.item.id) && gearMatches(row.item, filters.query)).sort(sorting);
  const picks = entries.filter(row => selected.includes(row.item.id)).sort(sorting);
  const full = picks.length === 3;
  function row({ item, total, mean, wins, games }: typeof entries[number], picked: boolean) {
    const name = itemName(item);
    const href = gearHref("special", { ...filters, query: "" }, { item: item.id, unit: wearer?.id });
    return <li key={item.id} className="artifact-option">
      <button type="button" className="artifact-choice" aria-label={(picked ? "移除" : "对比") + name}
        disabled={!picked && full}
        onClick={() => {
          setSelected(current => picked ? current.filter(id => id !== item.id) : [...current, item.id]);
          if (!picked) setFilters(current => ({ ...current, query: "" }));
        }}>
        {picked ? <X size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
        <ItemIcon item={item} size={30} /><b>{name}</b>
      </button>
      <a href={href} aria-label={name + (wearer ? " · " + wearer.name : "") + "战绩详情"}>
        {games !== undefined ? <>
          <b>{wins != null ? percent.format(wins) : "—"}</b>
          <small>{mean != null && "均名 " + mean.toFixed(2) + " · "}{formatGameCount(games)} 场</small>
        </> : <>
          <span>暂无达标样本</span>
          {wearer && total != null && <small>全体 {percent.format(total)}</small>}
        </>}
      </a>
    </li>;
  }
  return <section className="artifact-compare" aria-label="神器对比">
    <GearWearerSearch filters={filters} onChange={setFilters} label="搜神器，或输入英雄名选佩戴者" />
    <div className="artifact-compare-note">
      <strong role="status">{wearer?.name ?? "全体"}登顶率 · 已选 {picks.length}/3</strong>
      {picks.length > 0 && <button type="button" onClick={() => setSelected([])}>清空对比</button>}
    </div>
    {picks.length > 0 && <ul className="artifact-picks" aria-label="已选神器">{picks.map(entry => row(entry, true))}</ul>}
    {full ? <p className="artifact-trend-status">已选满 3 件，移除一件可继续选。</p>
      : choices.length ? <ul className="artifact-choices" aria-label="可选神器">{choices.map(entry => row(entry, false))}</ul>
      : <p className="artifact-trend-status">没有匹配的神器。{!wearer && "查英雄请从候选中选择。"}</p>}
  </section>;
}
