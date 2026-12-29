"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { beijingTrendDay, dailyTrendTimes, formatTrendMetric, trendGroupChanges, type TrendBatch, type TrendMetric, type TrendSample } from "@/domain/comp-trends";
import { rankLabel } from "@/domain/rank-scope.mjs";
import { beijingDateTime } from "@/lib/beijing-time";

type TrendCurve = {
  id: string; name: string; image?: string; color: string;
  readings: TrendSample[];
};

// Equal day spacing lets us use the harmonic mean of adjacent slopes.
// A flat tangent at a reversal keeps every segment within its two readings.
function tangent(delta: number, adjacent?: number) {
  if (adjacent === undefined) return delta;
  return delta * adjacent <= 0 ? 0 : 2 * delta * adjacent / (delta + adjacent);
}

function trendPath(readings: TrendSample[], metric: TrendMetric, x: (at: string) => number, y: (v: number) => number, raw: boolean) {
  const points = readings.map(row => row[metric] === null ? null : { x: x(row.at), y: y(row[metric]) });
  return points.map((p, i) => {
    if (!p) return "";
    const same = (j: number) => readings[j]?.segment === readings[i].segment &&
      (raw || beijingTrendDay(readings[i].at) - beijingTrendDay(readings[j].at) === i - j);
    const prev = same(i - 1) ? points[i - 1] : null;
    const before = same(i - 2) ? points[i - 2] : null;
    const next = same(i + 1) ? points[i + 1] : null;
    if (!prev || raw) return [prev ? "L" : "M", p.x, p.y].join(" ");
    const dx = (p.x - prev.x) / 3, dy = p.y - prev.y;
    const start = tangent(dy, before ? prev.y - before.y : undefined);
    const end = tangent(dy, next ? next.y - p.y : undefined);
    return ["C", prev.x + dx, prev.y + start / 3, p.x - dx, p.y - end / 3, p.x, p.y].join(" ");
  }).join(" ");
}

// All curves use exactly the same time and value axes. A better placement
// is a smaller number, so only that axis runs in the opposite direction.
function chartLayout(curves: TrendCurve[], metric: TrendMetric, width: number, height: number, raw: boolean, timeline: TrendBatch[]) {
  const samples = [...new Set(curves.flatMap(curve => curve.readings.map(p => p.at)))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const times = raw ? samples : dailyTrendTimes(samples);
  const boundaries = trendGroupChanges(timeline.filter(b =>
    Date.parse(b.at) >= Date.parse(samples[0]) && Date.parse(b.at) <= Date.parse(samples.at(-1)!)), curves.map(c => c.readings));
  // Keep the value scale fixed when switching between days and individual samples.
  const values = curves.flatMap(curve => curve.readings.map(p => p[metric]).filter(v => v !== null));
  const start = Date.parse(times[0]), end = Date.parse(times.at(-1)!);
  const mean = metric === "mean", score = metric === "score";
  const min = Math.min(...values), max = Math.max(...values);
  const target = Math.max((max - min) / 5, score ? 1 : mean ? .04 : metric === "pickRate" ? .002 : .005);
  const unit = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= target)!;
  const bottom = mean ? 1 : 0, top = score ? 220 : mean ? 8 : 1;
  const low = Math.max(bottom, Math.floor((min - step * .18) / step) * step);
  const high = Math.min(top, Math.ceil((max + step * .18) / step) * step);
  const left = mean ? 40 : score ? 43 : 54, right = width - (width < 500 ? 50 : 78);
  const yTop = boundaries.length ? 46 : 20, yEnd = height - 36;
  const x = (at: string) => {
    if (times.length === 1) return right;
    const fraction = raw ? (Date.parse(at) - start) / (end - start)
      : (beijingTrendDay(at) - beijingTrendDay(times[0])) / (beijingTrendDay(times.at(-1)!) - beijingTrendDay(times[0]));
    return left + fraction * (right - left);
  };
  const y = (value: number) => yTop + (yEnd - yTop) * (mean ? value - low : high - value) / (high - low);
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);
  const short = raw && end - start < 86400000;
  const dateLabel = (at: string) => {
    const stamp = beijingDateTime.format(new Date(at));
    return short ? stamp.slice(-5) : stamp.slice(0, 5);
  };
  // Only thin the labels. Every real sample remains a keyboard and pointer stop.
  const dates = [times[0]];
  if (times.length > 1) {
    const last = times.at(-1)!;
    const distance = Math.max(49, (right - left) / 16);
    for (const at of times.slice(1, -1)) {
      const prior = dates.at(-1)!;
      if (x(at) - x(prior) >= distance && right - x(at) >= distance && dateLabel(at) !== dateLabel(prior)
        && dateLabel(at) !== dateLabel(last)) dates.push(at);
    }
    dates.push(last);
  }
  // The exact switch can be between two daily observations (or inside one day).
  const markers = boundaries.map(change => {
    const next = times.findIndex(at => Date.parse(at) >= Date.parse(change.after.at));
    const pos = raw || next <= 0 ? x(change.after.at) : (x(times[next - 1]) + x(times[next])) / 2;
    return { ...change, pos };
  });
  const lines = curves.map(curve => {
    const readings = raw ? curve.readings : curve.readings.filter(p => times.includes(p.at));
    return { ...curve, readings, path: trendPath(readings, metric, x, y, raw) };
  });
  // Keep portraits apart even if several lines end at the same value.
  const ends = curves.map(curve => ({ id: curve.id, pos: y(curve.readings.at(-1)![metric]!) })).sort((a, b) => a.pos - b.pos);
  const gap = Math.min(width < 500 ? 29 : 38, (yEnd - yTop) / Math.max(1, curves.length - 1));
  for (let i = 1; i < ends.length; i++) ends[i].pos = Math.max(ends[i].pos, ends[i - 1].pos + gap);
  for (let i = ends.length - 1; i >= 0; i--) ends[i].pos = Math.min(ends[i].pos, ends[i + 1] ? ends[i + 1].pos - gap : yEnd);
  return { lines, times, ticks, dates, markers, x, y, dateLabel, left, right, yTop, yEnd, gap, ends };
}

