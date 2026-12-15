"use client";

import currentPatch from "@/data/current-patch.json";
import familyData from "@/data/guide-family-stats.json";
import placements from "@/data/guide-placement.json";
import type { Section } from "@/domain/document";
import { familyRosterMatches, guideFamilyRows, recommendationTier, type GuideFamilyBatch, type GuideFamilySmallSample } from "@/domain/guide-family-stats";
import { authoredDirectoryRoute } from "@/domain/reroll-stages";
import { guideBoardName } from "@/domain/guide-reading";
import { currentLaunchGuideFamily } from "@/domain/guide-variant-strip";
import { displayGuideName } from "@/domain/trait-names.mjs";
import type { Team } from "@/domain/types";
import { fixedBoardPlacementDetail, placementEvidenceKind, type PlacementRating } from "@/domain/guide-placement";
import { tierPerformance } from "@/domain/trait-performance";
import { formatGameCount } from "@/lib/game-count";
import { carryEvidence, GuideCarryStats } from "./GuideCarryStats";
import { GuideDistribution, guideDistributionSamples } from "./GuideDistribution";
import { currentFormationFamilyReference, formationEvidence, GuideFormationFamilyReference, GuideFormationStats } from "./GuideFormationStats";
import { guideDetailCorePlacements, guideStatsLaunch, PlacementBadge, PlacementMethod, PlacementRates, rankedOceanBoards, teamPlacement } from "./GuidePlacement";

const views = [["family", "体系战绩"], ["board", "固定终盘"], ["carry", "核心与装备"]] as const;
export type MatchStatsView = typeof views[number][0];
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const fixedPercent = new Intl.NumberFormat("zh-CN", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });

function FamilyStats({ family, rows, rare }: {
  family: GuideFamilyBatch;
  rows: ReturnType<typeof guideFamilyRows>; rare: GuideFamilySmallSample[];
}) {
  if (!rows.length && !rare.length) return <p className="muted">这张棋盘暂无对应的体系战绩。</p>;
  return <div className="guide-carry-samples guide-family-results">
    {family.spansBuilds && <small>采样窗口跨构建</small>}
    {!!rows.length && <ul>{rows.map(({ stat }) => <li key={stat.clusterId}>
      <div className="guide-family-result-head"><strong>{displayGuideName(stat.name)}</strong>
        <a href={stat.url} target="_blank" rel="noreferrer" title={stat.sourceName}>MetaTFT · {family.patch} ↗</a>
      </div>
      <dl className="guide-family-metrics">
        <div><dt>均名</dt><dd>{stat.mean.toFixed(2)}</dd></div>
        <div><dt>前四率</dt><dd>{percent.format(stat.topFourRate)}</dd></div>
        <div><dt>登顶率</dt><dd>{percent.format(stat.winRate)}</dd></div>
        <div><dt>场数</dt><dd>{formatGameCount(stat.games)}</dd></div>
      </dl>
    </li>)}</ul>}
    {rare.map(stat => <p key={stat.clusterId}><a href={stat.url} target="_blank" rel="noreferrer">{displayGuideName(stat.name)} · {formatGameCount(stat.games)} 场
      {stat.games === 1 && stat.mean !== null && Number.isInteger(stat.mean) && stat.mean >= 1 && stat.mean <= 8 ? ` · 第 ${stat.mean} 名` : ""} ↗</a></p>)}
  </div>;
}

function countLabel(groups: { games: number }[]) {
  const samples = groups.filter(sample => sample.games > 0);
  if (!samples.length) return "";
  return samples.length === 1 ? formatGameCount(samples[0].games) + " 场" : samples.length + " 组";
}

function PlacementSummary({ rating, stage = false, label }: { rating: PlacementRating; stage?: boolean; label?: string }) {
  const detail = fixedBoardPlacementDetail(rating);
  return <div className="guide-stat-summary">
    {label && <small className="muted">{label}</small>}
    <PlacementBadge rating={detail} />
    <PlacementRates rating={detail} stage={stage} />
    {rating.detailOnly && rating.sampleNote && <p className="muted">{rating.sampleNote}</p>}
    <details className="guide-stat-method"><summary>样本口径</summary><PlacementMethod rating={rating} /></details>
  </div>;
}

