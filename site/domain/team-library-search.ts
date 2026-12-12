import { usedPopulation } from "./team.ts";
import { boardStages, readTeamStage, stageLabels } from "./team-stages.ts";
import { unitSearchNames } from "./unit-search.mjs";
import type { BoardStage, Team, Unit } from "./types";

export function matchesLibraryText(query: string, fields: string[]) {
  const text = fields.join(" ").normalize("NFKC").toLowerCase();
  return query.normalize("NFKC").toLowerCase().trim().split(/[\s,，、]+/).every(word => text.includes(word));
}

// All terms must occur on the same stage. A carry from an early board and
// a tank from a later board must not be presented as a playable pairing.
export function findLibraryStage(
  team: Team, query: string, units: ReadonlyMap<string, Unit>, mainOnly = false,
): BoardStage | undefined {
  const main = team.mainStage ?? "late";
  if (!query.trim()) return main;
  const order = mainOnly ? [main] : [main, ...boardStages.filter(stage => stage !== main)];
  return order.find(stage => {
    const { pieces } = readTeamStage(team, stage);
    if (!pieces.length && stage !== main) return false;
    const count = usedPopulation(pieces);
    return matchesLibraryText(query, [team.name, team.category, stageLabels[stage], count + "人口", count + "级",
      ...pieces.flatMap(piece => {
        const unit = units.get(piece.unitId);
        return unit ? unitSearchNames(unit) : [];
      })]);
  });
}
