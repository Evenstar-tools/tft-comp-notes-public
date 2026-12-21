import type { GuideContentBlock } from "./owner-content";

export interface Trait {
  gameName?: string;
  id: string;
  name: string;
  nameEn: string;
  aliases?: string[];
  axis: "row" | "column" | "special";
  thresholds: number[];
  description: string;
  image?: string;
  dynamic?: boolean;
  provisional?: boolean;
  countMode?: "unique" | "stars";
}
export interface Unit {
  id: string;
  name: string;
  nameEn: string;
  cost: number;
  traits: string[];
  image: string;
  aliases: string[];
  ability?: string;
  abilityName?: string;
  mana?: string;
  splashImage?: string;
  imageSource?: string;
  abilitySource?: {
    label: string;
    url: string;
    updatedAt: string;
    note?: string;
  };
  sourceUnlock?: { text: string; url: string; note: string };
  unlock?: {
    text: string;
    raw: string;
    note: string;
    source?: { label: string; url: string };
    traitIds?: string[];
  };
}
export interface Item {
  id: string;
  name: string;
  image?: string;
  description: string;
  traitId?: string;
  components?: string[];
  category?: string;
  status?: string;
}
export interface PieceLoadout {
  instanceId: string;
  unitId: string;
  stars: 1 | 2 | 3;
  items: string[];
}
export interface Piece extends PieceLoadout {
  position: number;
  alternate?: PieceLoadout;
}
export type BoardInstrumentId = "maracas" | "rainstick" | "infernalIdol";
export type BoardStage = "early" | "mid" | "late";
export type TeamCondition = { kind: "required" | "option" | "upgrade" } &
  ({ augmentId: string } | { itemId: string; recipientId?: string; replaces?: string });
export type FlexBoardSlot = { position: number; label?: string };
export interface BoardSetup {
  pieces: Piece[];
  flexSlots?: FlexBoardSlot[];
  instrumentPositions?: Partial<Record<BoardInstrumentId, number>>;
}
export type SourceGuide = { sectionId: string; teamId: string; href: string; title: string };
export interface Team extends BoardSetup {
  id: string;
  name: string;
  webTitle?: string;
  ownerBoardTitle?: string;
  ownerNotes?: string;
  ownerBlocks?: GuideContentBlock[];
  category: string;
  mainStage?: BoardStage;
  stages?: Partial<Record<"early" | "mid", BoardSetup>>;
  notes: string;
  revision: number;
  updatedAt: string;
  /** First public recording of this board, independent of later edits. */
  recordedAt?: string;
  sectionId?: string;
  sourceGuide?: SourceGuide;
  comboPlan?: { v: 1; from: string; target: number };
  posterFormat?: "full" | "quick";
  traitChoices?: { sonaBand?: string; medleyGroup?: number };
  boardRole?: "variant" | "stage";
  guideOnly?: true;
  conditions?: TeamCondition[];
  guideConditions?: TeamCondition[];
  boardOverrideConflict?: true;
  pilotApplied?: { version: number; opening?: string; rhythm?: string; stats?: string; summary?: string };
  publishedRosterChanged?: true;
  publishedRosterNeedsReview?: true;
}
export interface Season {
  id: string;
  title: string;
  sourceDate: string;
  unlockRelease?: { build: string; date: string; guideUrl: string };
  units: Unit[];
  traits: Trait[];
  items: Item[];
}
