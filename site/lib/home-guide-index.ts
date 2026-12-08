import { unpackPublicPagePayload } from "./public-page-payload.ts";
import type { CompOverview, OverviewFeaturesByBoard, OverviewTiersByBoard } from "../domain/comp-overview";
import type { CompTrendModel } from "../domain/comp-trends";
import type { ContentBlock, Publication, Section } from "../domain/document";
import type { Team } from "../domain/types";
import type { currentArtifactRanking } from "../server/artifact-trend";
import type { HomeFields } from "../domain/owner-content";
import type { HomepageCardCopies, PatchRecommendationBatch } from "../domain/patch-recommendations";

export type HomeGuideIndex = {
  sections: Section[];
  heroSections: Section[];
  recommendations?: PatchRecommendationBatch;
  baseRecommendations?: PatchRecommendationBatch;
  cardCopies?: HomepageCardCopies;
  ownerHome?: HomeFields;
  retainedHomeSelections?: Publication["retainedHomeSelections"];
  overview?: CompOverview;
  overviewTiers?: OverviewTiersByBoard;
  overviewFeatures?: OverviewFeaturesByBoard;
  overviewFamilies?: Partial<Record<string, Pick<CompOverview["comps"][number], "tier" | "features">>>;
  trends?: CompTrendModel;
  artifactRanking?: ReturnType<typeof currentArtifactRanking>;
};

export type HomeGuideTemplate = Record<string, { blocks: ContentBlock[]; pieces: Record<string, Team["pieces"]> }>;
type PackedSection = Omit<Section, "blocks" | "teams"> & {
  blocks: null | (ContentBlock | number)[];
  teams?: (Omit<Team, "pieces"> & { pieces: Team["pieces"] | null })[];
};
export type PackedHomeGuideIndex = Omit<HomeGuideIndex, "sections" | "heroSections"> & {
  sections: PackedSection[]; heroSections: PackedSection[];
};

export function decodeHomeGuideIndex(encoded: string, template: HomeGuideTemplate = {}): HomeGuideIndex {
  const index = unpackPublicPagePayload<PackedHomeGuideIndex>(encoded);
  function restore(section: PackedSection): Section {
    const { teams, blocks, ...details } = section;
    const base = template[section.id];
    return {
      ...details,
      blocks: blocks === null ? base.blocks : blocks.map(block =>
        typeof block === "number" ? base.blocks[block] : block),
      ...(teams && { teams: teams.map(team =>
        ({ ...team, pieces: team.pieces ?? base.pieces[team.id] })) }),
    };
  }
  return { ...index, sections: index.sections.map(restore), heroSections: index.heroSections.map(restore) };
}
