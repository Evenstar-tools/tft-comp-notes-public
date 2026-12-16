import type { BoardSetup, SourceGuide, Team, TeamCondition } from "@/domain/types";
import { canonicalGuideHref } from "../domain/links.ts";

export type GuideBoardTarget = { publicationId: string; sectionId: string; teamId: string; expectedBoard?: string; boardOverrideConflict?: true };
export type GuideConditionContext = {
  boardRows: TeamCondition[];
  guideRows: TeamCondition[];
  source: { teamId: string; title: string; href: string };
  reference?: { title: string; href: string; rows: TeamCondition[] };
};
export type GuideBoardSource = {
  draftId: string; title: string; href: string; target?: GuideBoardTarget; published?: string; sharedConditions?: TeamCondition[]; conditionContext?: GuideConditionContext;
  importedVersion?: string;
  publishError?: string; sourceGuide?: SourceGuide; officialBoard?: BoardSetup;
};

function guideHref(href: unknown): href is string {
  return typeof href === "string" && /^\/guides\/[\w-]+(?:\?[^\r\n]*)?$/.test(href);
}

export function checkedSourceGuide(value: unknown): SourceGuide | undefined {
  if (!value || typeof value !== "object") return;
  const { sectionId, teamId, href, title } = value as Partial<SourceGuide>;
  if (typeof sectionId === "string" && sectionId.trim() && typeof teamId === "string" && teamId.trim() &&
      guideHref(href) && typeof title === "string" && title.trim()) {
    return { sectionId, teamId, href: canonicalGuideHref(href), title };
  }
}

export type GuideBoardTransfer = {
  team: Team;
  playerTeam?: Team;
  title: string;
  href: string;
  focusUnit?: string;
  target?: GuideBoardTarget;
  sharedConditions?: TeamCondition[];
  conditionContext?: GuideConditionContext;
  sourceGuide?: SourceGuide;
};

// Only the next client-side navigation in this tab can take the selected board.
let pending: { id: string; board: GuideBoardTransfer } | undefined;

export function stageGuideBoardTransfer(id: string, board: GuideBoardTransfer) {
  pending = { id, board };
}

export function takeGuideBoardTransfer(id: string) {
  if (pending?.id !== id) return;
  const { board } = pending;
  pending = undefined;
  return board;
}
