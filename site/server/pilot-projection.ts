import type { Publication, Section } from "@/domain/document";
import type { Season, Team } from "@/domain/types";
import { sectionTeams } from "@/domain/document-flow";
import { copyKeys, isSheet, manuscript, mergeSheet, needsSample, paragraphs, type Sheet } from "@/domain/pilot-content";
import { pilot, scope, type Change } from "@/domain/position-pilot";
import { sameEdition } from "@/domain/version-updates";

// Only called for a local combined preview. The release is read once before rendering, never
// cached on the shared publication or applied to a different season or stage.
export function projectPublication(live: Publication, change: Change, season: Season): Publication {
  if (change.scope !== scope || !Number.isSafeInteger(change.version) || change.version < 1 ||
      !isSheet(change.base) || !isSheet(change.layout)) throw Error("公开变更格式不符。");
  const section = live.sections.find(s => s.id === pilot.section);
  const team = section && sectionTeams(section).find(t => t.id === pilot.team);
  if (!section || !team || !sameEdition((section.gameData ?? live.season).id,pilot.season) ||
      (team.mainStage ?? "late") !== pilot.stage) throw Error("找不到目标棋盘。");
  const catalog = { units: season.units.map(u => u.id), items: Object.fromEntries(season.items.map(i => [i.id, i.category ?? ""])) };
  const base = manuscript(section,team);
  const sheet = mergeSheet(change.base, change.layout, base, catalog);
  if (!sheet) throw Error("底稿冲突。");
  const updated = applySheet(section,team,base,sheet,season,change.version,needsSample(base,sheet,catalog));
  return { ...live, sections: live.sections.map(s => s === section ? updated : s) };
}

export function applySheet(section: Section, team: Team, base: Sheet, sheet: Sheet, data: Season, version:number, pending: boolean,
  live?:{opening?:string;stats?:string;summary?:string}): Section {
  const update = (t: Team): Team => t.id !== team.id ? t : {
    ...t, pieces: sheet.pieces, notes: sheet.notes, ownerNotes: sheet.notes, conditions: sheet.conditions,
    pilotApplied: { version, opening: base.copy.opening !== sheet.copy.opening ? sheet.copy.opening : undefined, ...live,
      rhythm: base.notes !== sheet.notes ? sheet.notes : undefined }, ...(pending && { publishedRosterChanged: true, publishedRosterNeedsReview: true }),
  };
  const texts = new Map<string,string>();
  for (const k of copyKeys) if (base.copy[k] !== sheet.copy[k]) texts.set(paragraphs[k][0], sheet.copy[k]);
  if (base.pieces.some((p,i) => p.unitId !== sheet.pieces[i].unitId || p.items.join() !== sheet.pieces[i].items.join())) {
    const prefix = "棋盘配装 · " + team.name;
    const loadout = section.blocks.find(b => b.text?.split("\n")[0] === prefix);
    if (loadout) {
    const name = (id: string) => data.units.find(u => u.id === id)!.name;
    const lines = loadout.text!.split("\n").slice(1);
    // Patch only the changed slot's line. Other lines may carry authored explanations.
    const revised = [...lines];
    sheet.pieces.forEach((p,i) => {
      const prior = base.pieces[i];
      if (p.unitId === prior.unitId && p.items.join() === prior.items.join()) return;
      const at = lines.findIndex(line => line.includes("：" + name(prior.unitId) + "。"));
      const role = lines[at]?.split("：")[0] ?? "功能装";
      const items = p.items.map(id => data.items.find(x => x.id === id)!.name);
      const line = !items.length && role === "功能装" ? "" :
        role + "：" + name(p.unitId) + "。" + (items.join("、") || "按来装分配") + "。";
      if (at < 0) revised.push(line);
      else revised[at] = line;
    });
    texts.set(loadout.id,[prefix,...revised.filter(Boolean)].join("\n"));
    }
  }
  const blocks = section.blocks.map(b => {
    const text = texts.get(b.id);
    return text ? { ...b, text, elements: [{ text_run: { content:text } }] } : b;
  });
  // The packed guide only contains the old board's subset of the season.
  const gameData = section.gameData && { ...section.gameData, units:data.units, items:data.items, traits:data.traits };
  return { ...section, gameData, blocks, team:section.team && update(section.team), teams:section.teams?.map(update) };
}
