import { guideCorePlacement } from "@/components/GuidePlacement";
import currentPatch from "@/data/current-patch.json";
import baselineFamily from "@/data/guide-family-stats.json";
import placements from "@/data/guide-placement.json";
import type { Section } from "@/domain/document";
import type { ComparisonStats } from "@/domain/guide-compare";
import { familyRosterMatches, type GuideFamilyBatch } from "@/domain/guide-family-stats";
import { allowsWebGuideStats, placementEvidenceKind } from "@/domain/guide-placement";
import { guideSystems } from "@/domain/guide-variant-strip";
import { heroAugmentCategory, heroAugmentForGuide } from "@/domain/hero-augments";
import type { Team } from "@/domain/types";

export function comparisonStats(edition: string, reviewedRollingPatch?: string, families: GuideFamilyBatch = baselineFamily) {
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
        if (board.publishedRosterNeedsReview || !allowsWebGuideStats(section, board.id) ||
            section.webStageStats?.[board.id] !== undefined ||
            section.reroll?.stages.some(stage => stage.teamId === board.id && stage.ownEvidenceOnly)) continue;
        const sharedCore = core && core.conditions?.population === undefined &&
          (!board.publishedRosterChanged || core.systemSample && core.conditions?.teamId === board.id) ? core : undefined;
        const sample = sharedCore ?? (family && familyRosterMatches(family, board) ? family : undefined);
        if (!sample || sample.mean === undefined) continue;
        const label = !sharedCore || sharedCore.systemSample ? "体系均名" :
          placementEvidenceKind(sharedCore) === "lineup" ? "共现均名" : "核心均名";
        results.set(board.id, {
          label, mean: sample.mean, topFourRate: sample.topFourRate, winRate: sample.winRate, games: sample.games,
          scope: sharedCore ? sharedCore.sampleScope : family?.name,
        });
      }
    }
    return results;
  };
}