export function GuideFixedMatchSummary({ rating, team, sectionId, edition, showPlacement }: {
  rating: PlacementRating; team: Team; sectionId: string; edition: string; showPlacement: boolean;
}) {
  const detail = fixedBoardPlacementDetail(rating);
  const distribution = tierPerformance(detail.placementCounts);
  const wins = distribution?.games === detail.games ? detail.placementCounts?.[0] : undefined;
  const mean = showPlacement ? detail.mean : undefined;
  const topFour = mean !== undefined ? detail.topFourRate : undefined;
  const winRate = detail.mean !== undefined ? detail.winRate : undefined;
  const smallSample = detail.games < placements.minGames;
  const period = [detail.sourcePeriod && "历史", detail.patch].filter(Boolean).join(" · ");
  return <div className="guide-fixed-match-data">
    <dl className="guide-overview-metrics" data-full={mean !== undefined || undefined}>
      {mean !== undefined && <div><dt>均名</dt><dd>{mean.toFixed(2)}</dd></div>}
      {topFour !== undefined && <div><dt>前四率</dt><dd>{fixedPercent.format(topFour)}</dd></div>}
      <div><dt>{smallSample ? "少量样本" : "样本"}</dt><dd>{formatGameCount(detail.games)} <small>场</small></dd></div>
      {winRate !== undefined && <div><dt>登顶率</dt><dd>{fixedPercent.format(winRate)}{wins !== undefined && <> <small>{formatGameCount(wins)} 场</small></>}</dd></div>}
    </dl>
    <p className="guide-overview-source guide-fixed-match-source">
      <span>{period}</span>
      <a href={detail.url} target="_blank" rel="noreferrer" title={detail.sampleScope}>MetaTFT 筛选 ↗</a>
    </p>
    <GuideDistribution team={team} sectionId={sectionId} ratings={[detail]} edition={edition} heroGuide={false} view="board" />
  </div>;
}

type MatchEvidenceInput = {
  family?: GuideFamilyBatch;
  team: Team; teams: Team[]; section: Section; edition: string; augmentName?: string; heroGuide: boolean;
  familyRows: ReturnType<typeof guideFamilyRows>; overviewClusterId?: string | number; includeDetailOnly?: boolean;
};

