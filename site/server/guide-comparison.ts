import { currentGuidePlacementBatch, guideCorePlacement, teamPlacement } from "@/components/GuidePlacement";
import currentPatch from "@/data/current-patch.json";
import families from "@/data/guide-family-stats.json";
import placements from "@/data/guide-placement.json";
import type { Section } from "@/domain/document";
import { comparisonFinish, comparisonLine, type ComparisonStats } from "@/domain/guide-compare";
import { familyRosterMatches } from "@/domain/guide-family-stats";
import { allowsWebGuideStats, placementEvidenceKind, type PlacementBatch } from "@/domain/guide-placement";
import { boardLevel } from "@/domain/guide-reading";
import { guideSystems } from "@/domain/guide-variant-strip";
import { heroAugmentCategory, heroAugmentForGuide } from "@/domain/hero-augments";
import type { Team } from "@/domain/types";

export function comparisonStats(edition: string, reviewedRollingPatch?: string) {
  const hasFixed = currentGuidePlacementBatch(edition) && (placements as PlacementBatch).sampleStatus !== "pending";
  return (section: Section, teams: Team[]) => {
    const results = new Map<string, ComparisonStats>();
    const hero = section.category === heroAugmentCategory || heroAugmentForGuide(section);
    const systems = guideSystems(section, families, edition, currentPatch, placements.minGames, reviewedRollingPatch);
    for (const system of systems) {
      const boards = teams.filter(board => system.boardIds.includes(board.id));
      // Match the guide overview's priority within this route, never across variants.
      const core = guideCorePlacement(section, boards, system.teamId, { systemOnly: !!system.stat || !!hero });
      const family = system.stat;
      for (const board of boards) {
        if (board.publishedRosterNeedsReview || !allowsWebGuideStats(section, board.id)) continue;
        const stats: ComparisonStats = {};
        if (hasFixed && !hero) {
          const fixed = teamPlacement(board, section, "fixed", { includeEmpty: true });
          stats.finish = comparisonFinish(board, boardLevel(section, board), fixed, placements.minGames);
        }
        const ownOnly = section.webStageStats?.[board.id] !== undefined ||
          section.reroll?.stages.some(stage => stage.teamId === board.id && stage.ownEvidenceOnly);
        if (!ownOnly && core && core.conditions?.population === undefined &&
            (!board.publishedRosterChanged || core.systemSample && core.conditions?.teamId === board.id)) {
          const label = core.systemSample ? "阵容体系" : placementEvidenceKind(core) === "lineup" ? "名单共现" : "全人口核心";
          stats.overall = comparisonLine(label, core, core.sampleScope);
        } else if (!ownOnly && family && familyRosterMatches(family, board)) {
          stats.overall = comparisonLine("阵容体系", family, family.name);
        }
        if (stats.finish || stats.overall) results.set(board.id, stats);
      }
    }
    return results;
  };
}
