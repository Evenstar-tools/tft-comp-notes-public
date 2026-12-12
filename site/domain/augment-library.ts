import type { Item, Unit } from "./types";
import type { HeroAugment } from "./hero-augments";
import { itemAliases } from "./roster-import.ts";
import { unitSearchNames } from "./unit-search.mjs";
import { isLiveLaunchTransition, isOfficialEdition, sameEdition, type ActivePatchVersion } from "./version-updates.ts";
import { normalizeRank } from "./rank-scope.mjs";

export interface AugmentEntry {
  id: string;
  apiName: string;
  name: string;
  english: string;
  rarity: string;
  rounds: string[];
  effect: string;
  kind: string;
  icon: string;
}
export interface SelectionRow {
  id?: string;
  apiName: string;
  name: string;
  english?: string;
  rarity: string;
  grade?: string;
  effect?: string;
  round?: string;
  games?: number;
  mean?: number;
  top4?: number;
  win?: number;
}
export interface SelectionSnapshot {
  rank?: string;
  windowDays?: number;
  roundBasis?: "stage" | "pick-order";
  season: number;
  realm: string;
  patch?: string;
  date: string;
  source: string;
  sourceName?: string;
  scope?: string;
  rows: SelectionRow[];
}

// Older snapshots use the season as their storage key. Identity belongs to
// the source metadata so a live season and its PBE can both be kept.
export function selectionSnapshots(history: Record<string, SelectionSnapshot>): SelectionSnapshot[] {
  return Object.values(history).sort((a, b) => b.date.localeCompare(a.date));
}

export function hasSelectionResult(row: SelectionRow) {
  return row.games !== 0 && [row.mean, row.top4, row.win].some(Number.isFinite);
}

export function currentSelectionSnapshot(snapshots: SelectionSnapshot[], season: number, realm: string, patch: string, minGames = 0) {
  return snapshots.find(snapshot => snapshot.season === season && snapshot.realm === realm && snapshot.patch === patch &&
    snapshot.rows.some(row => (row.games ?? 0) >= minGames && hasSelectionResult(row)));
}

export interface CurrentAugmentEdition {
  rankedScope?: { rank: string; windowDays: number };
  season: number;
  realm: "live" | "pbe";
  patch: string;
  launchTransition: boolean;
}

export function currentAugmentEdition(current: Pick<ActivePatchVersion, "seasonId" | "metaTftPatch"> &
  { launchTransition?: boolean; tierFilter?: string | string[]; patchWindowDays?: number }): CurrentAugmentEdition {
  return {
    season: Number(/^s(\d+)-/.exec(current.seasonId)?.[1] ?? 19),
    realm: isOfficialEdition(current.seasonId) ? "live" : "pbe",
    patch: current.metaTftPatch.patch + (current.metaTftPatch.bPatch ?? ""),
    launchTransition: isLiveLaunchTransition(current),
    ...(current.patchWindowDays !== undefined && { rankedScope: {
      rank: normalizeRank(current.tierFilter), windowDays: current.patchWindowDays,
    } }),
  };
}

export function rankedAugmentBatchMatches(batch: { edition?: string; patch: string; build?: string; queue?: string },
  current: { seasonId: string; label: string; build: string }) {
  return sameEdition(batch.edition ?? "", current.seasonId) && batch.build === current.build &&
    batch.queue?.toUpperCase() === "RANKED" && batch.patch === "Ranked " + current.label;
}

type AugmentStatsQuery = { view?: string; season?: string; realm?: string; patch?: string; id?: string };

export function isAugmentStatsView(query: AugmentStatsQuery, season: number) {
  return query.view === "stats" || query.view === "full" ||
    (!query.id && Boolean(query.realm || query.season && query.season !== String(season)));
}

export const unreportedAugmentPatch = "unreported";

export function augmentStatsContext(snapshots: SelectionSnapshot[], edition: CurrentAugmentEdition, query: AugmentStatsQuery) {
  const scopeKey = (season: number | string, realm: string) => `${season}-${realm}`;
  const defaultScope = scopeKey(edition.season, edition.realm);
  const requestedSeason = query.season || String(edition.season);
  const requestedRealm = query.realm || (requestedSeason === String(edition.season) ? edition.realm : "live");
  const requestedScope = scopeKey(requestedSeason, requestedRealm);
  const scopes = new Set([defaultScope, ...snapshots.map(snapshot => scopeKey(snapshot.season, snapshot.realm))]);
  // An explicit current-season realm must not silently open a different realm when its archive is empty.
  if (requestedSeason === String(edition.season) && (requestedRealm === "pbe" || requestedRealm === "live")) {
    scopes.add(requestedScope);
  }
  const scope = scopes.has(requestedScope) ? requestedScope : defaultScope;
  const [season, realm] = scope.split("-");
  const versions = snapshots.filter(snapshot => snapshot.season === Number(season) && snapshot.realm === realm);
  const active = scope === defaultScope;
  const patches = new Set([...(active ? [edition.patch] : []), ...versions.map(snapshot => snapshot.patch || unreportedAugmentPatch)]);
  const preferred = active ? edition.patch : versions[0]?.patch || unreportedAugmentPatch;
  const patch = scope === requestedScope && query.patch && patches.has(query.patch) ? query.patch : preferred;
  const current = active && patch === edition.patch;
  const aligned = edition.rankedScope ? versions.filter(entry =>
    normalizeRank(entry.rank) === edition.rankedScope?.rank && entry.windowDays === edition.rankedScope.windowDays) : versions;
  const snapshot = current
    ? currentSelectionSnapshot(aligned, Number(season), realm, patch, edition.launchTransition ? 100 : 0)
    : versions.find(entry => (entry.patch || unreportedAugmentPatch) === patch && entry.rows.some(hasSelectionResult));
  return { scopes, scope, season, realm, patches, patch, current, snapshot };
}

