import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { currentGuideSeason as season, prepareFamilyPublication as prepareAuditPublication } from "./export-family-catalog.mjs";
import guidePositionReferences from "./guide-position-references.json" with { type: "json" };
import { auditGuideBoard, auditGuideCopy, positioningRules } from "../domain/guide-audit.ts";
import { readableSection, sectionTeams } from "../domain/document-flow.ts";
import { isEditorialSection, readingNotes } from "../domain/guide-reading.ts";
import { isVersionUpdate, sameEdition } from "../domain/version-updates.ts";

export { auditGuideBoard, auditGuideCopy, prepareAuditPublication };

export const featuredGuideIds = [
  "sample-block-0243", "sample-block-0420", "sample-block-0229", "sample-block-1020", "sample-block-1110",
  "sample-block-0051", "sample-block-0338", "sample-block-0307", "sample-block-0251", "juggernaut-graves", "sample-block-0854",
  "yuumi-ahri", "choreo-ahri-alune", "sample-block-0006", "sample-block-0275", "sample-block-0171", "sample-block-0281",
];

export function allGuideIds(publication) {
  return publication.sections
    .filter(section => readableSection(section) && !isEditorialSection(section) && !isVersionUpdate(section))
    .map(section => section.id);
}

export function auditGuidePublication(publication, recommendations, { sectionIds = featuredGuideIds, overrides = [], current = season } = {}) {
  const guides = sectionIds.map(sectionId => {
    const section = publication.sections.find(entry => entry.id === sectionId);
    if (!section) return { sectionId, boards: [], issues: [{ rule: "missing-guide", severity: "error", message: "公开快照缺少攻略" }] };
    const teams = sectionTeams(section);
    const targets = new Set([
      ...teams.map(team => team.id),
      section.primaryTeamId,
      section.reroll?.entryTeamId,
      ...recommendations.entries.filter(entry => entry.sectionId === sectionId &&
        ["recommended", "conditional"].includes(entry.status)).map(entry => entry.teamId),
    ].filter(Boolean));
    const data = section.gameData ?? publication.season;
    const validData = sameEdition(data.id, current.id) ? current : data;
    const boards = [...targets].map(teamId => {
      const team = teams.find(entry => entry.id === teamId);
      if (!team) return { teamId, issues: [{ rule: "missing-board", severity: "error", message: "攻略入口或推荐棋盘不存在" }] };
      const roles = readingNotes(section, team, data).roles;
      const reference = guidePositionReferences.find(entry => entry.sectionId === sectionId && entry.teamId === teamId &&
        team.pieces.length === Object.keys(entry.positions).length &&
        team.pieces.every(piece => entry.positions[piece.unitId] === piece.position));
      const issues = auditGuideBoard(team, roles, validData, { rangedOlaf: sectionId === "sample-block-0281" }).map(issue => {
        if (!positioningRules.has(issue.rule)) return issue;
        const matches = ({ rule, unitId }) => rule === issue.rule && (!unitId || unitId === issue.unitId);
        const exception = overrides.find(override => override.sectionId === sectionId &&
          override.teamId === teamId && matches(override) && override.reason?.trim());
        const reason = exception?.reason ?? (reference?.checks.some(matches) ? "按站主指定的原图录入" : undefined);
        return reason ? { ...issue, severity: "waived", reason } : issue;
      });
      return { teamId, name: team.webTitle ?? team.name, roles: roles.map(({ label, units }) => ({ label, units })), issues };
    });
    const issues = auditGuideCopy(section);
    if (!boards.length) issues.push({ rule: "missing-board", severity: "error", message: "攻略没有可巡检的棋盘" });
    return { sectionId, title: section.title, boards, issues };
  });
  const issues = guides.flatMap(guide => [...guide.issues, ...guide.boards.flatMap(board => board.issues)]);
  const count = severity => issues.filter(issue => issue.severity === severity).length;
  return { summary: { guides: guides.length, boards: guides.reduce((sum, guide) => sum + guide.boards.length, 0),
    errors: count("error"), warnings: count("warning"), waived: count("waived") }, guides };
}

function main() {
  const { values } = parseArgs({ options: { strict: { type: "boolean" }, json: { type: "boolean" },
    all: { type: "boolean" }, guide: { type: "string", multiple: true }, overrides: { type: "string" } } });
  const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
  const overrides = values.overrides ? JSON.parse(readFileSync(values.overrides, "utf8")) : [];
  if (!Array.isArray(overrides)) throw new Error("站位豁免文件须为 JSON 数组");
  const publication = prepareAuditPublication(read("public-preview"));
  const sectionIds = values.all ? allGuideIds(publication) : values.guide && [...new Set(values.guide)];
  const report = auditGuidePublication(publication, read("patch-recommendations"), {
    sectionIds, overrides,
  });
  const { summary } = report;
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const guide of report.guides) {
      console.log(`${guide.sectionId} ${guide.title ?? ""} · ${guide.boards.length} 盘`);
      for (const issue of guide.issues) console.log(`  ${issue.severity} [${issue.rule}] ${issue.message}`);
      for (const board of guide.boards) for (const issue of board.issues) {
        console.log(`  ${issue.severity} ${board.name ?? board.teamId} [${issue.rule}] ${issue.message}${issue.unitId ? ` (${issue.unitId})` : ""}${issue.reason ? ` · ${issue.reason}` : ""}`);
      }
    }
    console.log(`${summary.guides} 篇 · ${summary.boards} 盘 · ${summary.errors} 错误 · ${summary.warnings} 提示 · ${summary.waived} 豁免`);
  }
  if (summary.errors || (values.strict && summary.warnings)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