export function guideMatchEvidence({ family = familyData as GuideFamilyBatch, team, teams, section, edition, augmentName, heroGuide, familyRows,
  overviewClusterId, includeDetailOnly }: MatchEvidenceInput) {
  const launch = guideStatsLaunch(edition);
  const matchingFamily = !launch || currentLaunchGuideFamily(family, edition, currentPatch);
  const rareRows = family.seasonId === edition && matchingFamily
    ? family.smallSamples?.filter(stat => stat.sectionId === section.id && !stat.trendOnly &&
      (launch ? recommendationTier(stat) !== "review" && stat.games >= placements.minGames : stat.games > 0)) ?? [] : [];
  function evidenceFor(board: Team) {
    const fixedStatsOnly = section.reroll?.stages.some(stage => stage.teamId === board.id && stage.ownEvidenceOnly);
    const overviewCluster = board.id === team.id ? overviewClusterId : undefined;
    const rating = teamPlacement(board, section, heroGuide ? "augment" : "fixed");
    const unrestricted = heroGuide ? teamPlacement(board, section, "fixed") : undefined;
    const boardRatings = [unrestricted, rating].filter((sample): sample is PlacementRating => !!sample?.games);
    const related = !heroGuide && !fixedStatsOnly ? [
      ...(includeDetailOnly ? guideDetailCorePlacements(section, board, edition) : []),
      teamPlacement(board, section, "lineup"), teamPlacement(board, section, "core"),
    ]
      .filter((sample): sample is PlacementRating => !!sample?.games && !sample.systemSample) : [];
    const carry = fixedStatsOnly ? { rows: [], builds: [] } : carryEvidence(edition, section.id, board, augmentName);
    const rows = matchingFamily && !fixedStatsOnly
      ? familyRows.filter(row => row.stat.clusterId !== overviewCluster &&
        row.boards.some(entry => entry.id === board.id) && familyRosterMatches(row.stat, board)) : [];
    const rare = fixedStatsOnly ? [] : rareRows.filter(stat => (stat.teamId ?? teams[0]?.id) === board.id && familyRosterMatches(stat, board));
    const formation = !heroGuide && !fixedStatsOnly && !board.publishedRosterNeedsReview ? formationEvidence(board, edition) : undefined;
    const candidateReference = overviewCluster === undefined && !rows.length && !rare.length ? formation?.board.familyReference : undefined;
    const reference = launch ? currentFormationFamilyReference(candidateReference) : candidateReference;
    function distributionGroups(view: "board" | "carry") {
      if (!launch && !authoredDirectoryRoute(section, board.id)?.preferCoreComparison) return [];
      return guideDistributionSamples({ team: board, sectionId: section.id, edition, heroGuide, view }).options
        .map(option => ({ games: option.counts.reduce((sum, count) => sum + count, 0) }));
    }
    const formationGroups = !formation ? [] : launch ? (formation.comparisonGames ?? []).map(games => ({ games }))
      : [{ games: formation.board.sample.placementCounts.reduce((n, count) => n + count, 0) }];
    const carryGroups = [...related, ...carry.rows, ...carry.builds];
    const groups = {
      board: boardRatings.length ? boardRatings : formationGroups.length ? formationGroups : distributionGroups("board"),
      carry: fixedStatsOnly || carryGroups.length ? carryGroups : distributionGroups("carry"),
      family: reference ? [{ games: reference.placementCounts.reduce((n, count) => n + count, 0) }]
        : [...rows.map(row => row.stat), ...rare],
    };
    return { rating, boardRatings, related, carry, rows, rare, groups, formation, reference };
  }
  const selected = evidenceFor(team);
  const populatedViews = views.filter(([value]) => selected.groups[value].some(sample => sample.games > 0));
  return { family, evidenceFor, selected, populatedViews, launch };
}

