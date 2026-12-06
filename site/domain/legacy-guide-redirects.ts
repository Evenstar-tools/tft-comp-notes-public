import type { Section } from "./document";
import { sectionTeams } from "./document-flow.ts";
import { AD_GRAVES_BOARD_IDS, DRAVEN_VIEGO_BOARD_ID, GUIDE_SECTION_IDS, guideBoardMoves, PYKE_GRAVES_BOARD_ID } from "./guide-identities.ts";
import { boardPublicSlugFor, canonicalGuidePath, guidePublicSlug, resolveBoardTeamId, resolveBoardTeamIdFor, resolveGuideSectionId } from "./guide-slugs.ts";

const [adGraves, adGravesTwistedFate] = AD_GRAVES_BOARD_IDS;

const legacyGuideRedirects: Record<string, { sectionId: string; teamId: string; teams?: Record<string, string> }> = {
  "sample-block-1055": {
    sectionId: GUIDE_SECTION_IDS.classicalJhin,
    teamId: "00000000-0000-4000-8000-000000001138",
    teams: { "00000000-0000-4000-8000-000000001091": "00000000-0000-4000-8000-000000000059" },
  },
  "sample-block-0394": {
    sectionId: GUIDE_SECTION_IDS.classicalJhin,
    teamId: "00000000-0000-4000-8000-000000000083",
  },
  "sample-block-0173": {
    sectionId: GUIDE_SECTION_IDS.classicalJhin,
    teamId: "00000000-0000-4000-8000-000000000006",
  },
  "sample-block-0468": {
    sectionId: GUIDE_SECTION_IDS.pentakillKayle,
    teamId: "00000000-0000-4000-8000-000000000106",
    teams: { "00000000-0000-4000-8000-000000000120": "00000000-0000-4000-8000-000000000120" },
  },
  "sample-block-1120": {
    sectionId: GUIDE_SECTION_IDS.oceanGraves,
    teamId: adGraves,
    teams: { [adGravesTwistedFate]: adGravesTwistedFate },
  },
  "sample-block-0452": {
    sectionId: GUIDE_SECTION_IDS.oceanGraves,
    teamId: adGraves,
    teams: { [PYKE_GRAVES_BOARD_ID]: PYKE_GRAVES_BOARD_ID, [adGraves]: adGraves, [adGravesTwistedFate]: adGravesTwistedFate },
  },
  "swiftstriker-locke": {
    sectionId: GUIDE_SECTION_IDS.pentakillKayle,
    teamId: "19b143ef-e315-4b8e-8081-31e13a6ec3f0",
    teams: {
      "lv8": "19b143ef-e315-4b8e-8081-31e13a6ec3f0",
      "lv9": "7f18bb65-1662-403f-b1e2-fff9634c755f",
      "19b143ef-e315-4b8e-8081-31e13a6ec3f0": "19b143ef-e315-4b8e-8081-31e13a6ec3f0",
      "7f18bb65-1662-403f-b1e2-fff9634c755f": "7f18bb65-1662-403f-b1e2-fff9634c755f",
    },
  },
};

export const mergedGuideIds = Object.keys(legacyGuideRedirects);

function movedBoardDestination(sectionId: string, teamId: string | undefined, sections: Section[]) {
  const move = guideBoardMoves.find(move => move.from === sectionId && move.teamIds.some(id => id === teamId));
  if (move && teamId && sections.some(section => section.id === move.to && sectionTeams(section).some(team => team.id === teamId))) {
    return { sectionId: move.to, teamId };
  }
}

export function legacyGuideDestination(id: string, teamId: string | undefined, sections: Section[]) {
  const key = /^\d{4}$/.test(id) ? "sample-block-" + id : id;
  if (!Object.hasOwn(legacyGuideRedirects, key)) return;
  const legacy = legacyGuideRedirects[key];
  const board = (teamId && legacy.teams?.[teamId]) || legacy.teamId;
  const requested = (teamId && legacy.teams?.[teamId]) || resolveBoardTeamId(legacy.sectionId, teamId);
  const moved = movedBoardDestination(legacy.sectionId, requested, sections) ?? movedBoardDestination(legacy.sectionId, board, sections);
  if (moved) return moved;
  const target = sections.find(section => section.id === legacy.sectionId);
  if (target && sectionTeams(target).some(team => team.id === board)) {
    return { sectionId: legacy.sectionId, teamId: board };
  }
}

export function resolveGuideRequest(id: string, rawTeam: string | undefined, sections: Section[], params?: Record<string, string | undefined>) {
  const legacy = legacyGuideDestination(id, rawTeam, sections);
  if (legacy) return { redirectTo: canonicalGuidePath(legacy.sectionId, legacy.teamId, params) };

  const sectionId = resolveGuideSectionId(id);
  const moved = movedBoardDestination(sectionId, resolveBoardTeamId(sectionId, rawTeam), sections);
  if (moved) return { redirectTo: canonicalGuidePath(moved.sectionId, moved.teamId, params) };
  if (sectionId === GUIDE_SECTION_IDS.showoffDraven && (rawTeam === "lv7-viego" || rawTeam === DRAVEN_VIEGO_BOARD_ID)) {
    const target = sections.find(entry => entry.id === GUIDE_SECTION_IDS.choreographerDravenViego);
    if (target && sectionTeams(target).some(board => board.id === DRAVEN_VIEGO_BOARD_ID)) {
      return { redirectTo: canonicalGuidePath(target.id, DRAVEN_VIEGO_BOARD_ID, params) };
    }
  }
  const section = sections.find(entry => entry.id === sectionId);
  if (!section) return;
  const retiredMedleyStage = sectionId === "medley-sona" &&
    (rawTeam === "lv8" || rawTeam === "384e0481-971e-4c90-a71c-7dd2781df2b2");
  const teamId = resolveBoardTeamIdFor(section, retiredMedleyStage ? "lv9" : rawTeam);
  // Keep stable UUID links usable if an edited web board later gets a different level slug.
  const stableBoardLink = rawTeam !== undefined && section.boardSlugs && Object.hasOwn(section.boardSlugs, rawTeam);
  if (id !== guidePublicSlug(sectionId) || (!stableBoardLink && teamId !== undefined && rawTeam !== boardPublicSlugFor(section, teamId))) {
    return { redirectTo: canonicalGuidePath(section, teamId, params) };
  }
  return { section, teamId };
}
