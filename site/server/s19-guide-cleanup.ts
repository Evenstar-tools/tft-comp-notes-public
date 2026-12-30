import preview from "../data/public-preview.json" with { type: "json" };
import type { Publication, Section } from "../domain/document";
import { sectionTeams } from "../domain/document-flow.ts";
import { GUIDE_SECTION_IDS, guideBoardMoves, PYKE_GRAVES_BOARD_ID, ZERI_JAZZ_BOARD_ID } from "../domain/guide-identities.ts";
import { guideBody, isBoardLoadout } from "../domain/guide-reading.ts";
import { mergedGuideIds } from "../domain/legacy-guide-redirects.ts";
import { sameEdition } from "../domain/version-updates.ts";
import { rekeyMovedBoardEdits } from "../domain/published-board-layout.ts";

const retiredGuides = new Set([...mergedGuideIds, "sample-block-0154", "sample-block-0290", "sample-block-0368"]);
const obsoleteCategory = "史密奇阵容";
const previewSections = preview.sections as Section[];
const mergedVariants = new Map<string, readonly string[]>([
  [GUIDE_SECTION_IDS.classicalJhin, ["00000000-0000-4000-8000-000000000006"]],
  [GUIDE_SECTION_IDS.pentakillKayle, ["00000000-0000-4000-8000-000000000106"]],
  [GUIDE_SECTION_IDS.oceanGraves, [PYKE_GRAVES_BOARD_ID]],
  [GUIDE_SECTION_IDS.edmZeri, [ZERI_JAZZ_BOARD_ID]],
]);
const replacements = new Map(previewSections.filter(({ id }) => [
  GUIDE_SECTION_IDS.classicalJhin,
  GUIDE_SECTION_IDS.threeJazzSmeech, GUIDE_SECTION_IDS.jazzPykeAurora, GUIDE_SECTION_IDS.edmZeri,
].some(guideId => guideId === id)).map(section => [section.id, section]));

function hasLegacyBoards(section: Section, current: Section) {
  const oldTeams = sectionTeams(section);
  const currentTeams = sectionTeams(current);
  return currentTeams.some(board => !mergedVariants.get(section.id)?.includes(board.id) && !oldTeams.some(old => old.id === board.id)) ||
    (section.id === GUIDE_SECTION_IDS.classicalJhin && oldTeams.some(board =>
      board.name === "8级 · 梅尔盖伦" || board.name === "9级 · 赛娜开锁准备" ||
      (board.name === "九级四古典 · 女枪" && board.pieces.some(piece => piece.unitId === "nunu-willump")))) ||
    (section.id === GUIDE_SECTION_IDS.threeJazzSmeech && section.title !== current.title) ||
    (section.id === GUIDE_SECTION_IDS.jazzPykeAurora &&
      oldTeams.some(board => board.id === "00000000-0000-4000-8000-000000001243")) ||
    (section.id === GUIDE_SECTION_IDS.edmZeri &&
      oldTeams.some(board => board.id !== ZERI_JAZZ_BOARD_ID && board.pieces.some(piece => piece.unitId === "smeech")));
}

function includeMergedVariants(section: Section): Section {
  const ids = mergedVariants.get(section.id);
  if (!ids) return section;
  const teams = sectionTeams(section);
  const source = previewSections.find(guide => guide.id === section.id);
  if (!source) return section;
  const variants = sectionTeams(source).filter(board => ids.includes(board.id) && !teams.some(team => team.id === board.id));
  if (!variants.length) return section;
  const seen = new Set(section.blocks.map(block => block.id));
  const additions = [];
  for (const board of variants) {
    const loadout = source.blocks.find(block => isBoardLoadout(block) && block.text?.split("\n", 1)[0] === "棋盘配装 · " + board.name);
    for (const block of [...guideBody(source, board).current, ...(loadout ? [loadout] : [])]) {
      if (seen.has(block.id)) continue;
      seen.add(block.id);
      additions.push(structuredClone(block));
    }
  }
  return { ...section, teams: [...teams, ...structuredClone(variants)], blocks: [...section.blocks, ...additions] };
}

function boardBlockIds(section: Section, board: NonNullable<Section["team"]>) {
  const { current, shared } = guideBody(section, board);
  const blocks = current.filter(block => !shared.has(block.id));
  const loadout = section.blocks.find(block => isBoardLoadout(block) &&
    block.text?.split("\n", 1)[0] === "棋盘配装 · " + board.name);
  return [...blocks, ...(loadout ? [loadout] : [])].map(block => block.id);
}