export type AugmentStatsContext = ReturnType<typeof augmentStatsContext>;

export interface AugmentGuide {
  title: string;
  sectionId: string;
  primaryTeamId?: string;
  boardNames: Record<string, string>;
}

const keywords: Record<string, string> = {
  DA_Elise19_HeroAugment: "蜘蛛 咬痕 伊莉丝",
  DA_Annie19_HeroAugment: "骑熊安妮 安娜",
  DA_Renekton19_HeroAugment: "救生员 鳄鱼 雷克顿 芬妮",
  DA_Lillia19_HeroAugment: "毒舞 莉莉娅 莉莉亚",
  DA_Olaf19_HeroAugment: "远程奥拉夫 狂战士",
  DA_Sett19_HeroAugment: "飞拳瑟提 腕豪",
  DA_Kennen19_HeroAugment: "电能凯南 电耗子",
  DA_BronzeForLifeI: "终生黄铜 终身黄铜 凑羁绊",
  DA_BronzeForLifeII: "终生黄铜2 终身黄铜2 终生黄铜二 终身黄铜二 凑羁绊",
};
export const tierOrder = ["银色", "金色", "棱彩"];
export const rarityClass = (rarity: string) => ["silver", "gold", "prismatic"][tierOrder.indexOf(rarity)] || "";
export const gradeOrder = ["S", "A", "B", "C", "D"];
export const normalizeAugmentQuery = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s·/]/g, "");
export function matchSelectionEntry(row: SelectionRow, entries: readonly AugmentEntry[]): AugmentEntry | undefined {
  if (row.id) return entries.find(entry =>
    entry.id === row.id && entry.apiName === row.apiName && entry.rarity === row.rarity
  );
  const name = normalizeAugmentQuery(row.name);
  const matches = entries.filter(entry => entry.apiName === row.apiName && entry.rarity === row.rarity &&
    [entry.name, entry.english].some(label => normalizeAugmentQuery(label) === name));
  return matches.length === 1 ? matches[0] : undefined;
}

export interface AugmentTableRow {
  id: string;
  name: string;
  english?: string;
  rarity: string;
  effect?: string;
  grade?: string;
  variantLabel?: string;
  mean?: number;
  games?: number;
  top4?: number;
  win?: number;
  "2-1"?: number;
  "3-2"?: number;
  "4-2"?: number;
}
export type AugmentTableColumn = Exclude<keyof AugmentTableRow, "id" | "rarity" | "effect" | "variantLabel">;

/** Only supply a catalog that belongs to the selected edition. Historical rows stand on their own. */
export function augmentTableRows(entries: readonly AugmentEntry[] | undefined, snapshot?: SelectionSnapshot, selectedRound = "all"): AugmentTableRow[] {
  const grouped = new Map<string, AugmentTableRow>();
  const names = new Map<string, AugmentEntry[]>();
  for (const entry of selectedRound === "all" ? entries ?? [] : []) {
    grouped.set(entry.id, { id: entry.id, name: entry.name, english: entry.english, rarity: entry.rarity, effect: entry.effect });
    const name = JSON.stringify([entry.name, entry.english]);
    const siblings = names.get(name);
    if (siblings) siblings.push(entry);
    else names.set(name, [entry]);
  }
  for (const siblings of names.values()) {
    if (siblings.length < 2) continue;
    const mixedTier = new Set(siblings.map(entry => entry.rarity)).size > 1;
    for (const entry of siblings) {
      const needsRound = siblings.some(other => other !== entry && other.rarity === entry.rarity);
      const round = needsRound && entry.rounds.length ? entry.rounds.join(" / ") + " 可选" : "";
      grouped.get(entry.id)!.variantLabel = [mixedTier && entry.rarity, round].filter(Boolean).join(" · ");
    }
  }
  for (const record of snapshot?.rows ?? []) {
    const round = record.round || "all";
    if (selectedRound !== "all" && round !== selectedRound) continue;
    const entry = entries && matchSelectionEntry(record, entries);
    if (entries && !entry) continue;
    const id = entry?.id ?? record.id ?? JSON.stringify([record.apiName, record.name, record.rarity]);
    let row = grouped.get(id);
    if (!row) {
      row = { id, name: entry?.name ?? record.name, english: entry?.english ?? record.english, rarity: record.rarity, effect: entry?.effect ?? record.effect };
      grouped.set(id, row);
    }
    if (round === selectedRound) {
      Object.assign(row, { mean: record.mean, games: record.games, top4: record.top4, win: record.win, grade: record.grade });
    } else if (round === "2-1" || round === "3-2" || round === "4-2") {
      row[round] = record.mean;
    }
  }
  return Array.from(grouped.values());
}

const tableCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
function gradeRank(value: string) {
  const index = gradeOrder.indexOf(value);
  return index < 0 ? gradeOrder.length : index;
}
export function compareAugmentRows(left: AugmentTableRow, right: AugmentTableRow, key: AugmentTableColumn, descending: boolean) {
  const a = left[key], b = right[key];
  if (a == null || a === "") return b == null || b === "" ? 0 : 1;
  if (b == null || b === "") return -1;
  const comparison = key === "grade" ? gradeRank(String(a)) - gradeRank(String(b))
    : typeof a === "number" && typeof b === "number" ? a - b : tableCollator.compare(String(a), String(b));
  return descending ? -comparison : comparison;
}
export const augmentHref = (id: string) => "/augments?id=" + encodeURIComponent(id);
export const augmentCardId = (id: string) => "augment-card-" + id;

export function validAugmentReturn(value: unknown) {
  if (typeof value !== "string" || value.length > 1024 || !/^\/augments(?:[?#]|$)/.test(value) || /[\r\n\t\\]/.test(value)) return;
  const url = new URL(value, "https://tft.local");
  if (url.pathname === "/augments" && (!url.hash || /^#augment-card-[\w-]+$/.test(url.hash))) return value;
}
export const isBronzeAugment = (id: string) => id === "DA_BronzeForLifeI" || id === "DA_BronzeForLifeII";
export const maxComparedAugments = 3;

export function comparedAugments(ids: string | undefined, entries: readonly AugmentEntry[]) {
  const selected: AugmentEntry[] = [];
  for (const id of new Set(ids?.split(","))) {
    const entry = entries.find(candidate => candidate.id === id);
    if (entry) selected.push(entry);
    if (selected.length === maxComparedAugments) break;
  }
  return selected;
}

const kindNames: Record<string, string> = { regular: "通用强化", hero: "英雄专属", trait: "羁绊强化" };
const searchFields = (values: (string | undefined)[]) => values
  .filter((value): value is string => !!value).map(normalizeAugmentQuery).join("\n");

export function augmentSearchIndex(entry: AugmentEntry, items: ReadonlyMap<string, Item>, guide?: AugmentGuide,
  unit?: Unit, hero?: HeroAugment) {
  const effect = hero?.effect ?? entry.effect;
  const text = searchFields([entry.name, entry.english, keywords[entry.apiName], guide?.title, effect,
    hero?.label, hero?.ability, hero?.role, entry.rarity, kindNames[entry.kind], ...entry.rounds,
    ...(unit ? unitSearchNames(unit) : []),
    /免费(?:的)?(?:商店)?刷新/.test(effect) ? "免费D 免费刷新" : undefined]);
  const builds = hero?.gear.map(build => ({
    build, text: searchFields(build.items.flatMap(id => {
      const name = items.get(id)?.name;
      return name ? [name, ...Object.keys(itemAliases).filter(alias => itemAliases[alias] === name)] : [];
    })),
  })) ?? [];
  return { entry, text, builds };
}

type AugmentIndex = ReturnType<typeof augmentSearchIndex>;
type CatalogOptions = { q?: string; tier?: string; round?: string; kind?: string };
export function filterAugments(index: AugmentIndex[], filters: CatalogOptions) {
  const { q, tier, round, kind } = filters;
  const terms = q?.split(/[\s，、,]+/).map(normalizeAugmentQuery).filter(Boolean) ?? [];
  const rows = [];
  for (const { entry, text, builds } of index) {
    if (tier && entry.rarity !== tier || round && !entry.rounds.includes(round) || kind && entry.kind !== kind) continue;
    // Every remaining keyword must match the same build, never a mix of recommended and alternate items.
    const gearTerms = terms.filter(term => !text.includes(term));
    const gear = builds.find(candidate => gearTerms.every(term => candidate.text.includes(term)))?.build;
    if (gearTerms.length && !gear) continue;
    rows.push({ entry, gear });
  }
  return rows;
}

export function augmentRelaxations(index: AugmentIndex[], filters: CatalogOptions) {
  return (["round", "tier", "kind", "q"] as const).flatMap(key => {
    if (!filters[key]) return [];
    const count = filterAugments(index, { ...filters, [key]: undefined }).length;
    return count ? [{ key, count }] : [];
  });
}
