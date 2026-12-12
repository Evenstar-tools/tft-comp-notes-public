import { smallPortrait } from "@/domain/small-portrait.mjs";
import { guideRoster, type GuideRole } from "@/domain/guide-reading";
import { traitCounts, traitGroup } from "@/domain/team";
import type { Season, Team } from "@/domain/types";
import { Stars, TraitBadge } from "./Glyphs";
import { ItemIcon } from "./ItemIcon";
import "./guide-card-board.css";

type RosterMember = ReturnType<typeof guideRoster>[number];

function cardRole({ role, piece }: RosterMember) {
  if (role === "主C" || role === "主输出") return "主C";
  if (role === "主坦" || (role === "副C" && piece.items.length === 3)) return role;
}

function shortName(member: RosterMember) {
  return member.unit.id === "renata-glasc" ? "烈娜塔" : member.unit.name.split(" · ")[0];
}

export function GuideCardBoard({ team, data, roles, chaseTargets, eager, rosterId }: {
  team: Team; data: Season; roles: GuideRole[]; chaseTargets: readonly string[]; eager: boolean; rosterId: string;
}) {
  const members = guideRoster(team, data, roles);
  const roster = [...members.filter(cardRole), ...members.filter(member => !cardRole(member))];
  const traits = traitCounts(team.pieces, data.units, data.traits, data.items)
    .filter(trait => traitGroup(trait) === "已开常规").slice(0, 3);
  const itemMap = new Map(data.items.map(item => [item.id, item]));
  const lineupLabel = roster.map(member => {
    const { unit, piece } = member;
    const role = cardRole(member);
    if (!role) return unit.name;
    const equipment = piece.items.map(id => itemMap.get(id)?.name ?? id).join("、");
    return [`${unit.name} ${role} ${piece.stars} 星`, equipment].filter(Boolean).join(" ");
  }).join("、");
  const flexSlots = team.flexSlots ?? [];
  return <span className="guide-card-board">
    <span className="guide-card-traits">
      {traits.map(trait => <span key={trait.id} title={(trait.gameName ?? trait.name) + " " + trait.level + (trait.countMode === "stars" ? " 星" : "")}>
        <TraitBadge trait={trait} size={15} tone="active" /><b>{trait.level}</b>
      </span>)}
    </span>
    <span id={rosterId} className="sr-only">{lineupLabel}</span>
    <span className="guide-card-avatars">
      {roster.map(member => {
        const { piece, unit } = member;
        const chaseThree = piece.stars === 3 && chaseTargets.includes(unit.id);
        const role = cardRole(member);
        return <span className={"guide-card-avatar cost-" + unit.cost} data-core={role} data-unit-id={unit.id} key={piece.instanceId}
          title={unit.name + (chaseThree ? " · 追三星" : role ? ` · ${piece.stars} 星` : "")}>
          <span className="guide-card-portrait">
            <img src={smallPortrait(unit.image)} alt="" width={56} height={42} draggable={false} loading={eager ? "eager" : "lazy"} decoding="async" />
            {(role || chaseThree) && <Stars className="guide-card-stars" count={piece.stars} size={12} />}
          </span>
          {role && <>
            {piece.items.length > 0 && <span className="guide-card-items">{piece.items.map((id, index) => {
              const item = itemMap.get(id);
              return <span data-item-id={id} title={item?.name ?? id} key={index}><ItemIcon item={item} size={15} /></span>;
            })}</span>}
            <span className="guide-card-unit">{shortName(member)}</span>
            <span className="guide-card-role">{role}</span>
          </>}
        </span>;
      })}
      {flexSlots.map((slot, index) => <span className="guide-card-avatar guide-card-flex-slot" key={"flex-" + slot.position + "-" + index}
        title={slot.label ? `灵活位 · ${slot.label}` : "灵活位"}>
        <span className="guide-card-portrait guide-card-flex-portrait" aria-hidden="true">?</span>
      </span>)}
    </span>
  </span>;
}
