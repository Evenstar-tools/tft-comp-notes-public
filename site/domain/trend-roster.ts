import { akaliForms, usedPopulation } from "./team.ts";

// A representative roster is an illustration of a cluster, never the filter
// for its statistics. Reject a partial mapping instead of dropping units.
export function representativeRoster(ids: unknown, carries: unknown, known: (id: string) => boolean): string[] | undefined {
  if (!Array.isArray(ids) || ids.length > 10 || !ids.every(id => typeof id === "string" && known(id)) ||
      new Set(ids).size !== ids.length || akaliForms.every(id => ids.includes(id)) ||
      !Array.isArray(carries) || !carries.length || !carries.every(id => ids.includes(id))) return;
  const level = usedPopulation(ids.map(unitId => ({ unitId })));
  if (level < 6 || level > 10) return;
  return [...new Set([...carries, ...ids])];
}
