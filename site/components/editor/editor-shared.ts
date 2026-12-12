import { equipItem, indexRecipes } from "@/domain/equipment";
import { itemMap, season, unitMap } from "@/data";
import { teamConditionIssue } from "@/domain/guide-equipment-conditions";
import { mixedForms } from "@/domain/team";
import { boardStages, readTeamStage } from "@/domain/team-stages";
import type { Piece, Team } from "@/domain/types";

const equipmentRecipes = indexRecipes(season.items);
const canReceiveEquipment = (id: string, piece: Piece) => {
  const item = itemMap.get(id);
  return !!item && !!equipItem(piece.items, item, equipmentRecipes);
};
const CATEGORIES = ["待分类", "连胜", "连败", "次选", "条件定阵", "非常规构筑"];
const ITEM_GROUPS: { id: string; label: string }[] = [
  { id: "component", label: "基础散件" },
  { id: "completed", label: "合成装备" },
  { id: "emblem", label: "转职纹章" },
  { id: "team-size", label: "人口道具" },
  { id: "artifact", label: "神器" },
  { id: "support", label: "辅助装" },
  { id: "radiant", label: "光明装" },
];
type Toast = { kind: "ok" | "info" | "error"; text: string };
type Section = { id: string; title: string; level: number; category?: string };

function compatiblePlayerBackup(team: Team) {
  if (teamConditionIssue(team.conditions) || teamConditionIssue(team.guideConditions)) return false;
  return boardStages.every(stage => {
    const { pieces } = readTeamStage(team, stage);
    const loadouts = pieces.flatMap(piece => piece.alternate ? [piece, piece.alternate] : [piece]);
    return pieces.length <= 28 &&
      new Set(pieces.map(piece => piece.position)).size === pieces.length &&
      new Set(loadouts.map(piece => piece.instanceId)).size === loadouts.length &&
      !mixedForms(pieces) &&
      loadouts.every(piece => unitMap.has(piece.unitId) && piece.items.length <= 3 && piece.items.every(id => itemMap.has(id)));
  });
}

/** 有内容才算草稿：有棋子、写了备注或改过名字。空阵容不提示恢复。 */
function meaningful(team: Team) {
  return (
    team.pieces.length > 0 ||
    !!team.stages || !!team.conditions?.length || !!team.guideConditions?.length || !!team.posterFormat || !!team.webTitle ||
    !!team.notes.trim() ||
    team.name.trim() !== "未命名阵容" || team.category !== "待分类" || !!team.sectionId
  );
}
const same = (a?: Team, b?: Team) =>
  !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
function typing(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
  );
}
const cellName = (position: number) =>
  `第${Math.floor(position / 7) + 1}排第${(position % 7) + 1}格`;

export {
  equipmentRecipes, canReceiveEquipment, CATEGORIES, ITEM_GROUPS, compatiblePlayerBackup, meaningful, same, typing, cellName,
  type Toast, type Section,
};