type Marker = ReturnType<typeof chartLayout>["markers"][number];

function GroupMarkers({ markers, width, curves, metric, label }: {
  markers: Marker[]; width: number; curves: TrendCurve[]; metric: TrendMetric; label: string;
}) {
  const [open, setOpen] = useState<number>();
  const root = useRef<HTMLDivElement>(null);
  // Adjacent switches share a trigger on narrow screens. Their rules and readings stay separate.
  const groups: { left: number; events: Marker[] }[] = [];
  for (const event of markers) {
    const left = Math.max(0, Math.min(event.pos - 36, width - 74));
    const prior = groups.at(-1);
    if (prior && left - prior.left < 76) prior.events.push(event);
    else groups.push({ left, events: [event] });
  }
  useEffect(() => {
    if (open === undefined) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(undefined);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(undefined);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const shown = open === undefined ? undefined : groups[open];
  const format = (at: string) => beijingDateTime.format(new Date(at));
  return <div ref={root} className="trend-markers"
    onPointerLeave={e => { if (e.pointerType === "mouse") setOpen(undefined); }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(undefined); }}>
    {groups.map(({ left, events }, i) => <button key={events[0].after.at} className="trend-boundary"
      type="button" style={{ left }} aria-expanded={open === i}
      aria-label={"分组调整 " + events.map(e => format(e.after.at)).join("、")}
      onPointerEnter={e => { if (e.pointerType === "mouse") setOpen(i); }}
      onClick={e => {
        const mouse = "pointerType" in e.nativeEvent && e.nativeEvent.pointerType === "mouse";
        setOpen(open === i && !mouse ? undefined : i);
      }}>
      分组调整{events.length > 1 && " ×" + events.length}
    </button>)}
    {shown && <div className="trend-boundary-info" role="region" aria-label="分组调整前后"
      style={{ left: Math.max(0, Math.min(width - 382, shown.left - 150)) }} tabIndex={0}>
      {shown.events.map(({ before, after, modelChanged }) => {
        const sharedScope = before.patch === after.patch && before.rank === after.rank && before.windowDays === after.windowDays;
        const window = (b: TrendBatch) => b.windowDays === 1 ? "24 小时" : b.windowDays + " 天";
        return <section key={after.at}>
          <strong>分组调整{modelChanged && "　" + before.model + " → " + after.model}</strong>
          {sharedScope && <small>{after.patch} · {rankLabel(after.rank)} · {window(after)}</small>}
          <table><thead><tr><th>{label}</th>{[before, after].map(b =>
            <th key={b.at}><time dateTime={b.at}>{format(b.at)}</time>
              {!sharedScope && <small>{b.patch}<br />{rankLabel(b.rank)}<br />{window(b)}</small>}
            </th>)}</tr></thead>
            <tbody>{curves.map(curve => {
              const [a, b] = [before, after].map(batch => curve.readings.find(p => p.at === batch.at));
              if (!modelChanged && a?.clusterId === b?.clusterId) return null;
              const switched = a?.board && b?.board && a.board.href !== b.board.href;
              return <tr key={curve.id}>
                <th scope="row" style={{ color: curve.color }}>
                  {switched ? <>{a.board?.name} → {b.board?.name}</> : b?.board?.name ?? a?.board?.name ?? curve.name}
                </th>
                {[a, b].map((p, i) => <td key={i}>{formatTrendMetric(p, metric)}
                  {p && <small>{p.games.toLocaleString("zh-CN")} 场</small>}
                  {!modelChanged && p?.clusterId != null && <small>组 {p.clusterId}</small>}
                </td>)}
              </tr>;
            })}</tbody></table>
        </section>;
      })}
    </div>}
  </div>;
}

export function CompTrendChart({ curves, metric, label, timeline, raw, focus, onFocus, onToggle, cursor, setCursor }: {
  timeline: TrendBatch[]; label: string;
  curves: TrendCurve[]; metric: TrendMetric; raw: boolean; focus?: string;
  cursor?: string; setCursor: (at?: string) => void;
  onFocus: (id?: string) => void; onToggle: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 760, height: 330 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  const { width, height } = size;
  const { lines, times, ticks, dates, markers, x, y, left, right, yTop, yEnd, gap, ends, dateLabel } =
    useMemo(() => chartLayout(curves, metric, width, height, raw, timeline), [curves, metric, width, height, raw, timeline]);
  const active = cursor && times.includes(cursor) ? cursor : undefined;
  const selected = lines.find(curve => curve.id === focus);
  const marked = selected?.readings.find(row => row.at === cursor);
  const labelX = marked && x(marked.at);
  const labelY = marked && marked[metric] !== null ? y(marked[metric]) : undefined;
  const sorted = selected ? [...lines.filter(line => line !== selected), selected] : lines;
  const dense = (right - left) / times.length < 10;
  const radius = dense ? raw ? 1.5 : 2.4 : raw ? 2.8 : 3.5;
  function inspect(clientX: number) {
    const pos = clientX - frame.current!.getBoundingClientRect().left;
    setCursor(times.reduce((a, b) => Math.abs(x(a) - pos) < Math.abs(x(b) - pos) ? a : b));
  }

  return <div className="trend-canvas" ref={frame} data-dense={curves.length > 6}
    onPointerLeave={event => { if (event.pointerType === "mouse") setCursor(undefined); onFocus(); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setCursor(undefined); }}>
    <svg onPointerLeave={event => { if (event.pointerType === "mouse") setCursor(undefined); }} viewBox={`0 0 ${width} ${height}`} width="100%" height="100%" role="slider"
      tabIndex={0} aria-label={raw ? "对比阵容走势，左右键查看各时点" : "对比阵容走势，左右键逐日查看"} aria-valuemin={1} aria-valuemax={times.length}
      aria-valuenow={active ? times.indexOf(active) + 1 : times.length}
      aria-valuetext={beijingDateTime.format(new Date(active ?? times.at(-1)!))}
      onKeyDown={event => {
        if (event.key === "Escape") { setCursor(undefined); return; }
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const index = active ? times.indexOf(active) : times.length - 1;
        setCursor(times[Math.min(times.length - 1, Math.max(0, index + (event.key === "ArrowLeft" ? -1 : 1)))]);
      }}
      onPointerMove={event => { if (event.pointerType === "mouse" || event.buttons) inspect(event.clientX); }}
      onPointerDown={event => {
        if (event.pointerType !== "mouse") event.currentTarget.focus({ preventScroll: true });
        inspect(event.clientX);
      }}>
      {ticks.map(value => <g key={value}>
        <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke={metric === "score" && value === 100 ? "var(--muted)" : "var(--line)"} strokeDasharray="3 4" />
        <text x={left - 8} y={y(value) + 4} textAnchor="end">
          {metric === "score" ? value : metric === "mean" ? value.toFixed(2) : Number((value * 100).toFixed(2)) + "%"}
        </text>
      </g>)}
      {markers.map(({ after, pos }) => <line key={after.at} data-group-change={after.at} x1={pos} x2={pos}
        y1={34} y2={yEnd} stroke="var(--accent)" strokeDasharray="4 4" opacity=".65" pointerEvents="none" />)}
      {dates.map(at => <text key={at} x={x(at)} y={height - 8} textAnchor="middle">{dateLabel(at)}</text>)}
      {active && <line x1={x(active)} x2={x(active)} y1={yTop} y2={yEnd} stroke="var(--muted)" strokeDasharray="4 3" />}
      {sorted.map(curve => {
        const last = curve.readings.at(-1)!;
        const selected = focus === curve.id;
        const date = active && curve.readings.find(p => p.at === active);
        const path = curve.path;
        return <g key={curve.id} className="trend-curve" opacity={focus && !selected ? .16 : 1} color={curve.color}>
          <path d={path} fill="none" stroke="currentColor" strokeWidth={selected ? 3.8 : dense ? 1.7 : 2.5} strokeLinejoin="round" strokeLinecap="round" />
          <path d={path} stroke="transparent" strokeWidth="12" fill="none" pointerEvents="stroke"
            onPointerMove={e => { if (e.pointerType === "mouse") onFocus(curve.id); }} onPointerLeave={() => onFocus()}
            onClick={event => {
              if ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch") return;
              onToggle(curve.id);
            }} />
          <line x1={right} x2={width - 22} y1={y(last[metric]!)} y2={ends.find(end => end.id === curve.id)!.pos}
            stroke="currentColor" strokeWidth="1.3" strokeDasharray="2 3" opacity=".85" pointerEvents="none" />
          {curve.readings.map(p => p[metric] !== null &&
            <circle key={p.at} data-at={p.at} cx={x(p.at)} cy={y(p[metric])} r={date === p ? 5 : p === last ? 4.5 : radius}
              stroke="var(--panel)" strokeWidth={dense && p !== last && date !== p ? .5 : 1.25} fill="currentColor" pointerEvents="none" />)}
        </g>;
      })}
    </svg>
    {markers.length > 0 && <GroupMarkers key={String(raw)} markers={markers} width={width} curves={curves} metric={metric} label={label} />}
    {selected && marked && labelX !== undefined && labelY !== undefined && <div className="trend-inspect" aria-hidden="true"
      style={{ color: selected.color, left: labelX, top: labelY,
        transform: "translate(" + (labelX > width / 2 ? "calc(-100% - 12px)" : "12px") + ", " +
          (labelY > height / 2 ? "calc(-100% - 12px)" : "12px") + ")" }}>
      {marked.board?.name ?? selected.name}　{formatTrendMetric(marked, metric)}
    </div>}
    {times.length === 1 && !raw && curves.some(curve => curve.readings.length > 1) &&
      <span className="trend-first">仅一天数据，切到分时查看</span>}
    {curves.map((curve, i) => <button type="button" key={curve.id}
      className="trend-end" aria-label={"查看" + curve.name + "走势"} title={curve.name}
      data-dim={!!focus && focus !== curve.id} data-lit={focus === curve.id}
      style={{ top: ends.find(end => end.id === curve.id)!.pos, color: curve.color, height: gap }}
      onPointerMove={event => {
        if (event.pointerType !== "mouse") return;
        setCursor(undefined);
        onFocus(curve.id);
      }}
      onPointerLeave={() => onFocus()} onClick={() => onToggle(curve.id)}>
      <span>{curve.image ? <img src={curve.image} alt="" /> : i + 1}</span>
    </button>)}
  </div>;
}
