"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUpRight, ChevronDown, ChevronRight, X } from "lucide-react";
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
const colors = ["#267dd4", "#d65332", "#13866f", "#8e55c6", "#c08a16", "#cb4488", "#507a97", "#73902c", "#9e6152", "#468ba3"];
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
    <div className="trend-history-scroll"><table>
      <thead><tr><th>北京时间</th>{metrics.map(key => <th key={key} data-active={key === metric}>{labels[key]}</th>)}<th>场次</th></tr></thead>
      <tbody>{readings.slice().reverse().map(reading => <tr key={reading.at} data-prior={reading.at === prior}>
        <th scope="row"><time dateTime={reading.at}>{timestamp(reading.at)}</time></th>
        {metrics.map(key => <td key={key} data-active={key === metric}>{formatTrendMetric(reading, key)}</td>)}
        <td>{formatGameCount(reading.games)}</td>
      </tr>)}</tbody>
    </table></div>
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

function CurvePicker({ options, selected, onApply, metric }: {
  options: ReturnType<typeof selectTrendRows>; selected: string[]; metric: TrendMetric;
  onApply: (ids: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<string[]>([]);
  const words = query.toLowerCase().trim().split(/\s+/);
  const matches = options.filter(({ track }) => {
    const names = [track.name, ...(track.searchNames ?? [])].join(" ").toLowerCase();
    return words.every(word => names.includes(word));
  });
  return <>
    <button type="button" aria-haspopup="dialog" aria-pressed={selected.length > 0}
      onClick={() => { setQuery(""); setDraft(selected); dialog.current?.showModal(); }}>自选阵容</button>
    <dialog className="trend-picker" ref={dialog} aria-label="自选阵容"
      onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div>
        <header><strong>自选阵容</strong><button aria-label="关闭自选" type="button" onClick={() => dialog.current?.close()}><X size={18} /></button></header>
        <input type="search" aria-label="搜索对比阵容" placeholder="搜阵容、主 C 或别名" value={query} onChange={e => setQuery(e.target.value)} />
        <ul>
          {matches.map(({ track, point }) => {
            const checked = draft.includes(track.id);
            return <li key={track.id}>
              <label>
                <input type="checkbox" checked={checked} disabled={!checked && draft.length >= 10}
                  onChange={() => setDraft(checked ? draft.filter(id => id !== track.id) : [...draft, track.id])} />
                {track.image && <img src={track.image} alt="" width="26" height="26" />}
                <span>{track.name}</span>
                <small>{labels[metric]} {formatTrendMetric(point, metric)}</small>
              </label>
            </li>;
          })}
          {!matches.length && <li className="comp-trend-empty">没有匹配的阵容</li>}
        </ul>
        <footer>
          <button type="button" onClick={() => setDraft([])} disabled={!draft.length}>清空</button>
          <span>已选 {draft.length} / 10</span>
          <button type="button" disabled={!draft.length} onClick={() => { onApply(draft); dialog.current?.close(); }}>查看走势</button>
        </footer>
      </div>
    </dialog>
  </>;
}

export function CompTrendPanel({ model, from, hasArtifacts }: { model: CompTrendModel; from: string; hasArtifacts: boolean }) {
  const id = useId();
  const params = useSearchParams();
  const [column, sort, scope, date, selection] = (params.get("trend") ?? "").split(",");
  const metric = metrics.find(key => key === column) ?? "mean";
  const order: TrendOrder = sort === "down" || sort === "up" ? sort : "value";
  const picks = selection || "5";
  const limit = picks === "10" ? 10 : 5;
  const [hovered, setHovered] = useState<string>();
  const [cursor, setCursor] = useState<string>();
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
  const options = selectTrendRows(active, at, metric, "value", "all");
  const customIds = [...new Set(picks.split("~"))].filter(id => model.tracks.some(t => t.id === id)).slice(0, 10);
  const custom = customIds.length > 0;
  const visible = custom ? customIds.flatMap(id => rows.find(row => row.track.id === id) ?? []) : rows.slice(0, limit);
  const curves = visible.map(({ track, point }, index) => {
    const color = colors[custom ? customIds.indexOf(track.id) : index];
    return {
      id: track.id, image: track.image, name: point.board?.name ?? track.name,
      color: "light-dark(" + color + ", color-mix(in srgb, " + color + " 70%, white))",
      readings: trendReadings(track, point),
    };
  });
  function toggle(id: string) {
    setCursor(undefined);
    setExpanded(current => current === id ? undefined : id);
  }
  const back = new URL(from, "https://tft.local");
  if (params.has("trend")) back.searchParams.set("trend", params.get("trend")!);
  const returnPath = back.pathname + back.search + back.hash;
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
  function change(next: { metric?: TrendMetric; order?: string; filter?: string; date?: string; picks?: string }) {
    const url = new URL(window.location.href);
    const resetPicks = custom && (next.order || next.filter);
    const selection = [next.metric ?? metric, next.order ?? order, next.filter ?? filter,
      next.date ?? (current ? "" : at), next.picks ?? (resetPicks ? "5" : picks)];
    url.searchParams.set("trend", selection.join(","));
    window.history.replaceState(null, "", url);
    setExpanded(undefined);
    setHovered(undefined);
    setCursor(undefined);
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
          onChange={event => change({ date: event.target.value, filter: filter === "recommended" ? "all" : undefined })}>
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
    {rows.length || custom ? <>
      <div className="trend-comparison">
        <div className="trend-plot">
          <div className="trend-plot-header">
            {cursor ? <time dateTime={cursor}>{timestamp(cursor)}</time>
              : <span>{metric === "mean" ? "名次越好，线越高" : labels[metric] + "走势"}</span>}
            <div className="trend-presets" role="group" aria-label="对比阵容">
              {[5, 10].map(n => <button key={n} type="button" aria-pressed={!custom && limit === n}
                onClick={() => change({ picks: String(n) })}>前 {n} 套</button>)}
              <CurvePicker metric={metric} options={options} selected={custom ? customIds : []}
                onApply={ids => change({ picks: ids.join("~"), order: "value", filter: "all" })} />
            </div>
          </div>
          {curves.length > 0 ? <CompTrendChart key={metric + at + picks + filter + order} curves={curves} metric={metric}
            focus={hovered ?? expanded} onFocus={setHovered} onToggle={toggle} cursor={cursor} setCursor={setCursor} />
            : <p className="comp-trend-empty">本次没有选中阵容的数据，可换日期或重新选择。</p>}
        </div>
        <div className="trend-legend">
          <div className="trend-grid trend-labels" aria-hidden="true">
            <span>{cursor ? timestamp(cursor) : custom ? "自选阵容" : "阵容"}</span><span>{labels[metric]}</span>
            <span>{cursor ? "场次" : metric === "mean" ? "较昨日" : "变化（百分点）"}</span>
          </div>
          <ol className="trend-list" data-dense={visible.length > 6}>
            {visible.map(({ track, point, change: delta, improvement }, index) => {
              const curve = curves[index];
              const open = expanded === track.id;
              const reading = cursor ? curve.readings.find(r => r.at === cursor) : point;
              return <li key={track.id}>
                <button type="button" className="trend-grid trend-row" aria-expanded={open}
                  aria-label={[curve.name, labels[metric], formatTrendMetric(reading, metric),
                    cursor ? (reading ? formatGameCount(reading.games) + " 场" : "暂无数据") :
                      "变化 " + formatChange(delta, metric) + (delta && metric !== "mean" ? " 个百分点" : ""), "查看历史"].join(" ")}
                  aria-controls={open ? id + "-history" : undefined}
                  style={{ "--curve-color": curve.color } as React.CSSProperties}
                  data-lit={(hovered ?? expanded) === track.id}
                  onPointerEnter={e => { if (e.pointerType === "mouse") setHovered(track.id); }}
                  onPointerLeave={() => setHovered(undefined)}
                  onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setHovered(track.id); }}
                  onBlur={() => setHovered(undefined)}
                  onClick={() => toggle(track.id)}>
                  <span className="trend-name">
                    <i />
                    {track.image && <img src={track.image} width={32} height={32} decoding="async" alt="" />}
                    <strong>{curve.name}</strong>
                  </span>
                  <strong className="trend-value">{formatTrendMetric(reading, metric)}</strong>
                  {cursor ? <span className="trend-count">{reading ? formatGameCount(reading.games) : "—"}</span>
                    : <span className="trend-change" data-move={improvement > 0 ? "up" : improvement < 0 ? "down" : undefined}
                    data-heat={metric === "pickRate"}>{formatChange(delta, metric)}</span>}
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
                {open && <div id={id + "-history"}><TrendHistory readings={curve.readings} metric={metric}
                  href={point.board ? point.board.href : track.href} from={returnPath} source={point.sourceUrl} prior={point.previous?.at} /></div>}
              </li>;
            })}
          </ol>
          {custom && customIds.length > visible.length && <p className="comp-trend-empty">有 {customIds.length - visible.length} 套在该时点暂无数据</p>}
        </div>
      </div>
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
            <p>{model.note} 走势只画近 7 天连续可比的数据。自选阵容按选择顺序显示。</p>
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
