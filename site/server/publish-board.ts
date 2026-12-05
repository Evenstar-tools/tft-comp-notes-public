import { season } from "@/data";
import { sectionTeams } from "@/domain/document-flow";
import { sharedConditionBoard } from "@/domain/guide-equipment-conditions";
import { boardLevelWarning, isEditorialSection } from "@/domain/guide-reading";
import { applyBoardLayout, boardContentVersion, boardLayout, publishedBoardContent, publishedBoardEdits, publishedBoardLayouts, sameBoardLayout, type BoardPublishResult, type PublishedBoardContent } from "@/domain/published-board-layout";
import type { RepositoryBoardRevision } from "@/domain/publication-record";
import { sameEdition } from "@/domain/version-updates";
import type { BoardSetup, PieceLoadout } from "@/domain/types";
import { ApiError } from "./access";
import type { Actor } from "./auth/audit";
import { installPublication, publishedSnapshotSource } from "./publication";
import { includeRerollBoards } from "./reroll-guides";
import { migrateS19GuideSnapshot } from "./s19-guide-cleanup";
import { validateBoard, validateTeamConditions } from "./validate-team";

export async function editablePublishedBoard(publicationId: string | undefined, sectionId: string, teamId: string) {
  const { publication: snapshot, repository, storedWebGuides } = await publishedSnapshotSource();
  if (publicationId !== undefined && snapshot.id !== publicationId) throw new ApiError(409, "公开棋盘已有新版本，请返回攻略后重新打开");
  const migrated = migrateS19GuideSnapshot(snapshot);
  const section = migrated.sections.find(entry => entry.id === sectionId);
  if (!section || isEditorialSection(section))
    throw new ApiError(404, "此章节没有对应的可发布棋盘");
  const edition = (section.gameData ?? migrated.season).id;
  if (!sameEdition(edition, season.id))
    throw new ApiError(409, "该棋盘与当前编辑器赛季不同");
  const source = sectionTeams(section).find(team => team.id === teamId);
  const renderedSection = includeRerollBoards(migrated, season).sections.find(entry => entry.id === sectionId);
  const team = renderedSection && sectionTeams(renderedSection).find(entry => entry.id === teamId);
  const generated = !source && !!renderedSection?.reroll?.added.includes(teamId);
  if (!renderedSection || !team?.pieces.length || (!generated && !source?.pieces.length))
    throw new ApiError(404, "此章节没有对应的可发布棋盘");
  const publication = snapshot.sections.includes(section) ? snapshot : migrated;
  const requireVersion = repository || generated;
  const useBoardOverride = requireVersion || !!publication.boardOverrides?.some(edit => edit.sectionId === sectionId && edit.teamId === teamId);
  return { publication, source: source ?? team, team, section: renderedSection, repository, storedWebGuides, requireVersion, useBoardOverride, edition,
    sharedBoardId: sharedConditionBoard(renderedSection, sectionTeams(renderedSection))?.id };
}

type EditableBoard = Awaited<ReturnType<typeof editablePublishedBoard>>;

function requireCurrentBoard({ requireVersion, team }: EditableBoard, expectedBoard?: string) {
  if ((requireVersion || expectedBoard !== undefined) && expectedBoard !== boardContentVersion(team))
    throw new ApiError(409, "公开棋盘已有新版本，请返回攻略后重新打开");
}

async function publishBoardOverride({ publication, team, edition, repository, storedWebGuides }: EditableBoard, sectionId: string, content: PublishedBoardContent, actor: Actor) {
  const base = publication.boardOverrides?.length
    ? includeRerollBoards({ ...publication, boardOverrides: undefined }, season).sections.find(section => section.id === sectionId)
    : undefined;
  const official = base ? sectionTeams(base).find(board => board.id === team.id) : team;
  if (!official) throw new ApiError(409, "公开棋盘已有新版本，请返回攻略后重新打开");
  const boardOverrides = (publication.boardOverrides ?? []).filter(edit => edit.sectionId !== sectionId || edit.teamId !== team.id);
  if (boardContentVersion(official) !== boardContentVersion(content)) {
    boardOverrides.push({ sectionId, teamId: team.id, edition, source: publishedBoardContent(official), content });
  }
  const revision: RepositoryBoardRevision = {
    kind: "repository-board-revision",
    id: crypto.randomUUID(),
    previousId: publication.id,
    publishedAt: new Date().toISOString(),
    boardOverrides,
    ...(storedWebGuides?.length && { webGuides: storedWebGuides }),
  };
  await installPublication(repository ? revision : {
    ...publication, id: revision.id, previousId: revision.previousId, publishedAt: revision.publishedAt, boardOverrides,
  }, actor);
  const resolved = { ...team, ...content };
  delete resolved.boardOverrideConflict;
  return { publicationId: revision.id, team: resolved };
}