export function GuideMatchStats({ id, stage, team, teams, section, edition, heroGuide, evidence, view, onSelectView, onPickTeam }: {
  id: string; stage: boolean; team: Team; teams: Team[];
  section: Section; edition: string; heroGuide: boolean; view?: MatchStatsView;
  evidence: ReturnType<typeof guideMatchEvidence>;
  onSelectView: (view: MatchStatsView) => void;
  onPickTeam: (team: Team, view: MatchStatsView) => void;
}) {
  const { evidenceFor, selected: { boardRatings, related, carry, rows, rare, groups, formation, reference }, populatedViews, launch } = evidence;
  const leadingBoardRating = boardRatings[0];
  if (launch && !populatedViews.length) return null;
  const viewLabel = (value: MatchStatsView, sample?: PlacementRating) => {
    if (value === "board" && heroGuide && (!sample || placementEvidenceKind(sample) === "augment")) {
      return sample?.referencesAugment ? "同装样本" : "强化样本";
    }
    return views.find(([key]) => key === value)?.[1];
  };
  const visibleViews = populatedViews.length > 0 ? populatedViews : views;
  const order = related.some(sample => sample.detailOnly) || authoredDirectoryRoute(section, team.id)?.preferCoreComparison
    ? ["carry", "board", "family"] as const : ["family", "board", "carry"] as const;
  const preferredView = view ?? order.find(type => groups[type].some(sample => sample.games > 0)) ?? "board";
  const activeView = visibleViews.some(([value]) => value === preferredView) ? preferredView : visibleViews[0][0];
  const scopeNote = activeView === "family"
    ? (heroGuide ? "该英雄强化体系的整体结算样本。" : "该体系在各结算人口的整体样本。")
    : activeView === "carry"
      ? "按棋子、星级或装备筛选，各组场数可能重叠。"
      : heroGuide && viewLabel("board", leadingBoardRating) !== "固定终盘"
        ? (leadingBoardRating?.referencesAugment ? "按主 C 的星级和实际出装筛选，未校验英雄强化。" : "携带该英雄强化的对应阵容结算样本。")
        : "按当前棋盘固定终盘名单与人口匹配的结算样本。";
  const oceanBoards = activeView === "board" ? rankedOceanBoards(teams, section) : undefined;
  const available = oceanBoards ? oceanBoards.flatMap(({ board, sample }) => {
    if (board.id === team.id || !sample?.games) return [];
    const count = formatGameCount(sample.games) + " 场";
    return [{ board, view: "board" as const, label: sample.mean === undefined ? count : sample.mean.toFixed(2) + " · " + count, rating: sample }];
  }) : !groups[activeView].some(sample => sample.games > 0)
    ? teams.filter(board => board.id !== team.id).flatMap(board => {
        const { groups: other, boardRatings: otherRatings } = evidenceFor(board);
        const nextView = [activeView, ...views.map(([type]) => type)].find(type => other[type].some(sample => sample.games > 0));
        return nextView ? [{ board, view: nextView, label: countLabel(other[nextView]), rating: otherRatings[0] }] : [];
      }) : [];
  const alternatives = !!available.length && <div className="guide-stat-alternatives">
    <h4>{oceanBoards ? "其他终盘样本" : "其他棋盘"}</h4>
    <ul>{available.map(next => <li key={next.board.id}>
      <button type="button" onClick={() => onPickTeam(next.board, next.view)}>
        <span>{guideBoardName(next.board)}</span><small>{!oceanBoards && <>{viewLabel(next.view, next.rating)} · </>}{next.label}</small>
      </button>
    </li>)}</ul>
  </div>;
  if (stage && !Object.values(groups).some(samples => samples.some(sample => sample.games > 0))) {
    return <details id={id} className="guide-match-stats guide-stage-stats">
      <summary>对局数据</summary>
      <div className="guide-stat-body">
        <p className="muted">当前盘暂无结算样本。</p>
        <GuideDistribution team={team} sectionId={section.id} edition={edition} heroGuide={heroGuide} view="board" />
        {alternatives}
      </div>
    </details>;
  }
  return <section id={id} className="guide-match-stats" aria-label="阵容战绩">
    <div className="guide-stat-switch" role="group" aria-label="战绩范围">
      {visibleViews.map(([value]) => {
        const total = value === "board" && boardRatings.length ? "" : countLabel(groups[value]);
        return <button key={value} type="button" aria-pressed={activeView === value} onClick={() => onSelectView(value)}>
          <span>{viewLabel(value, leadingBoardRating)}</span>
          {total && <small>{total}</small>}
        </button>;
      })}
      <details className="guide-stat-scope-hint">
        <summary>口径 ?</summary>
        <p>{scopeNote}</p>
      </details>
    </div>
    <div className="guide-stat-body">
      {activeView === "board" && <>
        {boardRatings.length ? boardRatings.map(sample => <PlacementSummary key={sample.url} rating={sample} stage={stage}
          label={boardRatings.length > 1 && placementEvidenceKind(sample) === "augment" ? viewLabel("board", sample) : undefined} />)
          : !launch && (!formation || formation.period.historical) && <p className="muted">{heroGuide ? "本盘暂无强化样本。"
            : formation ? "本盘暂无当前补丁的固定终盘样本。" : "本盘暂无固定名单样本。"}</p>}
        {formation && <GuideFormationStats evidence={formation} />}
        <GuideDistribution team={team} sectionId={section.id} ratings={boardRatings} edition={edition} heroGuide={heroGuide} view="board" />
      </>}
      {activeView === "carry" && <>
        {related.map(sample => <PlacementSummary key={sample.url} rating={sample} />)}
        {(carry.rows.length > 0 || carry.builds.length > 0 || !launch && !related.length) && <GuideCarryStats {...carry} />}
        <GuideDistribution team={team} sectionId={section.id} ratings={related} edition={edition} heroGuide={heroGuide} view="carry" />
      </>}
      {activeView === "family" && (reference ? <GuideFormationFamilyReference sample={reference} /> : <FamilyStats family={evidence.family} rows={rows} rare={rare} />)}
      {alternatives}
    </div>
  </section>;
}
