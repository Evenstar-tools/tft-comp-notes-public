import type { Publication, Section } from "./document";
import { sectionTeams, sharedConditionBoard } from "./document-flow.ts";
import { heroAugmentCategory } from "./hero-augments.ts";
import { allowsWebGuideStats, type PlacementBatch } from "./guide-placement.ts";
import { boardLevel } from "./guide-reading.ts";
import { usedPopulation } from "./team.ts";
import type { Piece, Season, Team, TeamCondition } from "./types";
import { sameEdition } from "./version-updates.ts";

export function boardQuerySignature(pieces: Piece[]) {
  return JSON.stringify([usedPopulation(pieces), pieces.map(piece => piece.unitId).sort()]);
}

function requiredConditionKeys(conditions?: TeamCondition[]) {
  return (conditions ?? []).filter(condition => condition.kind === "required").map(condition =>
    JSON.stringify("augmentId" in condition ? ["augment", condition.augmentId] : ["item", condition.itemId, condition.recipientId])).sort();
}

function sharedRequirements(section: Section) {
  return requiredConditionKeys(sharedConditionBoard(section, sectionTeams(section))?.guideConditions);
}

function restrictedEquipment(team: Pick<Team, "pieces">, data: Pick<Season, "items">) {
  const items = new Set(team.pieces.flatMap(piece => piece.items));
  if (!Array.isArray(data.items)) return [...items].sort();
  return data.items.filter(item => items.has(item.id) && (item.traitId || item.category === "emblem" || item.category === "team-size"))
    .map(item => item.id).sort();
}

export function supportsOrdinaryBoardQuery(section: Section, team: Team, data: Pick<Season, "items">, shared = sharedRequirements(section)) {
  const roster = team.pieces.map(piece => piece.unitId);
  return !team.flexSlots?.length && new Set(roster).size === roster.length &&
    section.category !== heroAugmentCategory && section.category !== "纹章阵容" &&
    !team.publishedRosterNeedsReview && !shared.length &&
    !requiredConditionKeys(team.conditions).length && !restrictedEquipment(team, data).length;
}

export function markPublishedBoardQueryScope(before: Section, after: Section, data: Season, changedTeamIds: Set<string>): Section {
  const priorShared = sharedRequirements(before);
  const currentShared = sharedRequirements(after);
  const changedShared = JSON.stringify(priorShared) !== JSON.stringify(currentShared);
  const original = new Map(sectionTeams(before).map(team => [team.id, team]));
  const mark = (team: Team): Team => {
    const prior = original.get(team.id);
    if (!prior || (!changedShared && !changedTeamIds.has(team.id))) return team;
    const rosterChanged = boardQuerySignature(prior.pieces) !== boardQuerySignature(team.pieces);
    const changedRequirements = JSON.stringify(requiredConditionKeys(prior.conditions)) !== JSON.stringify(requiredConditionKeys(team.conditions));
    const requiresReview = changedShared || changedRequirements ||
      (!supportsOrdinaryBoardQuery(after, team, data, currentShared) &&
        (rosterChanged || supportsOrdinaryBoardQuery(before, prior, data, priorShared)));
    return {
      ...team,
      ...(rosterChanged && { publishedRosterChanged: true as const }),
      ...(requiresReview && { publishedRosterNeedsReview: true as const }),
    };
  };
  return { ...after, team: after.team && mark(after.team), teams: after.teams?.map(mark) };
}

export function publishedBoardRefreshPlan(
  publication: Publication,
  placement: Pick<PlacementBatch, "build" | "records" | "sampleStatus">,
  build: string,
  unitIds: Record<string, string>,
) {
  const review: { sectionId: string; teamId: string; signature: string }[] = [];
  const sampled: typeof review = [];
  // Guides written on the site have no repository query; every board the
  // author left in the daily stats is sampled by its fixed roster.
  const webGuides = new Set((publication.webGuides ?? []).map(guide => guide.id));
  const boards = publication.sections.flatMap(section => {
    const sectionId = section.id;
    const data = section.gameData ?? publication.season;
    const webGuide = webGuides.has(sectionId);

    const teams = sectionTeams(section);
    const effectiveIds = new Set(teams.filter(team => !team.boardOverrideConflict).map(team => team.id));
    const overridden = new Set((publication.boardOverrides ?? [])
      .filter(edit => edit.sectionId === sectionId && effectiveIds.has(edit.teamId) && sameEdition(edit.edition, data.id))
      .map(edit => edit.teamId));
    if (!overridden.size && !webGuide && !section.webStageStats) return [];
    const shared = sharedRequirements(section);
    return teams.flatMap(team => {
      const teamId = team.id;
      const webStage = section.webStageStats?.[teamId];
      const enrolled = webStage ?? (webGuide ? allowsWebGuideStats(section, teamId) : undefined);
      const originalChanged = team.publishedRosterNeedsReview || (team.publishedRosterChanged && overridden.has(teamId));
      if (enrolled === false || (enrolled === undefined && !originalChanged)) return [];
      const roster = team.pieces.map(piece => piece.unitId).sort();
      const signature = boardQuerySignature(team.pieces);
      const population = usedPopulation(team.pieces);
      if ((webStage && population !== boardLevel(section, team)) ||
        !supportsOrdinaryBoardQuery(section, team, data, shared) || roster.some(id => !unitIds[id])) {
        // Preserve the signature shape used for reviews of active boards.
        review.push({ sectionId, teamId, signature: JSON.stringify([signature, shared, requiredConditionKeys(team.conditions),
          restrictedEquipment(team, data), false]) });
        return [];
      }
      const complete = placement.sampleStatus !== "pending" && placement.build === build && placement.records.some(record =>
        record.querySignature === signature && record.build === build && record.conditions?.teamId === teamId && !record.sourcePeriod);
      if (complete) {
        sampled.push({ sectionId, teamId, signature });
        return [];
      }
      return [{ sectionId, teamId, population, roster, units: roster.map(id => unitIds[id] + "-1"), signature,
        ...(enrolled && { webGuide: true as const }) }];
    });
  });
  return { boards, review, ...(sampled.length ? { sampled } : {}) };
}
