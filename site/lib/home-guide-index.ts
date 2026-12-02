import { unpackPublicPagePayload } from "./public-page-payload.ts";
import type { CompTrendModel } from "../domain/comp-trends";
import type { Publication, Section } from "../domain/document";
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
  trends?: CompTrendModel;
  artifactRanking?: ReturnType<typeof currentArtifactRanking>;
};

export function decodeHomeGuideIndex(encoded: string): HomeGuideIndex {
  return unpackPublicPagePayload<HomeGuideIndex>(encoded);
}
