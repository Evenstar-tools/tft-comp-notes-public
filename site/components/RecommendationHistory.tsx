"use client";

import { useState } from "react";
import { reuseHomeRecommendation, type HomeRecommendation, type PreviousRecommendations } from "@/domain/owner-content";
import type { RecommendationChoice } from "./RecommendationPlacement";
import "./recommendation-history.css";

const actions = { pin: "置顶", include: "补入", exclude: "撤下" } as const;

export function RecommendationHistory({ build, history, choices, rows, onChange }: {
  build?: string; history?: PreviousRecommendations; choices: RecommendationChoice[]; rows: HomeRecommendation[];
  onChange: (rows: HomeRecommendation[]) => void;
}) {
  const [source, setSource] = useState<"published" | "draft">("published");
  const both = history?.published !== undefined && history.draft !== undefined;
  const records = both ? history[source] : history?.published ?? history?.draft;
  return <section className="owner-recommendation-history" aria-label="推荐生效范围">
    <p>仅当前构建{build && <span> · {build}</span>}</p>
    <details><summary>查看上一版人工调整</summary>
      <div className="owner-history-content">
        {history && <div className="owner-history-heading"><strong>构建 {history.build}</strong>
          {both ? <select aria-label="上一版记录" value={source} onChange={event => setSource(event.target.value as typeof source)}>
            <option value="published">已发布</option><option value="draft">已存草稿</option>
          </select> : records && <span>{history.published ? "已发布" : "已存草稿"}</span>}
        </div>}
        {records?.length ? <ul aria-label="上一版调整">{records.map(record => {
          const choice = choices.find(item => item.sectionId === record.sectionId && item.teamId === record.teamId);
          const next = reuseHomeRecommendation(rows, record);
          const applied = next === rows;
          const summary = [
            record.group === "featured" && "推荐",
            record.tier,
            record.override && actions[record.override],
            record.position !== undefined && "组内第 " + record.position + " 位",
          ].filter(Boolean).join(" · ");
          return <li key={record.sectionId + ":" + record.teamId}>
            <div><strong>{choice?.boardTitle || choice?.title || "棋盘已不可用"}</strong>
              {choice && choice.title !== choice.boardTitle && <small>{choice.title}</small>}
              {!choice && <small>{record.sectionId} · {record.teamId.slice(-8)}</small>}
              {summary && <span>{summary}</span>}
              {record.timing !== undefined && <p>{record.timing ? "进场时机 · " + record.timing : "清空进场时机"}</p>}
            </div>
            <button type="button" disabled={!choice || applied} onClick={() => onChange(next)}
              aria-label={(applied ? "已采用" : "复用") + (choice?.boardTitle || choice?.title || "不可用棋盘")}>
              {!choice ? "不可复用" : applied ? "已采用" : "复用"}
            </button>
          </li>;
        })}</ul> : <p>{records ? "这份记录已清空人工调整。" : "没有可查的上一版人工调整。"}</p>}
      </div>
    </details>
  </section>;
}
