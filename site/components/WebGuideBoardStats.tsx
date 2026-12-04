import { formatGameCount } from "@/lib/game-count";
import type { WebGuideBoardSummary } from "@/domain/web-guide";
import "./web-guide-board-stats.css";

// One chip per board: whether daily stats are on, waiting, or already in.
export function WebGuideBoardStats({ boards }: { boards: WebGuideBoardSummary[] }) {
  if (!boards.length) return null;
  return <ul className="web-guide-board-stats" aria-label="每张棋盘的战绩">
    {boards.map(({ teamId, name, population, stats }) => {
      const state = typeof stats === "string" ? stats : "in";
      return <li key={teamId} data-state={state} title={name}>
        <b>{population} 级</b>
        {stats === "off" ? <span>未接入战绩</span>
          : stats === "pending" ? <span title="下一次每日更新后出现">等待首次统计</span>
          : <span className="num">{stats.mean === null ? "样本不足" : `均名 ${stats.mean.toFixed(2)}`} · {formatGameCount(stats.games)} 场</span>}
      </li>;
    })}
  </ul>;
}
