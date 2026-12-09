import { packPublicPagePayload } from "./public-page-payload.ts";
import type { Publication, Section } from "../domain/document";
import type { HomeGuideIndex, HomeGuideTemplate, PackedHomeGuideIndex } from "../lib/home-guide-index";

// Published snapshots are replaced when the publication changes. Cache the
// public payload by snapshot object so a new publication is encoded immediately.
type HomeIndexView = "library" | "trends" | "tier-wall";
const packedIndexes = new WeakMap<Publication, Partial<Record<HomeIndexView, string>>>();

export function packedHomeGuideIndex(publication: Publication, build: () => HomeGuideIndex, template: HomeGuideTemplate, view: HomeIndexView = "library"): string {
  const indexes = packedIndexes.get(publication) ?? {};
  if (indexes[view]) return indexes[view];
  const index = build();
  function reference(section: Section): PackedHomeGuideIndex["sections"][number] {
    if (!Object.hasOwn(template, section.id)) return section;
    const base = template[section.id];
    const positions = new Map(base.blocks.map((block, i) => [block.id, i]));
    const blocks = section.blocks.map(block => {
      const i = positions.get(block.id);
      return i !== undefined && JSON.stringify(block) === JSON.stringify(base.blocks[i]) ? i : block;
    });
    return {
      ...section,
      blocks: blocks.length === base.blocks.length && blocks.every((ref, i) => ref === i) ? null : blocks,
      ...(section.reroll && JSON.stringify(section.reroll) === base.rerollJson && { reroll: null }),
      ...(section.teams && { teams: section.teams.map(team => {
        if (!Object.hasOwn(base.boards, team.id)) return team;
        const board = base.boards[team.id];
        return {
          ...team,
          pieces: JSON.stringify(team.pieces) === JSON.stringify(board.pieces) ? null : team.pieces,
          notes: team.notes === board.notes ? null : team.notes,
        };
      }) }),
    };
  }
  const packed = packPublicPagePayload({ ...index, sections: index.sections.map(reference), heroSections: index.heroSections.map(reference) });
  indexes[view] = packed;
  packedIndexes.set(publication, indexes);
  return packed;
}
