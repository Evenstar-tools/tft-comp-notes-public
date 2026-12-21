import { boardLayout, sameBoardLayout, type BoardLayout } from "./published-board-layout.ts";
import { isSheet, mergeSheet, sameSheet, type Sheet } from "./pilot-content.ts";
import type { Team } from "./types";

export const pilot = {
  season: "s19-live", section: "sample-block-1110", team: "00000000-0000-4000-8000-000000001252",
  stage: "late", path: "/guides/jazz-jinx", href: "/guides/jazz-jinx?team=lv8",
} as const;
export const scope = [pilot.season, pilot.section, pilot.team, pilot.stage].join("/");
export const changesPath = "/api/public/changes?board=" + encodeURIComponent(scope);
export type Change = { scope: string; version: number; base: BoardLayout; layout: BoardLayout };

function exact(value: unknown, keys: string[]) {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

// Accept a layout only. Stars, gear, notes and identity always come from the deployed board.
export function checkedLayout(value: unknown, base: BoardLayout): BoardLayout {
  const v = value as BoardLayout;
  const instruments = Object.keys(base.instrumentPositions ?? {}).sort();
  const reject = (): never => { throw new Error("站位与底稿不符，检查棋子、乐器和占位。"); };
  if (!exact(v, instruments.length ? ["pieces", "instrumentPositions"] : ["pieces"]) ||
      !Array.isArray(v.pieces) || v.pieces.length !== base.pieces.length ||
      (instruments.length && !exact(v.instrumentPositions, instruments))) reject();
  const taken = new Set<number>();
  function occupy(n: number) {
    if (!Number.isInteger(n) || n < 0 || n >= 28 || taken.has(n)) reject();
    taken.add(n);
    return n;
  }
  const pieces = base.pieces.map(({ instanceId, unitId }) => {
    const p = v.pieces.find(x => x?.instanceId === instanceId);
    if (!p || !exact(p, ["instanceId", "unitId", "position"]) || p.unitId !== unitId) return reject();
    return { instanceId, unitId, position: occupy(p.position) };
  });
  const slots = v.instrumentPositions as Record<string, number>;
  return { pieces, ...(instruments.length && {
    instrumentPositions: Object.fromEntries(instruments.map(k => [k, occupy(slots[k])])),
  }) };
}

// Three-way merge of positions only. Refuse replacements even if the old cell is still free.
export function reconcile(base: BoardLayout, edited: BoardLayout, deployed: BoardLayout): BoardLayout | null {
  try {
    const old = checkedLayout(base, deployed), change = checkedLayout(edited, deployed);
    function pick(before: number, mine: number, next: number) {
      if (before === mine) return next;
      if (before !== next && mine !== next) throw new Error("同一棋格有两处修改");
      return mine;
    }
    const merged = structuredClone(deployed);
    merged.pieces.forEach((p, i) => { p.position = pick(old.pieces[i].position, change.pieces[i].position, p.position); });
    for (const key of Object.keys(merged.instrumentPositions ?? {}) as (keyof NonNullable<BoardLayout["instrumentPositions"]>)[]) {
      merged.instrumentPositions![key] = pick(old.instrumentPositions![key]!, change.instrumentPositions![key]!, merged.instrumentPositions![key]!);
    }
    return checkedLayout(merged, deployed);
  } catch { return null; }
}

export function projectChange(value: Change, team: Team) {
  if (value.scope !== scope || team.id !== pilot.team || !Number.isSafeInteger(value.version) || value.version < 1) return null;
  return reconcile(value.base, value.layout, boardLayout(team));
}

export function preflight(team: Team, change: Change | null, sheet?: Sheet) {
  if (!change) return "base";
  if (isSheet(change.base)) {
    if (!sheet || !isSheet(change.layout) || change.scope !== scope || team.id !== pilot.team) return "conflict";
    const merged = mergeSheet(change.base, change.layout, sheet);
    return !merged ? "conflict" : sameSheet(merged, sheet) ? "included" : "overlay";
  }
  const layout = projectChange(change, team);
  return !layout ? "conflict" : sameBoardLayout(layout, boardLayout(team)) ? "included" : "overlay";
}

export function pilotLink(input: string) {
  const origin = "https://tftnotes.com";
  if (input.length > 1600 || /[\x00-\x20\\]/.test(input) || !input.startsWith("/") && !input.startsWith(origin + "/")) return;
  if (input.startsWith("//")) return;
  const url = new URL(input, origin);
  const p = url.searchParams;
  if (url.origin !== origin || url.pathname !== pilot.path || url.username || url.password ||
      p.get("team") !== "lv8" || p.has("stage") && p.get("stage") !== pilot.stage ||
      [...p.keys()].some(k => !["team", "stage", "from", "rum_ignore"].includes(k) || p.getAll(k).length !== 1)) return;
  const from = p.get("from");
  if (from && (!/^\/(?:[?#]|$)/.test(from) || /[\x00-\x1f\\]/.test(from))) return;
  return url.pathname + url.search + url.hash;
}
