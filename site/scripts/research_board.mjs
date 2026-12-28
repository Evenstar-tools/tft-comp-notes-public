// Keep the editor's natural breakpoints separate from statistical filters.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { traitCounts } from "../domain/team.ts";

export function boardChanges(season, pairs) {
  const byKey = new Map(season.units.flatMap(u => [[u.id,u.id],[u.name,u.id]]));
  function active(ids) {
    const pieces = ids.map(key => {
      if (!byKey.has(key)) throw new Error("换人对照含未识别棋子");
      return {unitId:byKey.get(key),items:[],stars:1};
    });
    return new Map(traitCounts(pieces, season.units, season.traits, [])
      .filter(t => t.active && !t.dynamic && t.countMode !== "stars").map(t => [t.id,t.level]));
  }
  return pairs.map(([before, after]) => {
    const a = active(before), b = active(after);
    const labels = [];
    for (const {id,name} of season.traits) {
      const from = a.get(id), to = b.get(id);
      if (from === to) continue;
      labels.push(from && to ? name+" "+from+" → "+to : to ? "开 "+to+" "+name : "关 "+from+" "+name);
    }
    return labels.join(" · ");
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {installSiteLoader} = await import("./notes/site-loader.mjs");
  installSiteLoader();
  const {season} = await import("../data/index.ts");
  process.stdout.write(JSON.stringify(boardChanges(season, JSON.parse(readFileSync(0,"utf8")))));
}
