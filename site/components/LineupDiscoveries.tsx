"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import snapshot from "@/data/lineup-discoveries.json";
import patch from "@/data/current-patch.json";
import { sectionTeams } from "@/domain/document-flow";
import { formatGameCount } from "@/lib/game-count";
import type { Section } from "@/domain/document";
import type { Season, Unit } from "@/domain/types";
import { scoutingTraits, unlistedClues, type LineupClue, type MatchExample, type ScoutSample } from "@/domain/lineup-discoveries";
import "./lineup-discoveries.css";

function External({ href, label }: { href: string; label: string }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{label}<ArrowUpRight size={13} aria-hidden /></a>;
}

function Face({ unit }: { unit?: Unit }) {
  return unit && <img className="ld-face" src={unit.image} width="30" height="30" alt={unit.name} title={unit.name} loading="lazy" />;
}

function SampleMean({ title, sample }: { title: string; sample: ScoutSample | null }) {
  return <span className="ld-score">
    <small className="ld-local-label">{title}均名</small>
    <b>{sample?.mean?.toFixed(2) ?? "—"}</b>
    {sample && <small>{formatGameCount(sample.games)} 场</small>}
  </span>;
}

function Result({ title, sample }: { title: string; sample: ScoutSample }) {
  return <tr>
    <th scope="row"><External label={title} href={sample.url} /></th>
    <td>{sample.games.toLocaleString("zh-CN")}</td>
    <td>{sample.mean?.toFixed(2) ?? "—"}</td>
    <td>{sample.top4 == null ? "—" : (100 * sample.top4).toFixed(1) + "%"}</td>
  </tr>;
}

function Lobby({ match, units }: { match: MatchExample; units: Map<string, Unit> }) {
  return <div className="ld-lobby">
    <div className="ld-title">
      <h4>同场名次</h4>
      <External label="MetaTFT 战绩" href={match.url} />
    </div>
    <ol aria-label={match.name + "的对局"}>
      {match.lobby?.map(seat =>
        <li key={seat.placement} aria-current={seat.placement === match.placement}>
          <b>#{seat.placement}</b><span>{seat.level}级</span>
          <div className="ld-roster">{seat.units.map((id,i) => <Face key={i} unit={units.get(id)} />)}</div>
        </li>)}
    </ol>
    <h4>{match.name} · 本局配装</h4>
    <div className="ld-builds">
      {match.units.filter(u => u.items.length > 0).sort((a,b) => b.items.length - a.items.length).map(u =>
        <div key={u.id}><Face unit={units.get(u.id)} /><div><b>{u.name} · {u.stars} 星</b><small>{u.items.join("、")}</small></div></div>)}
    </div>
  </div>;
}

function Evidence({ row, season, units }: { row: LineupClue; season: Season; units: Map<string, Unit> }) {
  const [active, choose] = useState(0);
  const match = row.examples[active];
  const { core, original, variant } = row.stats;
  const changes = scoutingTraits(season, row.original, row.roster);
  return <div className="ld-evidence">
    <div className="ld-left">
      <div className="ld-title">
        <h4>{row.guide ? "变阵分析" : "新阵容"}</h4>
        {row.guideUrl && <External href={row.guideUrl} label="原攻略" />}
      </div>
      {row.kind === "new" && <p>{row.change}</p>}
      <p className="ld-muted"><strong>{row.verdict}</strong>　{row.note}</p>
      {changes.length > 0 && <p className="ld-traits">天然羁绊　{changes.join(" · ")}</p>}
      <table>
        <thead><tr><th>钻石以上</th><th>场数</th><th>均名</th><th>前四率</th></tr></thead>
        <tbody>
          {original && <Result title={row.level + " 级原盘"} sample={original} />}
          <Result title={row.level + (row.kind === "variant" ? " 级变阵" : " 级固定盘")} sample={variant} />
          <Result title="全人口核心" sample={core} />
        </tbody>
      </table>
      <p className="ld-muted">核心同场　{core.units.join("、")}</p>
      <details className="ld-gear"><summary>常见配装</summary>
        {row.gearChanges.map(g => <p key={g}>{g}</p>)}
      </details>
      <div className="ld-title">
        <h4>宗师与王者</h4>
        <External label="MetaTFT 逐局" href={row.source} />
      </div>
      <p className="ld-muted">{row.playerCount} 人 · {row.lobbies} 局 · {row.games} 条结算</p>
      <p className="ld-muted">最早可见 {row.firstSeen.slice(5)}　首次发现 {row.firstDetected.slice(5)}{row.truncated ? " · 来源限最近 100 条" : ""}</p>
      <div className="ld-players">
        {row.examples.map((player, index) => <div key={player.matchId + player.placement}>
          <button type="button" aria-pressed={active === index} onClick={() => choose(index)}>
            <b>#{player.placement}</b><span>{player.name}<small>{player.region} · {player.rank}</small></span>
            <time>{player.at.slice(5)}</time>
          </button>
          <External href={player.url} label="战绩" />
        </div>)}
      </div>
    </div>
    <Lobby match={match} units={units} />
  </div>;
}

