import { itemMap } from "@/data";
import { itemName } from "@/domain/gear-library";
import { guideLink } from "@/domain/guide-reading";
import { heroGuideGroups, type HeroGuideIndex } from "@/domain/hero-guides";
import type { Unit } from "@/domain/types";
import { ItemIcon } from "./ItemIcon";
import "./hero-board-context.css";

const roleLabels = { "主C、主坦": "主力", "副C、副坦与功能装": "副手", "过渡": "过渡", "其他上阵": "其他" };

export function HeroGuideNotice({ loading, retry }: { loading: boolean; retry: () => void }) {
  return <p role="status" className="hero-guide-notice">
    {loading ? "正在读取相关阵容…" : <>相关阵容暂不可用。<button type="button" onClick={retry}>重试</button></>}
  </p>;
}

export function HeroBoardContext({ unit, guides, returnHref, hideGear = false, retryGuides, boardId, selectBoard }: {
  unit: Unit;
  guides: HeroGuideIndex[string] | null | undefined;
  returnHref: string;
  hideGear?: boolean;
  retryGuides: () => void;
  boardId: string | null;
  selectBoard: (id: string) => void;
}) {
  const active = guides?.find(guide => guide.boardId === boardId) ?? guides?.[0];
  const groups = heroGuideGroups.map(group => ({ group, rows: guides?.filter(guide => guide.group === group) ?? [] }))
    .filter(({ rows }) => rows.length);
  const findGuide = "/?" + new URLSearchParams({ q: unit.name, scope: "unit", sort: "category" });
  const row = active && (Math.floor(active.example.position / 7) + 1);
  const items = active?.example.items.flatMap(id => itemMap.get(id) ?? []) ?? [];
  function metadata(guide: HeroGuideIndex[string][number]) {
    const { role, group, board, title } = guide;
    return [board !== title && "棋盘 " + board, group === "过渡" && group, role, guide.example.stars + " 星"]
      .filter(Boolean).join(" · ");
  }
  return (
    <section className="hero-board-context" aria-label="站位与阵容" id="hero-boards" tabIndex={-1}>
      <div className="hero-board-heading">
        <h3>站位与阵容{guides?.length ? " · " + guides.length + " 套" : ""}</h3>
        {active && <a className="hero-board-guide" href={guideLink(active.id, active.boardId, returnHref)}
          aria-label={"查看" + active.title + "攻略"}>查看攻略 ↗</a>}
      </div>
      {active ? <>
        {groups.length > 1 && <div className="hero-board-roles" role="group" aria-label="按角色定位阵容">
          {groups.map(({ group, rows }) => <button type="button" key={group} aria-pressed={active.group === group}
            onClick={() => selectBoard(rows[0].boardId)}>{roleLabels[group]} {rows.length}</button>)}
        </div>}
        {guides && guides.length > 1 ? <select aria-label="切换阵容" value={active.boardId} onChange={event => selectBoard(event.target.value)}>
          {groups.map(({ group, rows }) => <optgroup key={group} label={group}>{rows.map(guide =>
            <option key={guide.id} value={guide.boardId}>{guide.title}</option>
          )}</optgroup>)}
        </select> : <strong>{active.title}</strong>}
        <span className="hero-board-meta">{metadata(active)}</span>
        <p className="hero-board-position">{active.example.positioning ??
          `第 ${row} 排 · 第 ${active.example.position % 7 + 1} 格`}</p>
        {!hideGear && items.length > 0 && <ul className="hero-board-gear" aria-label="本盘配装">
          {items.map((item, index) => <li key={item.id + index}>
            <ItemIcon item={item} size={20} />{itemName(item)}
          </li>)}
        </ul>}
      </> : !guides ? <HeroGuideNotice loading={guides === undefined} retry={retryGuides} />
        : <a href={findGuide}>暂无对应攻略，查包含{unit.name}的阵容</a>}
    </section>
  );
}
