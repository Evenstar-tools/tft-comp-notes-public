import type { PublishedBoardEdit, PublishedBoardLayout, PublishedBoardOverride } from "./published-board-layout";
import type { HomeFields } from "./owner-content";
import type { Season, Team } from "./types";
import type { GuideUnlockExample } from "./guide-unlock-example";
export interface RichElement {
  text_run?: {
    content: string;
    text_element_style?: {
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strikethrough?: boolean;
      link?: { url: string };
    };
  };
  mention_doc?: { title: string; url: string };
  [key: string]: unknown;
}
export interface ContentBlock {
  id: string;
  type:
    | "text"
    | "heading"
    | "bullet"
    | "ordered"
    | "quote"
    | "code"
    | "image"
    | "columns"
    | "column"
    | "table"
    | "cell"
    | "divider"
    | "unsupported";
  elements?: RichElement[];
  text?: string;
  /** Limits this paragraph to the listed chessboards. */
  boardIds?: string[];
  level?: number;
  label?: true;
  imageToken?: string;
  children?: ContentBlock[];
  columnCount?: number;
}
export interface Section {
  id: string;
  /** The web draft revision actually included in this snapshot, if recorded. */
  webGuideRevision?: number;
  title: string;
  /** First public recording of this guide, independent of later edits. */
  recordedAt?: string;
  /** Most recent reviewed change to how this guide is played. */
  strategyUpdatedAt?: string;
  ownerTitle?: string;
  ownerOpening?: string;
  category: string;
  updateEdition?: string;
  blocks: ContentBlock[];
  team?: Team;
  teams?: Team[];
  primaryTeamId?: string;
  /** A published owner choice for the default route. Board and evidence IDs remain stable. */
  ownerPrimaryTeamId?: string;
  stageTeamIds?: string[];
  boardSlugs?: Record<string, string>;
  summaryBlockId?: string;
  /** Parent guide ID for a variant with separate opening and equipment advice. */
  variantOf?: string;
  /** Guide-level search nicknames written on the site; they open the default board. */
  searchAliases?: string[];
  /** Temporary unlock rosters shown in the guide prose. */
  unlockExample?: GuideUnlockExample;
  /** Web guides: boards the daily refresh samples by their fixed roster. */
  statsTeamIds?: string[];
  /** Stages managed through the page editor use the web guide query plan. */
  webStageStats?: Record<string, boolean>;
  webStageParents?: Record<string, string>;
  generatedRegions?: Record<string, { textId: string; imageId: string }>;
  reroll?: {
    entryTeamId?: string;
    stages: {
      teamId: string;
      name: string;
      notes: string;
      boardRole?: Team["boardRole"];
      parentTeamId?: string;
      entry?: true;
      equivalentStageId?: string;
      directoryTitle?: string;
      preferCoreComparison?: true;
      archived?: true;
      folded?: true;
      roles?: { label: string; units: string[] }[];
      ownEvidenceOnly?: true;
      bilibili?: { author: string; videoId: string; startSeconds: number };
      reference?: { name: string; url: string };
    }[];
    advice: Record<string, string>;
    added: string[];
    corrected: string[];
  };
  kind?: "guide" | "note" | "category";
  sourceHeadingIds?: string[];
  gameData?: Season;
}
export interface DocumentDraft {
  id: string;
  title: string;
  revision: number;
  syncedAt: string;
  sections: Section[];
  media: string[];
  warnings: string[];
  sectionIssues?: { sections: string[]; message: string }[];
  season: Season;
}
export interface Publication extends DocumentDraft {
  publishedAt: string;
  previousId?: string;
  boardLayouts?: PublishedBoardLayout[];
  boardEdits?: PublishedBoardEdit[];
  boardOverrides?: PublishedBoardOverride[];
  webGuides?: Section[];
  ownerHome?: HomeFields;
  retainedHomeSelections?: Array<{ sectionId: string; teamId: string }>;
}
