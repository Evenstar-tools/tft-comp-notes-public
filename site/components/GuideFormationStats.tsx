import batch from "@/data/guide-placement.json";
import currentPatch from "@/data/current-patch.json";
import { formationComparisonFor, formationSourcePeriod, remainingPlacements, type FormationFamilyReference, type PlacementBatch } from "@/domain/guide-placement";
import { usedPopulation } from "@/domain/team";
import { tierPerformance } from "@/domain/trait-performance";
import type { Team } from "@/domain/types";
import { formatGameCount } from "@/lib/game-count";
import { guideStatsLaunch } from "./GuidePlacement";

const stats = batch as PlacementBatch;
const metaTftPatch: { patch: string; bPatch?: string } = currentPatch.metaTftPatch;
const currentPeriod = {
  patch: metaTftPatch.patch + (metaTftPatch.bPatch ?? ""),
  build: currentPatch.build,
};
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const checkedDate = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Shanghai",
});

export function formationEvidence(team: Team, edition: string) {
  const evidence = formationComparisonFor(stats.formationComparisons ?? [], edition,
    team.pieces.map(piece => piece.unitId), usedPopulation(team.pieces));
  if (!evidence) return;
  const { group, board } = evidence;
  const period = formationSourcePeriod(group, currentPeriod);
  const launch = guideStatsLaunch(edition);
  if (launch) {
    if (period.historical || group.build !== currentPeriod.build ||
        !(Date.parse(group.checkedAt) >= Date.parse(currentPatch.effectiveAt))) return;
    const subset = board.subset;
    const remaining = subset && remainingPlacements(board.sample.placementCounts, subset.sample.placementCounts);
    const comparisonGames = [
      ...group.boards.map(({ sample }) => sample.placementCounts),
      group.coreSummary?.placementCounts,
      remaining,
      remaining ? subset?.sample.placementCounts : undefined,
    ].flatMap(counts => {
      const games = tierPerformance(counts)?.games;
      return games !== undefined && games >= stats.minGames ? [games] : [];
    });
    if (!comparisonGames.length && !currentFormationFamilyReference(board.familyReference)) return;
    return { ...evidence, period, comparisonGames };
  }
  return { ...evidence, period, comparisonGames: undefined };
}

function enoughGames(counts?: number[]) {
  return (tierPerformance(counts)?.games ?? 0) >= stats.minGames;
}

export function currentFormationFamilyReference(sample?: FormationFamilyReference) {
  if (!sample || sample.build !== currentPeriod.build || formationSourcePeriod(sample, currentPeriod).historical ||
      !(Date.parse(sample.checkedAt) >= Date.parse(currentPatch.effectiveAt)) || !enoughGames(sample.placementCounts)) return;
  return sample;
}

export function formationCoreResult(team: Team, edition: string, build?: string) {
  const evidence = formationEvidence(team, edition);
  const core = evidence?.group.coreSummary;
  if (!build || evidence?.group.build !== build || evidence.period.historical || !core) return;
  const result = tierPerformance(core.placementCounts);
  if (result && result.games >= stats.minGames) return { label: core.label, ...result };
}

export function GuideFormationFamilyReference({ sample }: { sample: FormationFamilyReference }) {
  const result = tierPerformance(sample.placementCounts);
  if (!result || result.games < stats.minGames) return null;
  const period = formationSourcePeriod(sample, currentPeriod);
  return <div className="guide-carry-samples">
    <ul><li>
      <div className="carry-sample-head"><strong>{sample.name}</strong><span>均名 <b>{result.mean.toFixed(2)}</b> · {formatGameCount(result.games)} 场</span></div>
      <p>前四 {percent.format(result.top4)} · 登顶 {percent.format(result.win)}</p>
      <div className="carry-source"><a href={sample.url} target="_blank" rel="noreferrer">
        {period.historical && "历史 · "}{period.patch} 阵容榜 · {period.window} · {checkedDate.format(new Date(sample.checkedAt))} 北京时间 ↗
      </a></div>
    </li></ul>
  </div>;
}

type Row = { name: string; counts: number[]; url?: string };

function ComparisonTable({ rows, caption }: { rows: Row[]; caption: string }) {
  return <table className="formation-table">
    <caption>{caption}</caption>
    <thead><tr><th scope="col">筛选</th><th scope="col">场数</th><th scope="col">均名</th><th scope="col">前四</th></tr></thead>
    <tbody>{rows.map(row => {
      const result = tierPerformance(row.counts);
      const enough = result && result.games >= stats.minGames;
      return <tr key={row.name}>
        <th scope="row">{row.url ? <a href={row.url} target="_blank" rel="noreferrer">{row.name} ↗</a> : row.name}</th>
        <td>{formatGameCount(result?.games ?? 0)}</td>
        <td>{enough ? result.mean.toFixed(2) : <span title="样本不足">—</span>}</td>
        <td>{enough ? percent.format(result.top4) : <span title="样本不足">—</span>}</td>
      </tr>;
    })}</tbody>
  </table>;
}

export function GuideFormationStats({ evidence }: { evidence: NonNullable<ReturnType<typeof formationEvidence>> }) {
  const { group, board, period } = evidence;
  const launch = guideStatsLaunch(group.edition);
  const rows = group.boards.map(({ name, sample }) => ({ name, counts: sample.placementCounts, url: sample.url }))
    .filter(row => !launch || enoughGames(row.counts));
  const core = group.coreSummary;
  const coreResult = core && tierPerformance(core.placementCounts);
  const subset = board.subset;
  const remaining = subset && remainingPlacements(board.sample.placementCounts, subset.sample.placementCounts);
  const subsetRows = subset && remaining ? [
    { name: subset.remainder, counts: remaining },
    { name: subset.condition, counts: subset.sample.placementCounts, url: subset.sample.url },
  ].filter(row => !launch || enoughGames(row.counts)) : [];
  if (launch && !rows.length && !subsetRows.length && !enoughGames(core?.placementCounts)) return null;
  return <details className="guide-formation" open>
    <summary>{period.historical && "历史 · "}同条件阵容对照</summary>
    <p>{group.population} 级结算 · {group.condition} · {group.exclusions}</p>
    {core && coreResult && coreResult.games >= stats.minGames && <p>
      <a href={core.url} target="_blank" rel="noreferrer">{core.label} ↗</a> · 恰好九张不同棋子 · 均名 {coreResult.mean.toFixed(2)} · {formatGameCount(coreResult.games)} 场
    </p>}
    {(!launch || rows.length > 0) && <ComparisonTable rows={rows} caption={group.condition} />}
    {!!subsetRows.length && <ComparisonTable caption={board.name + " · 同盘成型对照"} rows={subsetRows} />}
    <small>MetaTFT · {period.patch} · {period.window} · {checkedDate.format(new Date(group.checkedAt))} 北京时间取数</small>
  </details>;
}
