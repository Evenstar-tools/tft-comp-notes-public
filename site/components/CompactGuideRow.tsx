"use client";

import { ChevronDown, LayoutGrid, List } from "lucide-react";
import dynamic from "next/dynamic";
import type { ReactNode, Ref } from "react";
import { archiveOrders, type ArchiveOrder, type ArchiveView } from "@/domain/archive-layout";
import type { Section } from "@/domain/document";
import { boardLevel, guideActionSummary, guideBoardName, guideLink, guideRoster, readingNotes } from "@/domain/guide-reading";
import { authoredDirectoryRoute } from "@/domain/reroll-stages";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import type { Season, Team } from "@/domain/types";
import { homeGuideReturn } from "@/lib/home-position";
import { formatGameCount } from "@/lib/game-count";
import { GuideEditorLink } from "./GuideEditorLink";
import { ItemIcon } from "./ItemIcon";
import "./compact-guide-row.css";

const GuideBoardPeek = dynamic(() => import("./GuideBoardPeek"), { loading: () => <p role="status">正在打开棋盘…</p> });
type LayoutProps = { view: ArchiveView; change: (next: ArchiveView) => void };

export function ArchiveLayoutSwitch({ view, change, latest }: LayoutProps & { latest: boolean }) {
  const compact = view.layout === "compact";
  return <div className="archive-layout-switch">
    {!latest && <select aria-label="攻略排序" value={view.order ?? ""}
      onChange={event => change({ ...view, order: event.target.value as ArchiveOrder || undefined })}>
      <option value="">默认排序</option>
      {Object.entries(archiveOrders).map(([id,label]) => <option value={id} key={id}>{label}</option>)}
    </select>}
    <div role="group" aria-label="攻略排版">
      <button type="button" aria-pressed={!compact} onClick={() => change({ order: view.order })}><LayoutGrid size={15} />卡片</button>
      <button type="button" aria-pressed={compact} onClick={() => change({ ...view, layout:"compact" })}><List size={16} />紧凑列表</button>
    </div>
  </div>;
}

export function CompactHeader() {
  return <div className="compact-guide-head compact-guide-line" aria-hidden="true">
    {["阵容", "打法", "上场棋子", "主 C 配装", "均名", "前四率", "登顶率", "场数"].map(title => <span key={title}>{title}</span>)}
  </div>;
}

export function CompactGuideRow({ view, change, cardId, title, style, badges, section, data, team, teams, home,
  opening, condition, mean, topFourRate, winRate, games, tone, description, anchor, link }: LayoutProps & {
  cardId: string; title: string; style?: string; badges?: ReactNode; section: Section; data: Season;
  team: Team; teams: Team[]; home: string; opening?: string; condition?: string;
  mean?: string; topFourRate?: number | null; winRate?: number | null; games?: number;
  tone: string; description: string; anchor?: Ref<HTMLAnchorElement>; link: string;
}) {
  const expanded = view.peek === cardId;
  const route = authoredDirectoryRoute(section, team.id)?.teamId;
  const choices = expanded ? teams.filter(t => t.id === team.id || (!t.guideOnly && t.pieces.length &&
    (!route || authoredDirectoryRoute(section,t.id)?.teamId === route)))
    .sort((a,b) => boardLevel(section,a) - boardLevel(section,b)) : [];
  const current = choices.find(t => t.id === view.stage) ?? team;
  const href = expanded ? guideLink(section, current.id, homeGuideReturn(home, cardId, current.id)) : link;
  const notes = readingNotes(section, current, data);
  const members = guideRoster(current, data, notes.roles);
  const carry = members.find(member => member.role === "主C" || member.role === "主输出");
  const percent = (rate?: number | null) => mean && rate != null ? (rate*100).toFixed(1) + "%" : "—";
  const step = expanded && guideActionSummary(notes.stage);
  const entry = expanded && guideActionSummary(opening);
  const actionId = "peek-" + cardId;
  return <article className="compact-guide-row" id={"guide-card-" + cardId} data-open={expanded || undefined}>
    <button className="compact-guide-line" type="button" aria-expanded={expanded}
      aria-controls={expanded ? actionId : undefined} aria-label={title + (expanded ? " 收起棋盘" : " 展开棋盘")}
      onClick={() => change({ ...view, peek: expanded ? undefined : cardId, stage: undefined })}>
      <span className="compact-guide-name"><strong>{title}</strong>{badges}{condition && <small>{condition}</small>}</span>
      <span className="compact-guide-style">{style}</span>
      <span className="compact-guide-units">
        {members.map(({piece,unit}) => <img key={piece.instanceId} alt={unit.name} className={"cost-"+unit.cost}
          src={smallPortrait(unit.image)} width={34} height={34} loading="lazy" title={unit.name + " · " + piece.stars + "星"} />)}
      </span>
      <span className="compact-guide-items">{carry?.piece.items.map((id,i) => {
        const item = data.items.find(row => row.id === id);
        return <span key={i} title={item?.name}><ItemIcon item={item} size={24} /></span>;
      })}</span>
      <b data-tone={tone} title={description}>{mean ?? "—"}</b>
      <span>{percent(topFourRate)}</span><span>{percent(winRate)}</span>
      <span title={games ? games+" 场" : undefined}>{games ? formatGameCount(games) : "—"}</span>
      <ChevronDown aria-hidden size={16} />
    </button>
    <a className="compact-guide-link" ref={anchor} href={href} data-home-board={current.id} aria-label={title + " 攻略"}>攻略</a>
    {expanded && <div id={actionId}><GuideBoardPeek board={current} data={data}
      controls={choices.map(choice => {
        const level = boardLevel(section,choice);
        const multiple = choices.some(other => other.id !== choice.id && boardLevel(section,other) === level);
        const variant = multiple ? guideBoardName(choice).split("·").at(-1)?.trim() : undefined;
        return <button key={choice.id} type="button" aria-pressed={choice.id === current.id}
          onClick={() => change({ ...view, stage: choice.id })}>
          {level} 级{variant ? " · "+variant : ""}
        </button>;
      })}
      note={(entry || step) && <>
        {entry && <p><b>开局</b>{entry}</p>}
        {step && step !== entry && <p><b>节奏</b>{step}</p>}
      </>}
      actions={<><a href={href} data-home-board={current.id}>查看攻略 →</a>
        <GuideEditorLink duel title={title} team={current} href={href} /></>}
    /></div>}
  </article>;
}