export default function LineupDiscoveries({ season, sections }: { season: Season; sections: Section[] }) {
  const [active, select] = useState("");
  const [filter, setFilter] = useState("all");
  const activeHead = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // Closing an earlier, taller entry can move the newly selected one above the viewport.
    const head = activeHead.current;
    if (head && head.getBoundingClientRect().top < parseFloat(getComputedStyle(head).scrollMarginTop)) {
      head.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [active]);
  const units = useMemo(() => new Map(season.units.map(unit => [unit.id, unit])), [season]);
  const rows = useMemo(() => unlistedClues(snapshot.results, sections.flatMap(section =>
    sectionTeams(section).map(team => team.pieces.map(piece => piece.unitId)))), [sections]);
  if (patch.build !== snapshot.build || !rows.length) return null;
  const groups = [["all", "全部"], ["new", "新阵容"], ["variant", "变阵"]];
  const visible = rows.filter(r => filter === "all" || filter === r.kind);
  return <section id="lineup-discoveries" className="ld" aria-label="阵容发现" data-filter={filter}>
    <header className="ld-title">
      <h3>阵容发现</h3>
      <div className="ld-toggles">
        {groups.map(([key, name]) => <button type="button" key={key} aria-pressed={key === filter}
          onClick={() => setFilter(key)}>{name}</button>)}
      </div>
      <small>{snapshot.patch} · {snapshot.asOf.slice(5)} 北京时间</small>
      <small className="ld-scope">钻石以上 · {filter !== "new" && "原盘与变阵同级，"}核心不限人口</small>
    </header>
    {visible.length > 0 && <div className="ld-columns" aria-hidden="true">
      <span>阵容与换人</span><span>上场棋子</span><span>近 3 天宗师以上</span>
      <span className="ld-samples">
        {filter !== "new" && <span>原盘均名</span>}
        <span>{filter === "all" ? "本盘" : filter === "new" ? "固定盘" : "变阵"}均名</span>
        <span>核心均名</span>
      </span>
    </div>}
    {visible.map(row => <div className="ld-entry" key={row.id}>
      <button type="button" className="ld-head" aria-expanded={active === row.id} ref={active === row.id ? activeHead : null}
        onClick={() => select(active === row.id ? "" : row.id)}>
        <span className="ld-kind">{row.kind === "new" ? "新阵容" : "变阵"}</span>
        <span className="ld-name"><b>{row.guide || row.name}</b>
          <small>{row.level} 级{row.kind === "variant" && (" · " + row.change)
            .split(/(?<=[、，])/).map((part, index) => <span key={index}>{part}</span>)}</small>
        </span>
        <span className="ld-roster">{row.examples[0].units.map(u => {
          const unit = units.get(u.id);
          return <span key={u.id} className={row.into.includes(u.name) ? "ld-added" : ""}>
            {unit?.image ? <Face unit={unit} /> : u.name}
          </span>;
        })}</span>
        <span className="ld-recent"><span className="ld-local-label">3 天内 </span>{row.recent.playerCount} 人<small className="ld-local-label">宗师以上</small></span>
        <span className="ld-samples">
          {row.kind === "variant" && <SampleMean title="原盘" sample={row.stats.original} />}
          <SampleMean title={row.kind === "variant" ? "变阵" : "固定盘"} sample={row.stats.variant} />
          <SampleMean title="核心" sample={row.stats.core} />
        </span>
        <ChevronDown size={16} aria-hidden />
      </button>
      {active === row.id && <Evidence row={row} season={season} units={units} />}
    </div>)}
    {!visible.length && <p className="ld-muted">这批暂无{filter === "new" ? "新阵容" : "变阵"}</p>}
  </section>;
}
