import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { guideTierLabels as tierLabels, placementCutoff, type RecommendationTier } from "@/domain/guide-family-stats";
import { overviewMeanLabel, type compTiers } from "@/domain/comp-overview";
import { formatGameCount } from "@/lib/game-count";
import "../app/guide-stats-table.css";

export type GuideStatsMetric = "pickRate" | "mean" | "topFourRate" | "winRate";
export type GuideStatsDirection = "asc" | "desc";

export const guideStatsMetricLabels = {
  pickRate: "出场率",
  mean: "均名",
  topFourRate: "前四率",
  winRate: "登顶率",
} satisfies Record<GuideStatsMetric, string>;

const metrics = ["mean", "pickRate", "topFourRate", "winRate"] as const;
const sampleLimits = [100, 200, 500] as const;

const formats = {
  pickRate: new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2, minimumFractionDigits: 2 }),
  topFourRate: new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1, minimumFractionDigits: 1 }),
  winRate: new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1, minimumFractionDigits: 1 }),
} satisfies Record<Exclude<GuideStatsMetric, "mean">, Intl.NumberFormat>;

export type GuideStatsTableRow = {
  id: string;
  name: string;
  note?: string;
  tier: RecommendationTier;
  overviewTier?: typeof compTiers[number];
  style?: string;
  link: ReactNode;
  units: ReactNode;
  features?: ReactNode;
  games: number;
  pickRate: number | null;
  mean: number | null;
  topFourRate: number | null;
  winRate: number | null;
};

export function GuideStatsTable({ rows, metric, direction, onSort, showPickRate = true }: {
  rows: GuideStatsTableRow[];
  metric: GuideStatsMetric;
  direction: GuideStatsDirection;
  onSort: (metric: GuideStatsMetric) => void;
  showPickRate?: boolean;
}) {
  const order = direction === "asc" ? "ascending" : "descending";
  const visibleMetrics = metrics.filter(key => showPickRate || key !== "pickRate");

  return <table className="guide-stats-table" aria-label={showPickRate ? "阵容数据对照" : "按核心棋子统计的阵容"} data-core-samples={showPickRate ? undefined : true} role="table">
    <colgroup>
      <col />
      <col className="guide-stats-units-column" />
      <col className="guide-stats-metric-column" span={visibleMetrics.length} />
    </colgroup>
    <thead role="rowgroup">
      <tr role="row">
        <th scope="col" role="columnheader">阵容</th>
        <th scope="col" role="columnheader">核心棋子</th>
        {visibleMetrics.map(key => {
          const active = key === metric;
          const Icon = active ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
          return <th key={key} className="guide-stats-sort-head" scope="col" role="columnheader" aria-sort={active ? order : undefined}>
            <button type="button" onClick={() => onSort(key)}>
              {guideStatsMetricLabels[key]}<Icon size={12} aria-hidden="true" />
            </button>
          </th>;
        })}
      </tr>
    </thead>
    <tbody role="rowgroup">
      {rows.map(row => {
        const sampleLimit = sampleLimits.find(limit => row.games < limit);
        const gameCount = formatGameCount(row.games) + " 场";
        return <tr key={row.id} id={row.id} role="row">
          <th scope="row" role="rowheader" className="guide-stats-identity">
            <div className="guide-stats-title">
              {row.link}
              {row.overviewTier && <span className="guide-playstyle-tag" data-overview-tier={row.overviewTier.id}>{row.overviewTier.label}</span>}
              {sampleLimit && <span className="guide-stats-sample-tag" data-limit={sampleLimit}>{`<${sampleLimit} 场`}</span>}
              {row.style && <span className="guide-playstyle-tag">{row.style}</span>}
            </div>
            <div className="guide-stats-mobile-meta">
              <span data-tier={row.tier}>{tierLabels[row.tier]}</span>
              <span>{gameCount}</span>
            </div>
            {row.note && <p>{row.note}</p>}
          </th>
          <td className="guide-stats-units" role="cell"><div className="guide-stats-portraits">{row.units}</div></td>
          {visibleMetrics.map(key => {
            const value = row[key];
            const meanTone = key !== "mean" ? undefined : value === null || !Number.isFinite(value) || row.tier === "review"
              ? row.tier : value <= placementCutoff ? "recommended" : "secondary";
            return <td key={key} className="guide-stats-metric" role="cell" data-active={key === metric ? "true" : undefined}>
              <span className="guide-stats-mobile-label">{guideStatsMetricLabels[key]}</span>
              <strong data-tier={meanTone}>
                {value === null || !Number.isFinite(value) ? "—" : key === "mean" ? overviewMeanLabel({ mean: value }) : formats[key].format(value)}
              </strong>
              {key === "mean" && <small className="guide-stats-sample">{tierLabels[row.tier]}</small>}
              {key === (showPickRate ? "pickRate" : "mean") && <small className="guide-stats-sample">{gameCount}</small>}
              {key === "mean" && row.features}
            </td>;
          })}
        </tr>;
      })}
    </tbody>
  </table>;
}