function sameLoadout(first: PieceLoadout, second: PieceLoadout) {
  return first.instanceId === second.instanceId && first.unitId === second.unitId && first.stars === second.stars &&
    first.items.length === second.items.length && first.items.every((item, index) => item === second.items[index]);
}

function checkPositions({ pieces, instrumentPositions }: BoardSetup) {
  const positions = [...pieces.map(piece => piece.position), ...Object.values(instrumentPositions ?? {})];
  if (new Set(positions).size !== positions.length) throw new ApiError(400, "棋子或乐器占用了同一格");
}

export async function publishBoardPositions(publicationId: string, sectionId: string, submitted: BoardSetup & { id: string }, actor: Actor,
  expectedBoard?: string, confirmWarnings = false): Promise<BoardPublishResult> {
  const current = await editablePublishedBoard(publicationId, sectionId, submitted.id);
  const { publication, source, team, useBoardOverride } = current;
  requireCurrentBoard(current, expectedBoard);
  checkPositions(submitted);
  const layout = boardLayout(submitted);
  const previousPieces = new Map(team.pieces.map(piece => [piece.instanceId, piece]));
  if (new Set(layout.pieces.map(piece => piece.instanceId)).size !== previousPieces.size ||
      submitted.pieces.length !== previousPieces.size || submitted.pieces.some((piece) => {
        const previous = previousPieces.get(piece.instanceId);
        if (!previous || !sameLoadout(piece, previous)) return true;
        if (!piece.alternate || !previous.alternate) return !!piece.alternate !== !!previous.alternate;
        return !sameLoadout(piece.alternate, previous.alternate);
      })) throw new ApiError(400, "单棋盘发布只支持修改站位，棋子、星级与配装必须一致");
  if (sameBoardLayout(layout, boardLayout(team)) && !team.boardOverrideConflict) return { publicationId, team };
  const warning = boardLevelWarning(current.section, team);
  if (warning && !confirmWarnings) return { warning };
  if (useBoardOverride) return publishBoardOverride(current, sectionId, publishedBoardContent(applyBoardLayout(team, layout)), actor);
  const layouts = publishedBoardLayouts(publication.sections, publication.boardLayouts)
    .filter(edit => edit.sectionId !== sectionId || edit.teamId !== team.id);
  const next = {
    ...publication,
    id: crypto.randomUUID(),
    previousId: publication.id,
    publishedAt: new Date().toISOString(),
    boardLayouts: [...layouts, { sectionId, teamId: team.id, source: boardLayout(source), layout }],
  };
  await installPublication(next, actor);
  return { publicationId: next.id, team: applyBoardLayout(team, layout) };
}

export async function publishBoardFormation(publicationId: string, sectionId: string, submitted: PublishedBoardContent & { id: string }, actor: Actor,
  expectedBoard?: string, confirmWarnings = false): Promise<BoardPublishResult> {
  const current = await editablePublishedBoard(publicationId, sectionId, submitted.id);
  const { publication, source, team, useBoardOverride } = current;
  requireCurrentBoard(current, expectedBoard);
  if (!submitted.pieces.length) throw new ApiError(400, "棋盘至少需要一枚棋子");
  validateBoard(submitted);
  validateTeamConditions(submitted.conditions);
  validateTeamConditions(submitted.guideConditions);
  checkPositions(submitted);
  if (submitted.guideConditions !== undefined && current.sharedBoardId !== team.id)
    throw new ApiError(400, "整套攻略条件请从来源主盘发布。");
  const content = publishedBoardContent({ ...submitted, guideConditions: submitted.guideConditions ?? team.guideConditions });
  if (boardContentVersion(content) === boardContentVersion(team) && !team.boardOverrideConflict) return { publicationId, team };
  const warning = boardLevelWarning(current.section, { ...team, ...content });
  if (warning && !confirmWarnings) return { warning };
  if (useBoardOverride) return publishBoardOverride(current, sectionId, content, actor);
  const uneditedSections = publication.boardEdits?.length
    ? includeRerollBoards({ ...publication, boardEdits: undefined, boardLayouts: undefined, boardOverrides: undefined }, season).sections
    : undefined;
  const contents = publishedBoardEdits(publication.sections, publication.boardEdits, uneditedSections)
    .filter(edit => edit.sectionId !== sectionId || edit.teamId !== team.id);
  const layouts = publishedBoardLayouts(publication.sections, publication.boardLayouts)
    .filter(edit => edit.sectionId !== sectionId || edit.teamId !== team.id);
  const next = {
    ...publication,
    id: crypto.randomUUID(),
    previousId: publication.id,
    publishedAt: new Date().toISOString(),
    boardLayouts: layouts,
    boardEdits: [...contents, { sectionId, teamId: team.id, source: publishedBoardContent(source), content }],
  };
  await installPublication(next, actor);
  return { publicationId: next.id, team: { ...team, ...content } };
}
