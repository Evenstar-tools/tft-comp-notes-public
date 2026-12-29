"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUpRight, ChevronDown, ChevronRight, CircleHelp, ListFilter, Search, X } from "lucide-react";
import { formatGameCount } from "@/lib/game-count";
import { formatTrendMetric, trendIsRate, publishedTrendPoint, selectTrendRows, trendPatchLabel, trendReadings, type CompTrendModel, type TrendDiscovery,
  type TrendBatch, type TrendMetric, type TrendOrder, type TrendSample } from "@/domain/comp-trends";
import { overviewGuideHref } from "@/domain/comp-overview";
import { rankLabel } from "@/domain/rank-scope.mjs";
import { beijingDateTime } from "@/lib/beijing-time";
import { CompTrendChart } from "./CompTrendChart";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import "./comp-trend-panel.css";

const labels = { score: "表现分", mean: "均名", topFourRate: "前四率", winRate: "登顶率", pickRate: "出场率" };
const metrics = Object.keys(labels) as TrendMetric[];
const colors = ["#176dce", "#d04a24", "#008169", "#8547c2", "#ae7400", "#c03680", "#47851b", "#5964b6", "#9d503b", "#007f9c"];
const styles = ["低费慢搜", "84", "95"] as const;
const trendOrders = { value: "Top 10", up: "上升趋势", down: "下降趋势" };
const feeLabel = (cost: number) => cost === 5 ? "5 费+" : cost + " 费";
const maxCurves = 10;

function Portraits({ board }: { board: { image?: string; secondary?: string } }) {
  return board.image && <span className="trend-portraits">
    <img src={board.image} alt="" decoding="async" />
    {board.secondary && <img src={board.secondary} alt="" decoding="async" />}
  </span>;
}

function ScoreRule() {
  return <details className="trend-score-rule" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }}>
    <summary>全场平均 100 分 <CircleHelp size={15} /></summary>
    <div>
      <strong>表现分怎么算？</strong>
      <p>每超过一人得 1 分，进前四加 2 分，登顶再加 1 分。第一名得 10 分，第四名得 6 分，第五名得 3 分。</p>
      <p>八人平均得 4.625 分，折算成 100 分。满 500 场时，110 分代表局均得分比全场高 10%。</p>
      <p>不足 100 场不展示。100 至 499 场只保留部分分差，例如 250 场保留一半。出场率不计分。</p>
    </div>
  </details>;
}
const timestamp = (at: string) => beijingDateTime.format(new Date(at));

function formatChange(change: number | undefined, metric: TrendMetric) {
  if (change === undefined) return "—";
  if (change === 0) return "持平";
  const value = Math.abs(change).toFixed(metric === "mean" ? 2 : 1);
  return (change < 0 ? "−" : "+") + value;
}

