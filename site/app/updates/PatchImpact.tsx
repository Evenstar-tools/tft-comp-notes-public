import { PatchReadingLink } from "@/components/PatchReadingLink";
import type { ImpactComparison, Sample } from "@/domain/patch-impact";
import { beijingDateTime } from "@/lib/beijing-time";

type Row = ImpactComparison & { href: string; title: string };
const percent = (value: number) => (100 * value).toFixed(1) + "%";

function checkpoints(row: Row): [string, Sample | undefined][] {
  const columns: [string, Sample | undefined][] = [["改前", row.before], ["24h", row.first]];
  if (row.third && row.third.at !== row.latest.at) columns.push(["72h", row.third]);
  if (row.latest.at !== row.first.at) columns.push(["最近", row.latest]);
  return columns;
}

export function PatchImpact({ rows, rank }: { rows: Row[]; rank: string }) {
  const columns = checkpoints(rows.find(row => row.third) ?? rows[0]);
  return <section className="patch-impact" id="patch-impact">
    <h3>改动前后</h3>
    <table className="patch-environment-stats">
      <caption>MetaTFT 分组 · {rank} · 单日均名</caption>
      <thead><tr><th scope="col">阵容</th>
        {columns.map(([phase]) => <th scope="col" key={phase}>{phase}</th>)}
      </tr></thead>
      <tbody>{rows.map(row => {
        const cells = new Map(checkpoints(row));
        return <tr key={row.clusterId}>
          <th scope="row"><PatchReadingLink href={row.href}>{row.title}</PatchReadingLink></th>
          {columns.map(([phase]) => <td key={phase}>{cells.get(phase)?.mean.toFixed(2) ?? "—"}</td>)}
        </tr>;
      })}</tbody>
    </table>
    <details>
      <summary>查看场数与前四率</summary>
      {rows.map(row => <table className="patch-environment-stats" key={row.clusterId}>
        <caption>{row.title}</caption>
        <thead><tr><th scope="col">采集时间</th><th scope="col">场数</th><th scope="col">前四</th><th scope="col">登顶</th></tr></thead>
        <tbody>{checkpoints(row).map(([label, sample]) => sample && <tr key={label}>
          <th scope="row"><time dateTime={sample.at}>{beijingDateTime.format(new Date(sample.at))}</time></th>
          <td>{sample.games.toLocaleString("zh-CN")}</td>
          <td>{percent(sample.topFourRate)}</td><td>{percent(sample.winRate)}</td>
        </tr>)}</tbody>
      </table>)}
    </details>
  </section>;
}
