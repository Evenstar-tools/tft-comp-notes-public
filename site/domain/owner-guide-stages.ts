import { z } from "zod";
import type { Section } from "./document";
import { sectionTeams } from "./document-flow.ts";
import { auditGuideBoard } from "./guide-audit.ts";
import { boardLevel, boardLevelWarning, guideBoardName, readingNotes } from "./guide-reading.ts";
import { boardPublicSlugFor, reservedGuideBoardSlugs } from "./guide-slugs.ts";
import { createId } from "./id.ts";
import { supportsOrdinaryBoardQuery } from "./owner-board-query.ts";
import { publishedBoardContent } from "./published-board-layout.ts";
import { teamBoardSchema } from "./team-board-schema.ts";
import { mixedForms, usedPopulation } from "./team.ts";
import type { Season, Team } from "./types";
import { detectWebGuideRoles } from "./web-guide.ts";

export const maxOwnerStages = 3;
export const ownerStageSchema = teamBoardSchema.extend({
  teamId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  population: z.number().int().min(1).max(11),
  stats: z.boolean(),
});
export type OwnerStage = z.infer<typeof ownerStageSchema>;
export type OwnerStageOverride = { parentTeamId: string; slug: string; source: OwnerStage | null; board: OwnerStage };

const stageLabel = (name: string) => name.replace(/^\s*[一二两三四五六七八九十\d]+\s*(?:级|人口)\s*[·：:]?\s*/, "") || name;
const stageName = ({ name, population }: OwnerStage) => `${population}级 · ${stageLabel(name)}`;

export function isOwnerStageParent(section: Section, board: Team) {
  return !(section.stageTeamIds?.includes(board.id) || board.boardRole === "stage" ||
    section.reroll?.stages.some(stage => stage.teamId === board.id && stage.boardRole !== "variant"));
}

export function ownerStageBoards(section: Section, parent: Team) {
  const primaryId = section.primaryTeamId ?? sectionTeams(section)[0]?.id;
  const metadata = new Map(section.reroll?.stages.map(stage => [stage.teamId, stage]));
  return sectionTeams(section).filter(team => {
    const entry = metadata.get(team.id);
    return team.id !== parent.id && (entry
      ? !entry.archived && entry.boardRole !== "variant" && (entry.parentTeamId ?? primaryId) === parent.id
      : parent.id === primaryId && section.stageTeamIds?.includes(team.id));
  }).map((team): OwnerStage => {
    const { pieces, instrumentPositions } = publishedBoardContent(team);
    return {
      teamId: team.id, name: stageLabel(guideBoardName(team)), population: boardLevel(section, team),
      stats: section.webStageStats?.[team.id] ?? section.statsTeamIds?.includes(team.id) ?? false,
      pieces: pieces.map(({ alternate, ...piece }) => ({ ...piece, ...(alternate && { alternate }) })),
      ...(instrumentPositions && { instrumentPositions }),
    };
  });
}

export function embeddedOwnerStageCount(parent: Team) {
  return Object.values(parent.stages ?? {}).filter(stage => stage.pieces.length > 0).length;
}

export function exceedsOwnerStageLimit(parent: Team, baseline: OwnerStage[], next: OwnerStage[]) {
  const additions = next.some(board => !baseline.some(prior => prior.teamId === board.teamId));
  return additions && embeddedOwnerStageCount(parent) + next.length > maxOwnerStages;
}

export function sameOwnerStage(a: OwnerStage, b: OwnerStage) {
  const content = ({ pieces, instrumentPositions, population, stats }: OwnerStage) => ({
    pieces: pieces.map(({ position, unitId, stars, items, alternate }) => ({
      position, unitId, stars, items, ...(alternate && { alternate: { unitId: alternate.unitId, stars: alternate.stars, items: alternate.items } }),
    })).sort((left, right) => left.position - right.position),
    instrumentPositions: Object.entries(instrumentPositions ?? {}).sort(), population, stats,
  });
  return stageLabel(a.name) === stageLabel(b.name) && JSON.stringify(content(a)) === JSON.stringify(content(b));
}

export function createOwnerStage(parent: Team, name: string, population: number, copy: boolean): OwnerStage {
  const { pieces, instrumentPositions } = publishedBoardContent(parent);
  return { teamId: createId(), name, population, stats: false, pieces: copy ? pieces : [],
    ...(copy && instrumentPositions && { instrumentPositions }) };
}

export function stageSlug(section: Section, population: number, reserved: Iterable<string> = []) {
  const taken = new Set([
    ...reservedGuideBoardSlugs(section.id), ...Object.values(section.boardSlugs ?? {}), ...reserved,
  ]);
  const prefix = `lv${population}`;
  let slug = prefix;
  for (let index = 2; taken.has(slug); index++) slug = prefix + "-" + index;
  return slug;
}