/** Join an old, still separate guide without replacing published boards or editing the target's default. */
function joinRetiredGuide(source: Section, target: Section, template: Section, ids: Set<string>): Section {
  const teams = sectionTeams(target);
  const saved = new Map(sectionTeams(source).map(board => [board.id, board]));
  const moved = sectionTeams(template).filter(board => ids.has(board.id));
  const missing = moved.filter(board => !teams.some(team => team.id === board.id));
  const added = missing.map(board => ({
    ...board, ...saved.get(board.id), sectionId: target.id, boardRole: board.boardRole,
  }));
  const passages = new Set(moved.flatMap(board => boardBlockIds(template, board)));
  const blocks = [...target.blocks];
  // Keep original paragraph order and apply the new route boundaries even to hand-edited copy.
  let cursor = 0;
  for (const block of template.blocks) {
    const index = blocks.findIndex(entry => entry.id === block.id);
    if (index >= 0) {
      if (block.boardIds && !blocks[index].boardIds) blocks[index] = { ...blocks[index], boardIds: block.boardIds };
      cursor = index + 1;
    } else if (passages.has(block.id) || block.boardIds?.some(id => ids.has(id))) {
      const original = source.blocks.find(entry => entry.id === block.id);
      blocks.splice(cursor++, 0, { ...block, ...original, ...(block.boardIds && { boardIds: block.boardIds }) });
    }
  }
  return {
    ...target, teams: [...teams, ...added], blocks,
    stageTeamIds: [...new Set([...(target.stageTeamIds ?? []), ...(template.stageTeamIds ?? []).filter(id => ids.has(id))])],
  };
}

function movePublishedGuideBoards(snapshot: Publication): Publication {
  let sections = snapshot.sections;
  for (const move of guideBoardMoves) {
    const ids = new Set<string>(move.teamIds);
    const source = sections.find(section => section.id === move.from);
    const template = previewSections.find(section => section.id === move.to);
    if (!template) continue;
    const sourceTeams = source ? sectionTeams(source) : [];
    const extra = sections.filter(section => retiredGuides.has(section.id)).flatMap(sectionTeams);
    const previous = [...extra, ...sourceTeams].filter(board => ids.has(board.id));
    const target = sections.find(section => section.id === move.to);
    if (!previous.length && (target || !source)) continue;

    if (source && target && retiredGuides.has(source.id)) {
      const joined = joinRetiredGuide(source, target, template, ids);
      sections = sections.filter(section => section !== source).map(section => section === target ? joined : section);
      continue;
    }

    if (source && sourceTeams.some(board => ids.has(board.id))) {
      const retained = sourceTeams.filter(board => !ids.has(board.id));
      const stillUsed = new Set(retained.flatMap(board => boardBlockIds(source, board)));
      const movedBlocks = new Set(sourceTeams.filter(board => ids.has(board.id)).flatMap(board => boardBlockIds(source, board)));
      const keptBlocks = source.blocks.filter(block => !movedBlocks.has(block.id) || stillUsed.has(block.id));
      const sourceTemplate = ids.has(source.primaryTeamId ?? "")
        ? previewSections.find(section => section.id === source.id) : undefined;
      const primary = retained.find(board => board.id === (sourceTemplate ?? source).primaryTeamId) ?? retained[0];
      const savedBlocks = new Map(keptBlocks.map(block => [block.id, block]));
      sections = sections.map(section => section !== source ? section : {
        ...source,
        ...(sourceTemplate && { title: sourceTemplate.title, summaryBlockId: sourceTemplate.summaryBlockId }),
        teams: retained,
        team: source.team && ids.has(source.team.id) ? primary : source.team,
        primaryTeamId: primary?.id,
        stageTeamIds: source.stageTeamIds?.filter(id => !ids.has(id)),
        blocks: sourceTemplate?.blocks.map(block => savedBlocks.get(block.id) ?? block) ?? keptBlocks,
      });
    }

    if (!target) {
      const byId = new Map(previous.map(board => [board.id, board]));
      const teams = sectionTeams(template).map(board => {
        const saved = byId.get(board.id);
        return saved ? { ...board, ...saved, sectionId: move.to, boardRole: board.boardRole } : board;
      });
      const section = { ...template, teams, team: teams.find(board => board.id === template.team?.id) };
      const position = sections.findIndex(entry => entry.id === move.from) + 1 || sections.length;
      sections = [...sections.slice(0, position), section, ...sections.slice(position)];
    }
  }
  if (sections === snapshot.sections) return snapshot;
  return {
    ...snapshot, sections,
    ...(snapshot.boardEdits && { boardEdits: rekeyMovedBoardEdits(sections, snapshot.boardEdits) }),
    ...(snapshot.boardLayouts && { boardLayouts: rekeyMovedBoardEdits(sections, snapshot.boardLayouts) }),
    ...(snapshot.boardOverrides && { boardOverrides: rekeyMovedBoardEdits(sections, snapshot.boardOverrides) }),
  };
}

/** Clean up public reads of older snapshots that still contain the affected S19 guides. */
export function migrateS19GuideSnapshot(snapshot: Publication): Publication {
  if (!sameEdition(snapshot.season.id, preview.season.id)) return snapshot;
  const moved = movePublishedGuideBoards(snapshot);
  return {
    ...moved,
    sections: moved.sections.flatMap(section => {
      if (retiredGuides.has(section.id) || section.title === obsoleteCategory) return [];
      const current = replacements.get(section.id);
      if (current && hasLegacyBoards(section, current)) return [structuredClone(current)];
      if (section.id === GUIDE_SECTION_IDS.edmZeri) {
        const edited = previewSections.find(guide => guide.id === section.id)?.blocks.find(block => block.id === "sample-block-0264");
        if (edited && section.blocks.some(block => block.id === edited.id && block.text?.includes("史密奇"))) {
          return [{ ...section, blocks: section.blocks.map(block => block.id === edited.id ? structuredClone(edited) : block) }];
        }
      }
      return [includeMergedVariants(section.category === obsoleteCategory ? { ...section, category: "高费阵容" } : section)];
    }),
  };
}
