"use client";

import { useState } from "react";
import { recommendationGroupAllowsGuide, recommendationGroups } from "@/domain/guide-family-stats";
import { reuseHomeRecommendation, type HomeRecommendation, type PreviousRecommendations } from "@/domain/owner-content";
import type { RecommendationChoice } from "./RecommendationPlacement";

const sourceLabels = { published: "已发布", draft: "已存草稿" } as const;
const actionLabels = { pin: "置顶", include: "补入", exclude: "撤下" } as const;

export function RecommendationHistory({ history, choices, rows, onChange, disabled }: {
  history?: PreviousRecommendations;
  choices: RecommendationChoice[];
  rows: HomeRecommendation[];
  onChange: (rows: HomeRecommendation[]) => void;
  disabled?: boolean;
}) {
  const [source, setSource] = useState<keyof typeof sourceLabels>("published");
  if (!history || (history.published === undefined && history.draft === undefined)) return null;
  const both = history.published !== undefined && history.draft !== undefined;
  const selectedSource = both ? source : history.published !== undefined ? "published" : "draft";
  const records = history[selectedSource] ?? [];

  return <details className="owner-recommendation-history">
    <summary>复用上一版推荐</summary>
    <p className="owner-review-scope">构建 {history.build}{!both && " · " + sourceLabels[selectedSource]}</p>
    {both && <label>上一版记录<select value={selectedSource} onChange={event => setSource(event.target.value === "draft" ? "draft" : "published")}>
      <option value="published">{sourceLabels.published}</option>
      <option value="draft">{sourceLabels.draft}</option>
    </select></label>}
    {records.length > 0 ? <ul className="owner-page-order" aria-label="上一版推荐">
      {records.map(record => {
        const choice = choices.find(item => item.sectionId === record.sectionId && item.teamId === record.teamId);
        const compatible = choice && (!record.group || recommendationGroupAllowsGuide(record.group, choice.defaultGroup === "heroAugment"));
        const next = compatible ? reuseHomeRecommendation(rows, record) : rows;
        const label = choice?.boardTitle || choice?.title || "棋盘已不可用";
        const action = !compatible ? "不可复用" : next === rows ? "已采用" : "复用";
        const description = [
          recommendationGroups.find(group => group.id === record.group)?.label,
          record.tier,
          record.override && actionLabels[record.override],
          record.position !== undefined && "组内第 " + record.position + " 位",
        ].filter(Boolean).join(" · ");

        return <li key={record.sectionId + ":" + record.teamId}>
          <div className="owner-history-row">
            <strong>{label}</strong>
            {choice && choice.title !== label && <p><small>{choice.title}</small></p>}
            {!choice && <p><small>{record.sectionId} · {record.teamId.slice(-8)}</small></p>}
            {description && <p><small>{description}</small></p>}
            {choice && !compatible && <p><small>原分组已不适用</small></p>}
            {record.timing !== undefined && <p><small>时机 · {record.timing || "隐藏"}</small></p>}
            {record.upgrade !== undefined && <p><small>升等 · {record.upgrade || "隐藏"}</small></p>}
          </div>
          <button type="button" disabled={disabled || next === rows} onClick={() => onChange(next)} aria-label={action + label}>
            {action}
          </button>
        </li>;
      })}
    </ul> : <p>所选记录没有人工调整。</p>}
  </details>;
}