export function ownerStageStatus(section: Section, edit: OwnerStageOverride) {
  const teams = sectionTeams(section);
  const parent = teams.find(team => team.id === edit.parentTeamId);
  if (!parent || !isOwnerStageParent(section, parent)) return "conflict";
  const existing = ownerStageBoards(section, parent);
  const current = existing.find(board => board.teamId === edit.board.teamId);
  if (current && sameOwnerStage(edit.source ? current : { ...current, stats: edit.board.stats }, edit.board)) {
    return boardPublicSlugFor(section, edit.board.teamId) === edit.slug ? "merged" : "conflict";
  }
  if (edit.source) return current && sameOwnerStage(current, edit.source) ? "active" : "conflict";
  if (teams.some(team => team.id === edit.board.teamId || boardPublicSlugFor(section, team.id) === edit.slug))
    return "conflict";
  return embeddedOwnerStageCount(parent) + existing.length < maxOwnerStages ? "active" : "conflict";
}

function stageTeam(section: Section, row: OwnerStage, existing?: Team): Team {
  return {
    category: section.category, notes: "", revision: 0, updatedAt: "", ...existing,
    id: row.teamId, sectionId: section.id, name: stageName(row), webTitle: stageName(row), boardRole: "stage",
    pieces: row.pieces, instrumentPositions: row.instrumentPositions,
  };
}

function stageRoles(section: Section, team: Team, data: Season, prior?: Team) {
  const detected = detectWebGuideRoles(team, data);
  const roster = new Set(team.pieces.map(piece => piece.unitId));
  const retained = prior ? readingNotes(section, prior, data).roles.map(({ label, units }) =>
    ({ label, units: units.filter(id => roster.has(id)) })).filter(({ units }) => units.length) : [];
  if (!retained.some(role => ["主C", "主输出"].includes(role.label))) retained.push({ label: "主C", units: detected.carry });
  if (!retained.some(role => role.label === "主坦")) retained.push({ label: "主坦", units: detected.tank });
  return retained;
}

export function applyOwnerStages(section: Section, edits: OwnerStageOverride[], data: Season) {
  if (!edits.length) return section;
  const teams = new Map(sectionTeams(section).map(team => [team.id, team]));
  const reroll = section.reroll ?? { stages: [], advice: {}, added: [], corrected: [] };
  const stages = new Map(reroll.stages.map(stage => [stage.teamId, stage]));
  const boardSlugs = { ...section.boardSlugs };
  const webStageStats = { ...section.webStageStats };
  const webStageParents = { ...section.webStageParents };
  const primary = section.primaryTeamId ?? sectionTeams(section)[0]?.id;
  for (const id of section.stageTeamIds ?? []) {
    const board = teams.get(id);
    if (!board || !primary || stages.has(id)) continue;
    stages.set(id, { teamId: id, parentTeamId: primary, boardRole: "stage", name: guideBoardName(board), notes: board.notes });
  }
  for (const { board, parentTeamId, slug, source } of edits) {
    const prior = teams.get(board.teamId);
    const team = stageTeam(section, board, prior);
    const roles = stageRoles(section, team, data, prior);
    const { notes = prior?.notes ?? "", ...meta } = stages.get(board.teamId) ?? {};
    stages.set(board.teamId, { ...meta, teamId: board.teamId, name: team.name, notes,
      boardRole: "stage", parentTeamId, ...(!prior && { ownEvidenceOnly: true }),
      roles });
    teams.set(board.teamId, team);
    boardSlugs[board.teamId] = slug;
    if (!source || board.stats !== source.stats) webStageStats[board.teamId] = board.stats;
    if (!prior) webStageParents[board.teamId] = parentTeamId;
  }
  const stageTeamIds = [...new Set([...(section.stageTeamIds ?? []), ...edits.map(edit => edit.board.teamId)])];
  return { ...section, team: section.team && teams.get(section.team.id), teams: [...teams.values()],
    stageTeamIds, boardSlugs, reroll: { ...reroll, stages: [...stages.values()] }, webStageStats, webStageParents };
}

export function ownerStageIssues(section: Section, board: OwnerStage, data: Season) {
  const prior = sectionTeams(section).find(team => team.id === board.teamId);
  const team = stageTeam(section, board, prior);
  const roles = stageRoles(section, team, data, prior);
  const issues: { severity: "error" | "warning"; message: string }[] = [];
  const add = (severity: "error" | "warning", message: string) => issues.push({ severity, message: `${board.name} · ${message}` });
  if (!team.pieces.length) add("error", "请摆放棋子");
  if (mixedForms(team.pieces)) add("error", "阿卡丽只能使用一种形态");
  const warning = boardLevelWarning({ ...section, reroll: undefined }, team);
  if (warning) add("warning", warning);
  if (board.stats && (usedPopulation(team.pieces) !== board.population || !supportsOrdinaryBoardQuery(section, team, data)))
    add("warning", "当前棋盘无法自动统计，请核对上场人数、纹章和定阵条件");
  for (const issue of auditGuideBoard(team, roles, data,
    { rangedOlaf: section.id === "sample-block-0281" })) {
    if (issue.severity === "waived") continue;
    const unit = data.units.find(unit => unit.id === issue.unitId);
    add(issue.severity, unit ? `${unit.name}：${issue.message}` : issue.message);
  }
  return issues;
}
