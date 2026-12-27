import type { Section } from "./document";
import type { OverviewTiersByBoard } from "./comp-overview";
import type { Item, Season, Team } from "./types";
import { guideBoardKind, guideRoster, readingNotes } from "./guide-reading";
import { guideEquipmentConditions } from "./guide-equipment-conditions";
import { artifactFits, compareFits, compareUse, gearSlots, matchLoadout, partPriorities, unmetConditions, type HolderStat } from "./gear-planner";
import { sameEdition } from "./version-updates";
import { guideSearchKey } from "./guide-search";

export type PickEntry = { section: Section; teams: Team[]; data: Season };
export function pickBoards(entries: PickEntry[], season: Season, patchBuild: string) {
  const index = new Map(season.items.map(item => [item.id, item]));
  return entries.flatMap(({section, teams, data}) => {
    if (!sameEdition(data.id, season.id)) return [];
    return teams.flatMap(team => {
      const notes = readingNotes(section, team, data);
      const members = guideRoster(team, data, notes.roles);
      const slots = gearSlots(members, index);
      if (!slots.length) return [];
      const gates = guideEquipmentConditions(section, teams, data, patchBuild, team);
      const kind = guideBoardKind(section, team, teams[0]);
      return [{ section, team, members, slots, gates, kind, opening: notes.opening }];
    });
  });
}

type Board = ReturnType<typeof pickBoards>[number];
function matchBoard(board: Board, owned: string[], artifact: Item | undefined, stats: HolderStat[]) {
  const {members,slots, gates} = board;
  const rules = gates?.rows.filter(r => r.item?.id === artifact?.id && r.item).map(r => ({
    kind:r.kind, unitId: r.recipient?.id ?? gates.wearer?.id, replaces:r.replaced?.id
  })) ?? [];
  const options = artifact ? artifactFits(members, slots, artifact.id, rules, stats) : [];
  // Keep guide-wide conditions even when the author didn't assign a holder.
  const general = rules.some(row => !row.unitId);
  if (artifact && !options.length && !general) return;
  const choices = (options.length ? options : [undefined]).flatMap(fit => {
    const use = matchLoadout(slots, owned, fit);
    return use ? [{fit,use}] : [];
  });
  if (!choices.length) return;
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

export function suggestBoards(boards: Board[], inventory: Item[], stats: HolderStat[], focus: string, tiers: OverviewTiersByBoard) {
  const artifact = inventory.find(i => i.category === "artifact");
  const owned = inventory.filter(i => i !== artifact).map(i=>i.id);
  if (!inventory.length) return [];
  const needle = guideSearchKey(focus);
  const matches = (text: string) => guideSearchKey(text).includes(needle);
  const results: (PickResult & { inTitle: boolean })[] = [];
  for (const board of boards) {
    const inTitle = !!needle && matches(board.section.title);
    if (needle && !inTitle && !matches(board.team.webTitle ?? board.team.name) &&
      !board.members.some(({ unit }) => [unit.name, ...(unit.aliases ?? [])].some(matches))) continue;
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
