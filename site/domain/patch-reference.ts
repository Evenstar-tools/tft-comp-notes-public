import type { ContentBlock, Section } from "./document";
import type { Unit } from "./types";
import { unitSearchNames } from "./unit-search.mjs";
import { activePatchVersion, isOfficialEdition, sameEdition, type ActivePatchVersion } from "./version-updates.ts";
import { beijingDate } from "../lib/beijing-time.ts";

export type PatchCategory = "弈子" | "羁绊" | "解锁" | "海克斯" | "装备" | "奇遇" | "修复";

export interface PatchObject {
  name: string;
  aliases?: string[];
  unit?: string;
  guides?: string[];
  values: [label: string, before: string, after: string][];
}

export type PatchGuideImpactDirection = "buff" | "nerf" | "adjust";

export const patchGuideImpactLabels: Record<PatchGuideImpactDirection, string> = {
  buff: "加强",
  nerf: "削弱",
  adjust: "调整",
};

export interface PatchGuideImpact {
  sectionId: string;
  teamId?: string;
  direction: PatchGuideImpactDirection;
  note: string;
}

export interface PatchReference {
  id: string;
  edition: string;
  title: string;
  indexLabel?: string;
  /** The same announcement was reissued under a new version. Preserve both build links. */
  supersededBy?: string;
  date: string;
  dateLabel: string;
  build: string;
  source: { name: string; url: string; rolling?: boolean };
  highlights: string[];
  observation?: string | string[];
  observationStats?: { name: string; games: number; mean: number }[];
  impacts?: PatchGuideImpact[];
  groups: Partial<Record<PatchCategory, PatchObject[]>>;
}

export function patchIndexLabel(patch: PatchReference) {
  if (patch.indexLabel) return patch.indexLabel;
  const ranked = /^ranked-(\d+)-(\d+[a-z]?)(-\d{8})?$/.exec(patch.id);
  if (ranked) {
    const version = ranked[1] + "." + ranked[2];
    return ranked[3] ? version + (patch.title.includes("修复") ? " 修复" : " 热补") : version;
  }
  return patch.title.match(/^PBE\s+(\d+\.\d+[a-z]?)\b/)?.[1] ??
    patch.build.match(/^\d+\.\d+(?=\.)/)?.[0] ?? patch.title;
}

export function hasPatchUpdateContent(patch: PatchReference) {
  const observations = typeof patch.observation === "string" ? [patch.observation] : patch.observation ?? [];
  return [...patch.highlights, ...observations].some(line => line.trim()) ||
    Boolean(patch.observationStats?.length || patch.impacts?.length) ||
    Object.values(patch.groups).some(rows => !!rows?.length);
}

export function currentBuildReference(
  current: ActivePatchVersion & { build: string; updateId: string; sourceUrl: string },
  references: readonly PatchReference[],
): PatchReference {
  const matches = references.filter(reference => sameEdition(reference.edition, current.seasonId) &&
    reference.build.split(".").at(-1) === current.build);
  if (matches.length) return matches.find(reference => reference.id === current.updateId) ?? matches[0];

  const live = isOfficialEdition(current.seasonId);
  return {
    id: live ? current.updateId : "pbe-" + current.build,
    edition: current.seasonId,
    title: activePatchVersion(current) + " 构建更新",
    date: beijingDate.format(new Date(current.effectiveAt)),
    dateLabel: "实装 · 北京时间",
    build: current.build,
    source: { name: live ? "实装公告" : "实装对局", url: current.sourceUrl },
    highlights: [],
    groups: {},
  };
}

export function splitHighlightLine(line: string): { label?: string; text: string } {
  const match = /^([^：:]{2,10})[：:]\s*(.+)$/.exec(line.trim());
  return match ? { label: match[1], text: match[2] } : { text: line };
}

const searchText = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s/·_-]+/g, "");

export function findPatchObjects(
  reference: PatchReference,
  category: string,
  query: string,
  units?: ReadonlyMap<string, Unit>,
  order: "source" | "cost" = "source",
) {
  const needle = searchText(query.trim());
  return Object.entries(reference.groups).filter(([name]) => !category || name === category)
    .flatMap(([name, objects]) => {
      const byCost = order === "cost" && name === "弈子";
      const rows = (objects ?? []).filter(object => {
        if (!needle) return true;
        const unit = object.unit ? units?.get(object.unit) : undefined;
        return [object.name, object.unit ?? "", ...(object.aliases ?? []), ...object.values.map(([label]) => label),
          ...(unit ? unitSearchNames(unit) : [])].some(value => searchText(value).includes(needle));
      }).map(object => {
        const cost = byCost && object.unit ? units?.get(object.unit)?.cost : undefined;
        return { category: name, object, cost: cost !== undefined && cost > 0 && Number.isInteger(cost) ? cost : undefined };
      });
      // Stable within each cost. Keep special objects after priced units without guessing from names.
      return byCost ? rows.sort((a, b) => (a.cost ?? Number.MAX_SAFE_INTEGER) - (b.cost ?? Number.MAX_SAFE_INTEGER)) : rows;
    });
}

function containsSource(block: ContentBlock, url: string): boolean {
  return Boolean(block.elements?.some(element => element.text_run?.text_element_style?.link?.url === url) ||
    block.children?.some(child => containsSource(child, url)));
}

export function chapterMatchesPatch(section: Section, patch: PatchReference) {
  return section.title.trim() === patch.title || section.title.includes(patch.build) ||
    (!patch.source.rolling && section.blocks.some(block => containsSource(block, patch.source.url)));
}

/** Only the paired, published top callouts with this patch's announcement belong to it. */
export function publishedPatchCallouts(intro: Section | undefined, patch: PatchReference) {
  if (!intro || intro.id !== "introduction" || patch.source.rolling) return;
  const quotes = intro.blocks.filter(block => block.type === "quote");
  const preview = quotes.find(block => block.children?.[0]?.text?.trim() === "更新预览" && containsSource(block, patch.source.url));
  if (!preview) return;
  const observation = quotes.find(block => block.children?.[0]?.text?.trim() === "环境观察");
  const text = (block?: ContentBlock) => block?.children?.slice(1)
    .filter(child => child.text?.trim() && child.text.trim() !== "待编辑" && !containsSource(child, patch.source.url))
    .map(child => child.text!.trim()) ?? [];
  return { highlights: text(preview), observation: text(observation) };
}
