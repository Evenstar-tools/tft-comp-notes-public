// Only these public inputs are replaced by the versioned snapshot in the portable CLI.
import { readFile } from "node:fs/promises";
import { currentGuideSeason as season } from "../scripts/export-family-catalog.mjs";
import { boardLevel, readingNotes } from "../domain/guide-reading.ts";
import { heroAugmentCategory, heroAugmentForGuide } from "../domain/hero-augments.ts";
import { isArchivedRerollBoard } from "../domain/reroll-stages.ts";
import { usedPopulation } from "../domain/team.ts";
export { season };
export { boardsForBuild } from "./catalog.mjs";
export const readData = async name => JSON.parse(await readFile(new URL("../data/"+name+".json",import.meta.url),"utf8"));
export const portable = false;

// Keep the CLI and its portable snapshot on the same published boards. No placement data here.
export function researchBoards({boards, pub, meta, rules}) {
  const sections=new Map(pub.sections.map(s=>[s.id,s]));
  const rows=[];
  for (const {id,section,build,href,title,name,sheet,team,shared} of boards.values()) {
    const s=sections.get(section);
    if (!s || build!==meta.patch.build || team.flexSlots?.length || team.guideOnly || team.publishedRosterNeedsReview ||
        isArchivedRerollBoard(s,id) || boardLevel(s,team)!==usedPopulation(sheet.pieces)) continue;
    const reading=readingNotes(s,team,season);
    const special=s.category===heroAugmentCategory || !!heroAugmentForGuide(s) ||
      [...shared,...sheet.conditions].some(x=>x.kind==="required") ||
      sheet.pieces.some(p=>p.items.some(item=>["emblem","team-size"].includes(rules.items[item])));
    const carries=special ? [] : reading.roles.filter(r=>["主C","主输出"].includes(r.label)).flatMap(r=>r.units);
    rows.push({title,name,boardId:id,href:href+"&rum_ignore=1",notes:sheet.notes,opening:reading.opening,
      carries,roster:sheet.pieces.map(p=>p.unitId).sort()});
  }
  return rows;
}