function TrendHistory({ readings, metric, href, from, source, prior, batches }: {
  batches: Map<string, TrendBatch>;
  readings: TrendSample[]; metric: TrendMetric; href?: string; from: string; source?: string; prior?: string;
}) {
  return <div className="trend-history">
    <div className="trend-history-scroll"><table>
      <thead><tr><th>北京时间</th>{metrics.map(key => <th key={key} data-active={key === metric}>{labels[key]}</th>)}<th>场次</th></tr></thead>
      <tbody>{readings.slice().reverse().map(reading => <tr key={reading.at} data-prior={reading.at === prior}>
        <th scope="row"><time dateTime={reading.at}>{timestamp(reading.at)}</time>
          {batches.get(reading.at) && <small>{batches.get(reading.at)?.patch}</small>}
        </th>
        {metrics.map(key => <td key={key} data-active={key === metric}>{formatTrendMetric(reading, key)}</td>)}
        <td>{formatGameCount(reading.games)}</td>
      </tr>)}</tbody>
    </table></div>
    <div className="trend-history-links">
      {readings.length === 1 && <span className="trend-snapshot-time">
        <time dateTime={readings[0].at}>{timestamp(readings[0].at)} 北京时间</time>
        <span>{readings[0].games.toLocaleString("zh-CN")} 场</span>
      </span>}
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
    {item.units&&<div className="comp-trend-example">
      <b>{item.level} 人口 · 分组代表盘</b>
      {item.units.map(unit=><span key={unit.image}><img loading="lazy" src={unit.image} alt="" width={32} height={32}/>{unit.name}</span>)}
    </div>}
    <p>{[item.reason, item.status].filter(Boolean).join(" · ")}</p>
    {(typeof item.games === "number" || typeof item.mean === "number") && <small>
      分组{typeof item.mean === "number" && "均名 " + item.mean.toFixed(2)}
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
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<string[]>([]);
  const [group, setGroup] = useState("");
  const words = query.toLowerCase().trim().split(/\s+/);
  const searchResults = open ? options.filter(({ track, point }) => {
    const board = point.board ?? track;
    const names = [board.name, track.name, ...(track.searchNames ?? [])].join(" ").toLowerCase();
    return words.every(word => names.includes(word));
  }) : [];
  const matches = group ? searchResults.filter(({ track, point }) => (point.board ?? track).playstyle === group) : searchResults;
  return <>
    <button type="button" aria-haspopup="dialog" aria-pressed={selected.length > 0}
      aria-label="自选阵容" onClick={() => {
        setOpen(true);
        setQuery("");
        setGroup("");
        setDraft(selected.filter(id => options.some(row => row.track.id === id)));
        dialog.current?.showModal();
        dialog.current?.querySelector("input")?.focus();
      }}>
      <ListFilter size={15} aria-hidden="true" />自选阵容
    </button>
    <dialog className="trend-picker" ref={dialog} aria-label="自选阵容" onClose={() => setOpen(false)}
      onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div>
        <header>
          <strong>自选阵容 <small>{options.length} 套 · 按{labels[metric]}排序</small></strong>
          <button aria-label="关闭自选" type="button" onClick={() => dialog.current?.close()}><X size={18} /></button>
        </header>
        <div className="trend-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="搜索对比阵容" placeholder="搜阵容、主 C 或别名" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="trend-tabs" role="group" aria-label="按打法自选">
          {["", ...styles].map(style => <button type="button" key={style} aria-pressed={group === style} onClick={() => setGroup(style)}>
            {style || "全部"}
          </button>)}
        </div>
        {open && draft.length > 0 && <div className="trend-chosen">
          {draft.map(id => {
            const row = options.find(item => item.track.id === id);
            if (!row) return null;
            const board = row.point.board ?? row.track;
            return <button type="button" key={id} aria-label={"移除" + board.name} title={board.name}
              onClick={() => setDraft(draft.filter(key => key !== id))}>
              {board.image && <img src={board.image} alt="" />}<span>{board.name}</span><X size={14} aria-hidden />
            </button>;
          })}
        </div>}
        {open && <ul>
          {matches.map(({ track, point }) => {
            const checked = draft.includes(track.id);
            const board = point.board ?? track;
            return <li key={track.id}>
              <label>
                <input type="checkbox" checked={checked} disabled={!checked && draft.length >= maxCurves}
                  onChange={() => setDraft(checked ? draft.filter(id => id !== track.id) : [...draft, track.id])} />
                <Portraits board={board} />
                <span className="trend-picker-name">{board.name}
                  {track.alias && track.alias !== board.name && <small className="trend-picker-alias">{track.alias}</small>}
                </span>
                <span className="trend-picker-value"><span className="sr-only">{labels[metric]}</span>{formatTrendMetric(point, metric)}</span>
              </label>
            </li>;
          })}
          {!matches.length && <li className="comp-trend-empty trend-picker-empty">
            <span role="status">{searchResults.length ? group + "中没有匹配的阵容" : "没有匹配的阵容"}</span>
            {searchResults.length > 0
              ? <button type="button" onClick={() => setGroup("")}>全部打法</button>
              : query.trim() && <button type="button" onClick={() => {
                setQuery("");
                dialog.current?.querySelector("input")?.focus();
              }}>清除搜索</button>}
          </li>}
        </ul>}
        <footer>
          <button type="button" onClick={() => setDraft([])} disabled={!draft.length}>清空</button>
          <span>已选 {draft.length} / {maxCurves}</span>
          <button type="button" disabled={!draft.length} onClick={() => { onApply(draft); dialog.current?.close(); }}>查看走势</button>
        </footer>
      </div>
    </dialog>
  </>;
}

export function CompTrendPanel({ model, from, hasArtifacts }: { model: CompTrendModel; from: string; hasArtifacts: boolean }) {
  const id = useId();
  const params = useSearchParams();
  const [column, sort, scope, date, selection, cost, mode] = (params.get("trend") ?? "").split(",");
  const raw = mode === "raw";
  const metric = metrics.find(key => key === column) ?? "score";
  const order: TrendOrder = sort === "down" || sort === "up" ? sort : "value";
  const picks = selection || String(maxCurves);
  // Keep explicit five-curve links readable, including changes of metric or date.
  const limit = picks === "5" ? 5 : maxCurves;
  const [hovered, setHovered] = useState<string>();
  const [cursor, setCursor] = useState<string>();
  const [expanded, setExpanded] = useState<string>();
  const expandedRow = useRef<HTMLLIElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showChart, setShowChart] = useState(false);
  const snapshots = model.snapshots ?? [];
  const snapshot = snapshots.find(sample => sample.at === date) ?? snapshots.at(-1);
  const at = snapshot?.at ?? "";
  const latest = model.days.at(-1) ?? "";
  const timeline = model.timeline ?? snapshots;
  const batches = useMemo(() => new Map(timeline.map(b => [b.at, b])), [timeline]);
  const inspectedBatch = cursor ? batches.get(cursor) : undefined;
  const current = at === latest;
  const windowLabel = snapshot && (snapshot.windowDays === 1 ? "近 24 小时" : "近 " + snapshot.windowDays + " 天");
  const { active, costs } = useMemo(() => {
    const active = model.tracks.filter(track => publishedTrendPoint(track, at));
    const costs = [...new Set(active.flatMap(track => publishedTrendPoint(track, at)?.board?.costs ?? track.costs))].sort((a, b) => a - b);
    return { active, costs };
  }, [model.tracks, at]);
  const recommended = current && active.some(track => track.recommended);
  const groups = [["all", "全部"], ...(recommended ? [["recommended", "本版推荐", "推荐"]] : []),
    ...styles.map(style => ["style:" + style, style, style === "低费慢搜" ? "慢搜" : style])];
  const filter = groups.find(([key]) => key === scope)?.[0] ?? "all";
  // Older links used the single filter slot for the carry cost.
  const fee = costs.find(value => value === Number(cost || (scope?.startsWith("cost:") && scope.slice(5))));
  const { options, customIds, visible, curves } = useMemo(() => {
    const options = selectTrendRows(active, at, metric, "value", "all");
    const rows = order === "value" && filter === "all" && !fee
      ? options : selectTrendRows(active, at, metric, order, filter, fee);
    const customIds = [...new Set(picks.split("~"))].filter(id => model.tracks.some(t => t.id === id)).slice(0, maxCurves);
    const visible = !customIds.length ? rows.slice(0, limit)
      : order === "value" ? customIds.flatMap(id => rows.find(row => row.track.id === id) ?? [])
      : rows.filter(row => customIds.includes(row.track.id));
    // Keep the same colors for the leading comps across metrics, dates and filters.
    const leaders = current && metric === "score"
      ? options : selectTrendRows(model.tracks, latest, "score", "value", "all");
    const colorOrder = leaders.slice(0, colors.length).map(row => row.track.id);
    const spare = colors.filter((_, i) => !visible.some(row => row.track.id === colorOrder[i]));
    const curves = visible.map(({ track, point }) => {
      const color = colors[colorOrder.indexOf(track.id)] ?? spare.shift()!;
      const board = point.board ?? track;
      return {
        id: track.id, image: board.image, name: board.name, secondary: board.secondary,
        color: "light-dark(" + color + ", color-mix(in srgb, " + color + " 70%, white))",
        readings: trendReadings(track, point),
      };
    });
    return { options, customIds, visible, curves };
  }, [active, at, metric, order, filter, fee, picks, limit, model.tracks, current, latest]);
  const custom = customIds.length > 0;
  const singleSample = curves.every(curve => curve.readings.length === 1);
  const otherMetrics = singleSample ? metrics.filter(key => key !== metric) : [];
  const hasComparison = visible.some(row => row.change !== undefined);
  const showGames = !!cursor || !hasComparison;
  const orderLabel = order !== "value" ? trendOrders[order] : custom ? "自选 " + customIds.length + " 套"
    : limit === 5 ? "Top 5" : trendOrders.value;
  const highlighted = curves.find(curve => curve.id === (hovered ?? expanded));
  const inspected = highlighted?.readings.find(point => point.at === (cursor ?? at));
  function toggle(id: string) {
    setCursor(undefined);
    setHovered(undefined);
    setExpanded(current => current === id ? undefined : id);
  }
  const back = new URL(from, "https://tft.local");
  if (params.has("trend")) back.searchParams.set("trend", params.get("trend")!);
  const returnPath = back.pathname + back.search + back.hash;
  const discoveryGroups = new Map<string, TrendDiscovery[]>();
  for (const item of model.discoveries) {
    if (item.at > at || item.patch !== snapshot?.patch) continue;
    const key = [item.at.slice(0, 10), item.patch, item.sampleScope].join("|");
    const items = discoveryGroups.get(key);
    if (items) items.push(item);
    else discoveryGroups.set(key, [item]);
  }
  function change(next: { metric?: TrendMetric; order?: string; filter?: string; date?: string; picks?: string; fee?: string; raw?: boolean }) {
    const url = new URL(window.location.href);
    const selection = [next.metric ?? metric, next.order ?? order, next.filter ?? filter,
      next.date ?? (current ? "" : at), next.picks ?? picks, next.fee ?? fee ?? "", (next.raw ?? raw) ? "raw" : ""];
    url.searchParams.set("trend", selection.join(",").replace(/,+$/, ""));
    window.history.replaceState(null, "", url);
    setCursor(undefined);
    if (next.raw !== undefined) return;
    setExpanded(undefined);
    setHovered(undefined);
  }

  useEffect(() => {
    if (window.location.hash === "#comp-trends") document.getElementById("comp-trends")?.scrollIntoView();
  }, []);
  useLayoutEffect(() => {
    // Revealing a row can move another portrait or row under a stationary pointer.
    // Only actual pointer movement should preview another comp over the selection.
    expandedRow.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [expanded]);

  return <section className="comp-trend-panel" id="comp-trends" aria-label="阵容趋势">
    <header className="comp-trend-header">
      <div className="trend-metrics" role="group" aria-label="趋势指标">
        {metrics.map(key => <button key={key} type="button" aria-pressed={key === metric}
          onClick={() => change({ metric: key })}>{labels[key]}</button>)}
      </div>
      <div className="trend-context">
        {snapshot && <>
          <span>{snapshot.patch} · {rankLabel(snapshot.rank)}
            <span className="trend-window">{windowLabel}</span>
          </span>
          <select aria-label="趋势日期" value={at}
            onChange={event => change({ date: event.target.value, filter: filter === "recommended" ? "all" : undefined })}>
            {snapshots.slice().reverse().map(sample => <option key={sample.at} value={sample.at}>{timestamp(sample.at)}</option>)}
          </select>
        </>}
        {hasArtifacts && <a href="#artifact-trends">神器榜 <ArrowDown size={14} /></a>}
      </div>
    </header>
    <div className="trend-tools">
      <div className="trend-tabs" role="group" aria-label="筛选趋势阵容">
        {groups.map(([key, label, short]) => <button type="button" key={key} aria-label={label} aria-pressed={filter === key}
          onClick={() => change({ filter: key })}>
          {short && short !== label ? <><span className="trend-wide">{label}</span><span className="trend-narrow">{short}</span></> : label}
        </button>)}
      </div>
      <div className="trend-presets" role="group" aria-label="对比阵容">
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger className="trend-filter-trigger">
            {orderLabel}{fee && " · " + feeLabel(fee)}<ChevronDown size={15} aria-hidden />
          </PopoverTrigger>
          <PopoverContent className="trend-filter-menu" aria-label="趋势筛选" collisionPadding={10} sideOffset={6}>
            <div role="group" aria-label="趋势排序">
              {(["value", "up", "down"] as const).map(key => <button key={key} type="button"
                aria-pressed={order === key && (key !== "value" || (!custom && limit === maxCurves))}
                onClick={() => {
                  setMenuOpen(false);
                  change({ order: key, picks: key === "value" ? String(maxCurves) : undefined });
                }}>{trendOrders[key]}</button>)}
            </div>
            <span>主 C 费用</span>
            <div role="group" aria-label="主 C 费用">
              {[0, 1, 2, 3, 4, 5].map(n => <button key={n} type="button" aria-pressed={(fee ?? 0) === n}
                disabled={n !== 0 && !costs.includes(n)} onClick={() => {
                  setMenuOpen(false);
                  change({ fee: n ? String(n) : "" });
                }}>{n ? feeLabel(n) : "不限"}</button>)}
            </div>
          </PopoverContent>
        </Popover>
        <CurvePicker metric={metric} options={options} selected={customIds}
          onApply={ids => change({ picks: ids.join("~"), order: "value", filter: "all", fee: "" })} />
      </div>
    </div>
    {model.currentPatchPending && current && <p className="comp-trend-empty">当前补丁暂无样本，以下为历史数据。</p>}
    {curves.length > 0 ? (
      <div className="trend-comparison" data-single={singleSample} data-chart={showChart}>
        <div className="trend-plot" id={id + "-plot"}>
          <div className="trend-plot-header">
            {cursor && <time dateTime={cursor}>{timestamp(cursor)}
              {inspectedBatch && <small>{inspectedBatch.patch} · {rankLabel(inspectedBatch.rank)} · {inspectedBatch.windowDays === 1 ? "24 小时" : inspectedBatch.windowDays + " 天"}</small>}
            </time>}
            {highlighted && <strong className={cursor && inspected ? "trend-touch-label" : undefined}
              style={{ color: highlighted.color }}>{inspected?.board?.name ?? highlighted.name}　{formatTrendMetric(inspected, metric)}</strong>}
            {!cursor && !highlighted && (metric === "score" ? <ScoreRule />
              : <span>{metric === "mean" ? "名次越好，线越高" : labels[metric] + "走势"}</span>)}
            {snapshot?.previousAt && !highlighted && !cursor && <span className="trend-reference">对比 {timestamp(snapshot.previousAt)}</span>}
            <div className="trend-tabs trend-line-style" role="group" aria-label="曲线显示">
              <button type="button" aria-pressed={!raw} onClick={() => change({ raw: false })}>按天</button>
              <button type="button" aria-pressed={raw} onClick={() => change({ raw: true })}>分时</button>
            </div>
          </div>
          <CompTrendChart key={metric + at + picks + filter + order + fee} curves={curves} metric={metric} raw={raw}
            timeline={timeline} label={labels[metric]}
            focus={highlighted?.id} onFocus={setHovered} onToggle={toggle} cursor={cursor} setCursor={setCursor} />
        </div>
        <div className="trend-legend">
          {singleSample ? <div className="trend-sample-note">
            {!hasComparison && <span>仅一批同口径数据，暂无涨跌</span>}
            {metric === "score" && <ScoreRule />}
            <button type="button" aria-controls={id + "-plot"} aria-expanded={showChart}
              onClick={() => { setShowChart(!showChart); setCursor(undefined); setHovered(undefined); }}>
              {showChart ? "收起图表" : "展开图表"}<ChevronDown size={15} aria-hidden />
            </button>
          </div> : !hasComparison && <p className="trend-sample-note">暂无可比的昨日战绩</p>}
          <div className="trend-grid trend-labels" aria-hidden="true">
            <span>{custom ? "自选阵容" : "阵容"}</span><span>{labels[metric]}</span>
            {otherMetrics.map(key => <span key={key} className="trend-secondary">{labels[key]}</span>)}
            <span>{showGames ? "场次" : trendIsRate(metric) ? "变化（百分点）" : "较昨日"}</span>
          </div>
          <ol className="trend-list" data-dense={visible.length > 6}>
            {visible.map(({ track, point, change: delta, improvement }, index) => {
              const curve = curves[index];
              const open = expanded === track.id;
              const reading = cursor ? curve.readings.find(r => r.at === cursor) : point;
              const board = reading?.board ?? curve;
              return <li key={track.id} ref={open ? expandedRow : null}>
                <button type="button" className="trend-grid trend-row" aria-expanded={open}
                  aria-label={[board.name, labels[metric], formatTrendMetric(reading, metric),
                    showGames ? (reading ? formatGameCount(reading.games) + " 场" : "暂无数据") :
                      "变化 " + formatChange(delta, metric) + (delta && trendIsRate(metric) ? " 个百分点" : ""), singleSample ? "战绩详情" : "查看历史"].join(" ")}
                  aria-controls={open ? id + "-history" : undefined}
                  style={{ "--curve-color": curve.color } as React.CSSProperties}
                  data-lit={(hovered ?? expanded) === track.id}
                  onPointerMove={e => { if (e.pointerType === "mouse") setHovered(track.id); }}
                  onPointerLeave={() => setHovered(undefined)}
                  onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setHovered(track.id); }}
                  onBlur={() => setHovered(undefined)}
                  onClick={() => toggle(track.id)}>
                  <span className="trend-name">
                    <i />
                    <Portraits board={board} />
                    <strong>{board.name}</strong>
                  </span>
                  <strong className="trend-value">{formatTrendMetric(reading, metric)}</strong>
                  {otherMetrics.map(key => <span key={key} className="trend-secondary">{formatTrendMetric(reading, key)}</span>)}
                  {showGames ? <span className="trend-count">{reading ? formatGameCount(reading.games) : "—"}</span>
                    : <span className="trend-change" data-move={improvement > 0 ? "up" : improvement < 0 ? "down" : undefined}
                    data-heat={metric === "pickRate"}>{formatChange(delta, metric)}</span>}
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
                {open && <div id={id + "-history"}><TrendHistory readings={curve.readings} metric={metric} batches={batches}
                  href={point.board ? point.board.href : track.href} from={returnPath} source={point.sourceUrl} prior={point.previous?.at} /></div>}
              </li>;
            })}
          </ol>
          {custom && customIds.length > visible.length && <p className="comp-trend-empty">自选 {customIds.length} 套，当前筛选显示 {visible.length} 套</p>}
        </div>
      </div>
    ) : <div className="comp-trend-empty trend-no-match" role="status">
      {order !== "value" && !snapshot?.previousAt ? "缺少同口径的上一天样本。" : "该时点没有符合筛选的阵容。"}
      {custom && options.some(row => customIds.includes(row.track.id)) ?
        <button type="button" onClick={() => change({ filter: "all", order: "value", fee: "" })}>恢复自选</button> :
        <button type="button" onClick={() => change({ filter: "all", order: "value", fee: "", picks: String(maxCurves) })}>查看前 10 套</button>}
    </div>}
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
            {snapshot && <p>趋势按{windowLabel}的原生分组统计。梯队按本版累计，优先采用核定核心。</p>}
            <p>按天取每天最接近所选时刻的一批，分时显示全部采样。{snapshot?.previousAt && "对比时间为 " + timestamp(snapshot.previousAt) + "。"}</p>
            <p>均名越低越好。出场率按该体系场次占同批选手结算数计算，反映热度。比率变化用百分点表示。</p>
            <p>{model.note} 自选默认按选择顺序显示。</p>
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
