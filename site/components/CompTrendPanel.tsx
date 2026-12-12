"use client";

import { useEffect, useId, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { formatGameCount } from "@/lib/game-count";
import { formatTrendMetric, publishedTrendPoint, selectTrendRows, trendPatchLabel, trendReadings, type CompTrendModel, type TrendDiscovery,
  type TrendMetric, type TrendOrder, type TrendReading } from "@/domain/comp-trends";
import { overviewGuideHref } from "@/domain/comp-overview";
import { rankLabel } from "@/domain/rank-scope.mjs";
import { beijingDateTime } from "@/lib/beijing-time";
import { CompTrendChart } from "./CompTrendChart";
import "./comp-trend-panel.css";

const labels = { mean: "均名", pickRate: "出场率", topFourRate: "前四率", winRate: "登顶率" };
const metrics = Object.keys(labels) as TrendMetric[];
const pageSize = 10;
const timestamp = (at: string) => beijingDateTime.format(new Date(at));

function formatChange(change: number | undefined, metric: TrendMetric) {
  if (change === undefined) return "—";
  if (change === 0) return "持平";
  const value = Math.abs(change).toFixed(metric === "mean" ? 2 : 1);
  return (change < 0 ? "−" : "+") + value;
}

function TrendHistory({ readings, metric, href, from, source, prior }: {
  readings: TrendReading[]; metric: TrendMetric; href?: string; from: string; source?: string; prior?: string;
}) {
  return <div className="trend-history">
    <table>
      <thead><tr><th>北京时间</th>{metrics.map(key => <th key={key} data-active={key === metric}>{labels[key]}</th>)}<th>场次</th></tr></thead>
      <tbody>{readings.slice().reverse().map(reading => <tr key={reading.at} data-prior={reading.at === prior}>
        <th scope="row"><time dateTime={reading.at}>{timestamp(reading.at)}</time></th>
        {metrics.map(key => <td key={key} data-active={key === metric}>{formatTrendMetric(reading, key)}</td>)}
        <td>{formatGameCount(reading.games)}</td>
      </tr>)}</tbody>
    </table>
    <div>
      {source && <a href={source} target="_blank" rel="noopener">MetaTFT <ArrowUpRight size={14} /></a>}
      {href && <a href={overviewGuideHref(href, from)}>查看攻略 <ChevronRight size={15} /></a>}
    </div>
  </div>;
}

function DiscoveryCard({ item, from }: { item: TrendDiscovery; from: string }) {
  const external = item.href?.startsWith("https://");
  const href = item.href && (external ? item.href : overviewGuideHref(item.href, from));
  const Icon = external ? ArrowUpRight : ChevronRight;
  return <li className="comp-trend-discovery">
    <h4>{href ? <a href={href} target={external ? "_blank" : undefined} rel={external ? "noopener" : undefined}>{item.name}<Icon size={13} aria-hidden="true" /></a> : item.name}</h4>
    <p>{[item.reason, item.status].filter(Boolean).join(" · ")}</p>
    {(typeof item.games === "number" || typeof item.mean === "number") && <small>
      {typeof item.mean === "number" && "均名 " + item.mean.toFixed(2)}
      {typeof item.mean === "number" && typeof item.games === "number" && " · "}
      {typeof item.games === "number" && formatGameCount(item.games) + " 场"}
    </small>}
  </li>;
}

export function CompTrendPanel({ model, from, hasArtifacts }: { model: CompTrendModel; from: string; hasArtifacts: boolean }) {
  const id = useId();
  const params = useSearchParams();
  const [column, sort, scope, date, pageNumber] = (params.get("trend") ?? "").split(",");
  const metric = metrics.find(key => key === column) ?? "mean";
  const order: TrendOrder = sort === "down" || sort === "up" ? sort : "value";
  const page = /^\d{1,3}$/.test(pageNumber) ? Number(pageNumber) : 0;
  const [expanded, setExpanded] = useState<string>();
  const snapshots = model.snapshots ?? [];
  const snapshot = snapshots.find(sample => sample.at === date) ?? snapshots.at(-1);
  const at = snapshot?.at ?? "";
  const current = at === model.days.at(-1);
  const active = model.tracks.filter(track => publishedTrendPoint(track, at));
  const costs = [...new Set(active.flatMap(track => track.costs))].sort((a, b) => a - b);
  const recommended = current && active.some(track => track.recommended);
  const filter = (scope === "recommended" && recommended) || costs.some(cost => scope === "cost:" + cost) ? scope : "all";
  const rows = selectTrendRows(active, at, metric, order, filter);
  const back = new URL(from, "https://tft.local");
  if (params.has("trend")) back.searchParams.set("trend", params.get("trend")!);
  const returnPath = back.pathname + back.search + back.hash;
  const pageIndex = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const start = pageIndex * pageSize;
  const rest = metrics.filter(key => key !== metric);
  const orders = metric === "mean" ? ["均名最佳", "进步最多", "退步最多"] :
    metric === "pickRate" ? ["出场最多", "升温最快", "降温最快"] : [labels[metric] + "最高", "涨幅最大", "降幅最大"];
  const discoveryGroups = new Map<string, TrendDiscovery[]>();
  for (const item of model.discoveries) {
    if (item.at > at || item.patch !== snapshot?.patch) continue;
    const key = [item.at.slice(0, 10), item.patch, item.sampleScope].join("|");
    const items = discoveryGroups.get(key);
    if (items) items.push(item);
    else discoveryGroups.set(key, [item]);
  }
  function change(next: { metric?: TrendMetric; order?: string; filter?: string; date?: string; page?: number }) {
    const url = new URL(window.location.href);
    const selection = [next.metric ?? metric, next.order ?? order, next.filter ?? filter, next.date ?? (current ? "" : at), next.page ?? 0];
    url.searchParams.set("trend", selection.join(","));
    window.history.replaceState(null, "", url);
    setExpanded(undefined);
  }

  useEffect(() => {
    if (window.location.hash === "#comp-trends") document.getElementById("comp-trends")?.scrollIntoView();
  }, []);

  return <section className="comp-trend-panel" id="comp-trends" aria-label="阵容趋势">
    <header className="comp-trend-header">
      <div className="trend-metrics" role="group" aria-label="趋势指标">
        {metrics.map(key => <button key={key} type="button" aria-pressed={key === metric}
          onClick={() => change({ metric: key })}>{labels[key]}</button>)}
      </div>
      <div className="trend-tools">
        <select aria-label="趋势排序" value={order} onChange={event => change({ order: event.target.value })}>
          {(["value", "up", "down"] as const).map((key, i) => <option key={key} value={key}>{orders[i]}</option>)}
        </select>
        <select aria-label="筛选趋势阵容" value={filter} onChange={event => change({ filter: event.target.value })}>
          <option value="all">全部阵容</option>
          {recommended && <option value="recommended">本版推荐</option>}
          {costs.map(cost => <option key={cost} value={"cost:" + cost}>{cost === 5 ? "5 费及以上" : cost + " 费"}主 C</option>)}
        </select>
        {snapshot && <select aria-label="趋势日期" value={at}
          onChange={event => change({ date: event.target.value, filter: filter === "recommended" ? "all" : filter })}>
          {snapshots.slice().reverse().map(sample => <option key={sample.at} value={sample.at}>{timestamp(sample.at)}</option>)}
        </select>}
      </div>
    </header>
    <div className="trend-context">
      {snapshot && <span>{snapshot.patch} · {rankLabel(snapshot.rank)} · 近 {snapshot.windowDays} 天
        {snapshot.previousAt && <span className="trend-baseline"> 对比 {timestamp(snapshot.previousAt)}</span>}
      </span>}
      {hasArtifacts && <a href="#artifact-trends">神器榜 <ArrowDown size={14} /></a>}
    </div>
    {model.currentPatchPending && current && <p className="comp-trend-empty">当前补丁暂无样本，以下为历史数据。</p>}
    {rows.length ? <>
      <div className="trend-grid trend-labels" aria-hidden="true">
        <span>阵容</span><span className="trend-line">走势<span>（近 7 天）</span></span>
        <span className="trend-prior">对比值</span><span>{labels[metric]}</span>
        <span>{metric === "mean" ? "变化" : <>变化<span className="trend-unit">百分点</span></>}</span>
        {rest.map(key => <span className="trend-other" key={key}>{labels[key]}</span>)}
        <span className="trend-games">场次</span>
      </div>
      <ol className="trend-list" start={start + 1}>
        {rows.slice(start, start + pageSize).map(({ track, point, change, improvement }, index) => {
          const readings = trendReadings(track, point);
          const open = expanded === track.id;
          const href = point.board ? point.board.href : track.href;
          const name = point.board?.name ?? track.name;
          return <li key={track.id}>
            <button type="button" className="trend-grid trend-row" aria-expanded={open}
              aria-label={[name, labels[metric], formatTrendMetric(point, metric), "变化", formatChange(change, metric),
                change && metric !== "mean" ? "个百分点" : "", "查看历史"].join(" ")}
              aria-controls={open ? id + "-history" : undefined}
              onClick={() => setExpanded(open ? undefined : track.id)}>
              <span className="trend-name">
                <span className="trend-rank">{start + index + 1}</span>
                {track.image && <img src={track.image} width={32} height={32} decoding="async" alt="" />}
                <strong>{name}</strong>
              </span>
              <span className="trend-line"><CompTrendChart readings={readings} metric={metric} /></span>
              <span className="trend-prior">{formatTrendMetric(point.previous, metric)}</span>
              <strong className="trend-value">{formatTrendMetric(point, metric)}</strong>
              <span className="trend-change" data-move={improvement > 0 ? "up" : improvement < 0 ? "down" : undefined}
                data-heat={metric === "pickRate"}>{formatChange(change, metric)}</span>
              {rest.map(key => <span className="trend-other" key={key}>{formatTrendMetric(point, key)}</span>)}
              <span className="trend-games">{formatGameCount(point.games)}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            {open && <div id={id + "-history"}><TrendHistory readings={readings} metric={metric} href={href} from={returnPath} source={point.sourceUrl} prior={point.previous?.at} /></div>}
          </li>;
        })}
      </ol>
      <nav className="comp-trend-pages" aria-label="趋势翻页">
        <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, rows.length)} / {rows.length} 套</span>
        {rows.length > pageSize && <>
          <button type="button" aria-label="上一页" disabled={!pageIndex} onClick={() => change({ page: pageIndex - 1 })}><ChevronLeft size={16} /></button>
          <button type="button" aria-label="下一页" disabled={start + pageSize >= rows.length} onClick={() => change({ page: pageIndex + 1 })}><ChevronRight size={16} /></button>
        </>}
      </nav>
    </> : <p className="comp-trend-empty" role="status">{order === "value" ? "这批暂无符合条件的阵容。"
      : !snapshot?.previousAt ? "缺少同口径的上一天样本。" : "这批没有符合变化条件的阵容。"}</p>}
    <footer className="comp-trend-footer">
      {discoveryGroups.size > 0 && <details className="comp-trend-watch">
        <summary><span>阵容线索</span><ChevronDown size={14} aria-hidden="true" /></summary>
        {[...discoveryGroups].map(([key, items]) => {
          const { at, patch, sampleScope } = items[0];
          return <section key={key} className="comp-trend-discovery-group">
            <h3><time dateTime={at}>{timestamp(at)}</time>
              <span>{[patch, sampleScope].filter(Boolean).join(" · ")}</span></h3>
            <ul>{items.map(item => <DiscoveryCard key={item.id} item={item} from={returnPath} />)}</ul>
          </section>;
        })}
      </details>}
      <div className="comp-trend-sources">
        <details className="comp-trend-method">
          <summary>统计口径 <ChevronDown size={14} aria-hidden="true" /></summary>
          <div>
            <p>{model.scope} · 常规体系满 100 场。时间按北京时间显示。</p>
            <p>均名越低越好。出场率按该体系场次占同批选手结算数计算，反映热度。比率变化用百分点表示。</p>
            <p>{model.note} 走势只画近 7 天连续可比的数据，包含对比时点。</p>
            {[...model.patches, ...(model.rankChanges ?? [])].filter(mark => mark.at <= at).map(mark =>
              <p key={mark.at + mark.label}>{timestamp(mark.at)} {mark.href ? <a href={mark.href}>{trendPatchLabel(mark.label)}</a> : mark.label}</p>)}
          </div>
        </details>
        <a className="comp-trend-credit" href="https://tftable.cc/meta" target="_blank" rel="noopener">
          TFTable 环境趋势 <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>
    </footer>
  </section>;
}
