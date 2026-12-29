import type { Section } from "./document";
import type { OverviewTiersByBoard } from "./comp-overview";
import type { Item, Season, Team } from "./types";
import { guideBoardKind, guideRoster, readingNotes, sourceSummary } from "./guide-reading";
import { guideEquipmentConditions } from "./guide-equipment-conditions";
import { artifactFits, compareFits, compareUse, gearSlots, matchLoadout, partPriorities, unmetConditions, type HolderStat } from "./gear-planner";
import { sameEdition } from "./version-updates";
import { exactGuideUnits, guideSearchKey, guideWearerQuery, splitGuideConditions } from "./guide-search";
import { equipmentLabel } from "./guide-equipment";
import { makeItemSearchTerms } from "./item-search";
import { unitSearchNames } from "./unit-search.mjs";

export type PickEntry = { section: Section; teams: Team[]; data: Season };
export function pickBoards(entries: PickEntry[], season: Season, patchBuild: string) {
  const index = new Map(season.items.map(item => [item.id, item]));
  return entries.flatMap(({section, teams, data}) => {
    if (!sameEdition(data.id, season.id)) return [];
    // readingNotes resolves the original primary. Apply owner copy once, on the selected board only.
    const source = section.ownerOpening === undefined ? section : { ...section, ownerOpening: undefined };
    const original = section.primaryTeamId ?? section.team?.id ?? teams[0]?.id;
    const selected = teams.find(team => team.id === section.ownerPrimaryTeamId)?.id ?? original;
    return teams.flatMap(team => {
      const notes = readingNotes(source, team, data);
      const members = guideRoster(team, data, notes.roles);
      const slots = gearSlots(members, index);
      if (!slots.length) return [];
      const gates = guideEquipmentConditions(section, teams, data, patchBuild, team);
      const kind = guideBoardKind(section, team, teams[0]);
      const editedAction = team.ownerNotes ?? team.pilotApplied?.rhythm;
      const action = editedAction ?? section.reroll?.stages.find(entry => entry.teamId === team.id)?.notes ?? team.notes;
      // A fallback opening can itself be the old board notes. Never resurrect edited or cleared text.
      const fallback = (team.id === original ? sourceSummary(source) : undefined) ??
        (editedAction === undefined ? notes.opening : undefined);
      // applyGuideEdits also writes ownerOpening into the summary used by the former primary.
      const opening = (team.id === selected ? section.ownerOpening : undefined) ?? team.pilotApplied?.opening ??
        (section.ownerOpening !== undefined && fallback?.trim() === section.ownerOpening.trim() ? undefined : fallback);
      return [{ section, team, members, slots, gates, kind, opening, action }];
    });
  });
}

type Board = ReturnType<typeof pickBoards>[number];
function matchBoard(board: Board, owned: string[], artifact: Item | undefined, stats: HolderStat[]) {
  const {members,slots, gates} = board;
  const rules = gates?.rows.filter(r => r.item?.id === artifact?.id && r.item).map(r => ({
    kind:r.kind, unitId: r.recipient?.id ?? gates.wearer?.id, replaces:r.replaced?.id
  })) ?? [];
  const candidates = artifact ? artifactFits(members, slots, artifact.id, rules, stats) : [];
  // Keep guide-wide conditions even when the author didn't assign a holder.
  const general = rules.some(row => !row.unitId);
  if (artifact && !candidates.length && !general) return;
  const choices = (candidates.length ? candidates : [undefined]).flatMap(fit => {
    const use = matchLoadout(slots, owned, fit);
    return use ? [{fit: fit && { ...fit, swapped: use.swapped }, use}] : [];
  });
  if (!choices.length) return;
  const options = choices.flatMap(choice => choice.fit ?? []);
  const compare = (choice: typeof choices[number]) =>
    choice.fit?.source === "worn" ? 3 : choice.fit?.source === "guide" || general ? 2 : 1;
  choices.sort((a,b) => compare(b)-compare(a) || compareUse(a.use,b.use));
  const {fit,use} = choices[0];
  if (!artifact && !use.covered) return;
  const required = unmetConditions(gates?.rows ?? [], artifact?.id);
  return { ...board, fit, use, required, general, options, confidence: compare(choices[0]),
    next: !use.partial.length && (!artifact || owned.length) ? partPriorities(use.remaining)[0]?.id : undefined };
}
export type PickResult = NonNullable<ReturnType<typeof matchBoard>>;

export function suggestBoards(boards: Board[], inventory: Item[], stats: HolderStat[], focus: string, tiers: OverviewTiersByBoard, units: Season["units"]) {
  const artifact = inventory.find(i => i.category === "artifact");
  const owned = inventory.filter(i => i !== artifact).map(i=>i.id);
  if (!inventory.length) return [];
  const terms = makeItemSearchTerms(inventory, item => [item.name, equipmentLabel(item)]);
  const filters = splitGuideConditions(focus).map(term => {
    const worn = guideWearerQuery(term);
    const unitKey = guideSearchKey(worn?.unit ?? term);
    const exact = exactGuideUnits(units, unitKey).map(unit => unit.id);
    const item = worn && inventory.find(i => terms(i).some(name => guideSearchKey(name) === guideSearchKey(worn.item)));
    const includes = (text: string) => guideSearchKey(text).includes(unitKey);
    return (board: Board) => {
      if (!worn && !exact.length && (includes(board.section.title) || includes(board.team.webTitle ?? board.team.name))) return true;
      return board.members.some(({ unit, piece, role }) => {
        if (!worn) return exact.length ? exact.includes(unit.id) : unitSearchNames(unit).some(includes);
        return item && piece.items.includes(item.id) && exact.includes(unit.id)
          && (!worn.carry || role === "主C" || role === "主输出");
      });
    };
  });
  const needle = guideSearchKey(focus);
  const results: (PickResult & { inTitle: boolean })[] = [];
  for (const board of boards) {
    const inTitle = !!needle && guideSearchKey(board.section.title).includes(needle);
    if (!filters.every(matches => matches(board))) continue;
    const result = matchBoard(board, owned, artifact, stats);
    if (result) results.push({ ...result, inTitle });
  }
  results.sort((a,b) => Number(b.inTitle) - Number(a.inTitle) ||
    b.confidence - a.confidence || b.use.covered - a.use.covered ||
    a.required.length - b.required.length ||
    compareUse(a.use,b.use) ||
    (a.fit && b.fit ? compareFits(a.fit,b.fit) : 0) ||
    Number(a.kind === "过渡") - Number(b.kind === "过渡") ||
    Number(b.kind === "主阵") - Number(a.kind === "主阵") ||
    Number(tiers[a.team.id] === "trap") - Number(tiers[b.team.id] === "trap") ||
    a.team.pieces.length - b.team.pieces.length);
  const seen = new Set<string>();
  return results.filter(row => {
    if (seen.has(row.section.id)) return false;
    seen.add(row.section.id);
    return true;
  });
}
