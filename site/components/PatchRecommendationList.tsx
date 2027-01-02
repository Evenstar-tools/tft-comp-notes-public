import { itemMap } from "@/data";
import { GameIconImage } from "./GameIconImage";
import { ItemIcon } from "./ItemIcon";
import { Suspense, useId, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { CircleHelp, Star } from "lucide-react";
import { guideLink, repeatsFormationLabel } from "@/domain/guide-reading";
import { guideConditionName, guideConditionsAnchor, type GuideCondition } from "@/domain/guide-equipment-conditions";
import { priorityTopFourRate } from "@/domain/recommendation-priority";
import { readerRecommendationLayout, recommendationModes, recommendationPriorGames, recommendationConfidenceGames, recommendationWeights, dataTierCutoffs, homeRecommendationCutoff, homeRecommendationMinGames, homeDefaultVisible, type RecommendationMode, type DataRecommendationMode, filterRecommendationTier, recommendationGroupAllowsGuide, formatRecommendationMean, recommendationGroups, recommendationTierGroup, type GuideFamilyBatch, type HomeRecommendationRating, type RecommendationGroup, type RecommendationStrengthTier as RecommendationTier, type RecommendationTierGroup } from "@/domain/guide-family-stats";
import type { Team, Unit } from "@/domain/types";
import { beijingDateTime } from "@/lib/beijing-time";
import { homeGuideReturn } from "@/lib/home-position";
import { formatGameCount } from "@/lib/game-count";
import { overviewMeanLabel, type compTiers } from "@/domain/comp-overview";
import { homeCohortLabel, rankFromUrl } from "@/domain/rank-scope.mjs";
import type { GuideFeature } from "@/domain/guide-placement";
import { GuideFeatureBadges } from "./GuideFeatureBadges";
import { TrendBadge, riseDescription } from "./TrendBadge";
import type { CompRise } from "@/domain/comp-trends";
import { GuideConditionIcon } from "./GuideEquipmentConditions";
import { RecommendationSort, SortHandle } from "./RecommendationSort";
import { OwnerInlineEdit } from "./OwnerPageEditor";

const RecommendationTierEdit = dynamic(() => import("./RecommendationTierEdit").then(module => module.RecommendationTierEdit));

export type RecommendationCard = {
  group: RecommendationGroup;
  isHeroAugment?: boolean;
  tier?: RecommendationTier;
  editorTier?: { automatic?: RecommendationTier; selected?: RecommendationTier };
  dataMode?: DataRecommendationMode;
  dataOrder?: number;
  overviewTier?: typeof compTiers[number];
  features?: GuideFeature[];
  rise?: CompRise;
  rating: HomeRecommendationRating;
  team: Team;
  title: string;
  sourceLabel?: string;
  opening: string;
  coreMean?: boolean | "approved";
  timing?: string;
  upgrade?: string;
  avatars: { unit: Unit; role?: "主C" | "主坦" | "副C"; context?: { label: string; title: string } }[];
  entryTeamId?: string;
  stages: { team: Team; label: string }[];
  conditions?: GuideCondition[];
  strategy?: string;
  hit?: string;
};

function RecommendationTierMark({ tier, id, glyphId, defineGlyph, automatic }: { automatic?: boolean; tier: RecommendationTier; id: string; glyphId: string; defineGlyph: boolean }) {
  const isOP = tier === "OP";
  const hasSign = !isOP && tier.length === 2;
  const width = isOP ? 58 : hasSign ? 44 : 34;
  const height = 38;
  const svgProps = { id, className: "home-patch-tier-mark", "data-tier": tier, width, height, viewBox: `0 0 ${width} ${height}`,
    role: "img", "aria-label": (automatic ? "数据评级 " : "强度评级 ") + tier };
  if (!defineGlyph) return <svg {...svgProps}><use href={"#" + glyphId} /></svg>;

  const gradientId = glyphId + "-fill";
  const fontSize = isOP ? 28 : 33;
  const baseY = isOP ? 30 : 32;
  const letter = hasSign ? tier[0] : tier;
  const rawSign = hasSign ? tier[1] : "";
  const signChar = rawSign === "-" ? "–" : rawSign;
  const signX = letter === "A" ? 25 : 20;
  const signY = rawSign === "+" ? 17 : 18;

  const fillProps = {
    fill: `url(#${gradientId})`,
    stroke: "var(--tier-edge)",
    strokeWidth: 0.55,
    paintOrder: "stroke fill" as const,
  };

  return <svg {...svgProps}>
    <defs>
      {isOP ? <linearGradient id={gradientId} x1="0%" x2="100%" y1="0%" y2="100%">
        <stop offset="0%" stopColor="var(--tier-prism-blue)" />
        <stop offset="28%" stopColor="var(--tier-prism-violet)" />
        <stop offset="56%" stopColor="var(--tier-prism-pink)" />
        <stop offset="80%" stopColor="var(--tier-prism-gold)" />
        <stop offset="100%" stopColor="var(--tier-prism-green)" />
      </linearGradient> : <linearGradient id={gradientId} x1="0%" x2="0%" y1="0%" y2="100%">
        <stop offset="0%" stopColor="var(--tier-metal-light)" />
        <stop offset="50%" stopColor="var(--tier-metal)" />
        <stop offset="100%" stopColor="var(--tier-metal-shade)" />
      </linearGradient>}
    </defs>
    <g id={glyphId} aria-hidden="true">
      {!hasSign ? (
        <text x={1} y={baseY} fontSize={fontSize} letterSpacing={isOP ? -1.2 : undefined} {...fillProps}>{letter}</text>
      ) : <>
        <text x={1} y={baseY} fontSize={fontSize} {...fillProps}>{letter}</text>
        <text x={signX} y={signY} fontSize={18} {...fillProps}>{signChar}</text>
      </>}
      {isOP && <path className="home-patch-tier-star" d="M50 4.5 L51.1 8 L54.6 9.1 L51.1 10.2 L50 13.7 L48.9 10.2 L45.4 9.1 L48.9 8 Z"
        fill={`url(#${gradientId})`} />}
    </g>
  </svg>;
}

type RecommendationStats = Pick<GuideFamilyBatch, "patch" | "queue" | "days" | "statsUrl" | "updatedAt" | "spansBuilds">;

function openSample(dialog: HTMLDialogElement | null) {
  if (dialog && !dialog.open) dialog.showModal();
}

function formatRate(rate?: number | null) {
  return rate != null && Number.isFinite(rate) && rate >= 0 && rate <= 1 ? (rate * 100).toFixed(1) + "%" : undefined;
}

// Keep the summary and accessible tooltip in the HTML. Only mount the selected
// dialog, using the very same snapshot as the card (no second network request).
export function RecommendationSample({ card, stats, labelId, open, onToggle }: {
  card: RecommendationCard;
  stats?: RecommendationStats;
  labelId: string;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const { rating, title, tier, overviewTier, features, coreMean } = card;
  if (rating.mean === undefined) return null;
  const ratingId = labelId + "-mean";
  const value = card.dataMode === "top4" ? (rating.topFourRate ?? 0.5) - 0.5 :
    card.dataMode === "win" ? (rating.winRate ?? 0.125) - 0.125 : 4.5 - rating.mean;
  const tone = value > 0 ? "strong" : value < 0 ? "weak" : "middle";
  const mean = overviewTier ? overviewMeanLabel({ mean: rating.mean }) : formatRecommendationMean(rating.mean);
  const topFour = formatRate(rating.topFourRate), winRate = formatRate(rating.winRate);
  const meanLabel = features?.length || coreMean === "approved" ? "体系均名" : coreMean ? "核心均名" : "均名";
  const smallSample = rating.games < recommendationConfidenceGames;
  const gamesLabel = formatGameCount(rating.games) + " 场";
  const sample = [(coreMean ? meanLabel : "平均排名") + " " + mean, topFour && "前四 " + topFour, winRate && "夺冠率 " + winRate,
    smallSample && "少样本", gamesLabel,
    !coreMean && stats && `${stats.queue} ${stats.patch} · 体系样本`, rating.sampleScope,
  ].filter(Boolean).join(" · ");
  const observed = rating.date || (!coreMean && stats?.updatedAt && beijingDateTime.format(new Date(stats.updatedAt)));
  const highlight = card.dataMode === "top4" ? topFour : card.dataMode === "win" ? winRate : undefined;
  return <>
    <button type="button" id={ratingId} className={"home-patch-mean guide-placement " + tone}
      aria-haspopup="dialog" onClick={() => onToggle(true)}
      title={sample} aria-label={sample}>
      <span className="home-patch-mean-row"><span className="home-patch-mean-label">{highlight ? card.dataMode === "top4" ? "前四" : "登顶" : meanLabel}</span> <b>{highlight ?? mean}</b></span>
      <span className="home-sample-link">{smallSample && <small>少样本</small>}{gamesLabel} ›</span>
    </button>
    {open && <dialog ref={openSample} onClose={() => onToggle(false)} className="home-sample-detail" aria-labelledby={labelId + "-sample-title"}>
      <header><h3 id={labelId + "-sample-title"}>{title}</h3>
        <form method="dialog"><button type="submit">关闭</button></form>
      </header>
      <p><b>{meanLabel} {mean}</b> · {gamesLabel}{smallSample && " · 少样本"}</p>
      {(topFour || winRate) && <p>{topFour && "前四 " + topFour}{topFour && winRate && " · "}
        {winRate && <span className="home-patch-win-rate">夺冠率 <b>{winRate}</b></span>}</p>}
      <p>{coreMean === "approved" ? "核定核心" : coreMean ? "核心样本" : "体系样本"}
        {observed && " · " + observed}</p>
      {rating.sampleScope && <p>{rating.sampleScope}</p>}
      {features?.map(feature => <p key={feature.name}><GuideFeatureBadges features={[feature]} tooltip={false} /> · {feature.holderName ? "由" + feature.holderName + "携带" : "未限定持有人"} · {formatGameCount(feature.games)} 场 · 登顶 {(feature.winRate * 100).toFixed(1)}%</p>)}
      {card.rise && <p>{riseDescription(card.rise)}</p>}
      {(tier || overviewTier) && <p>
        {tier && <>{card.dataMode ? "数据评级" : "站主评级"} <b>{tier}</b></>}
        {tier && overviewTier && " · "}
        {overviewTier && <>梯队 <b>{overviewTier.label}</b></>}
      </p>}
      {rating.sampleNote && <details><summary>统计细节</summary><p>{rating.sampleNote}</p></details>}
    </dialog>}
  </>;
}

function RecommendationModes({ mode, change }: { mode: RecommendationMode; change: (mode: RecommendationMode) => void }) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  return <div className="home-rec-controls">
    <div role="group" aria-label="推荐方式" className="home-rec-modes">
      {recommendationModes.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === mode}
        onClick={() => { if (id !== mode) change(id); }}>{label}</button>)}
    </div>
    <button type="button" className="home-rec-info" aria-label="推荐规则" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <CircleHelp size={16} aria-hidden />
    </button>
    {open && <dialog ref={openSample} onClose={() => setOpen(false)} className="home-sample-detail" aria-labelledby={titleId}>
      <header><h3 id={titleId}>推荐规则</h3><form method="dialog"><button type="submit">关闭</button></form></header>
      <p>自动推荐须满 {homeRecommendationMinGames} 场、均名不高于 {homeRecommendationCutoff.toFixed(2)}，最多选 {homeDefaultVisible} 套。十级局计入全人口战绩，按打法分组。</p>
      <p><b>综合推荐</b> 前四率达到 {priorityTopFourRate * 100}% 的阵容，排序时额外加分，评级不变。不足 {recommendationConfidenceGames.toLocaleString("zh-CN")} 场额外降权。</p>
      <p><b>稳前四</b> 优先前四率，<b>冲第一</b> 优先登顶率。切换不改变综合评级和实测值。</p>
      <p>站主补荐只在<b>综合推荐</b>中显示，不占自动名额。重复阵容按站主选盘、顺序和评级展示。撤下的棋盘不参加推荐。</p>
      <details><summary>评分细节</summary>
        <p>评级按均名 {recommendationWeights.mean * 100}%、前四率 {recommendationWeights.top4 * 100}%、登顶率 {recommendationWeights.win * 100}% 计算。</p>
        <p>均名每优于 4.50 一名加 {recommendationWeights.mean} 分，前四率每高于 50% 一个百分点加 {(recommendationWeights.top4 * 4 / 100).toFixed(3)} 分，登顶率每高于 12.5% 一个百分点加 {(recommendationWeights.win * 8 / 100).toFixed(3)} 分。低于基准相应扣分。</p>
        <p>达到 {priorityTopFourRate * 100}% 后，综合排序额外计入前四率超过 50% 的部分，每个百分点加 {((recommendationWeights.mean - recommendationWeights.top4) * 4 / 100).toFixed(3)} 分，同样按场次折算。</p>
        <p>各模式得分乘以场次 ÷（场次 + {recommendationPriorGames}）。不足 {recommendationConfidenceGames.toLocaleString("zh-CN")} 场时，正分再乘以 √（场次 ÷ {recommendationConfidenceGames}）。</p>
        <p>综合分达到 {Object.values(dataTierCutoffs).map(value => value.toFixed(2)).join("、")} 依次评 S、A+、A，其余评 B。</p>
      </details>
    </dialog>}
  </div>;
}

export function PatchRecommendationList({ useReaderLayout, stats, cohort, cards, home, mode, onModeChange, previousBuild, onEdit, onEditCopy, onEditTier, renderCopyEditor, onAddFeatured, addFeaturedLabel, onReorder: reorder, selectedEntry, initialTierGroup, tierFilter }: {
  useReaderLayout?: boolean;
  stats?: RecommendationStats;
  cohort?: Parameters<typeof homeCohortLabel>[0];
  cards: RecommendationCard[];
  home: string;
  mode?: RecommendationMode;
  onModeChange?: (mode: RecommendationMode) => void;
  previousBuild?: boolean;
  onEdit?: (sectionId: string, teamId: string) => void;
  onEditCopy?: (sectionId: string, teamId: string) => void;
  onEditTier?: (sectionId: string, teamId: string, tier?: RecommendationTier) => void;
  renderCopyEditor?: (card: RecommendationCard) => ReactNode;
  onAddFeatured?: () => void;
  addFeaturedLabel?: string;
  onReorder?: (from: string, to: string | undefined, group?: RecommendationGroup, after?: boolean) => boolean | void;
  selectedEntry?: string;
  initialTierGroup?: RecommendationTierGroup;
  tierFilter?: ReturnType<typeof filterRecommendationTier<RecommendationCard>> & { change: (value?: RecommendationTierGroup) => void };
}) {
  const listId = useId();
  const [sampleId, setSampleId] = useState<string>();
  const [localTier, changeTier] = useState<RecommendationTierGroup | undefined>(initialTierGroup);
  const setSelectedTierGroup = tierFilter?.change ?? changeTier;
  const { buckets: tierGroups, value: activeTierGroup, visible: visibleCards } =
    tierFilter ?? filterRecommendationTier(cards, localTier);
  if (!cards.length && !activeTierGroup && !onAddFeatured && !onModeChange) return null;
  const layout = useReaderLayout && mode === "auto" && !previousBuild && !onEdit && !onEditCopy && !reorder && !onEditTier
    ? readerRecommendationLayout(visibleCards) : undefined;
  const groups = layout?.groups ?? recommendationGroups.map(group => ({
    ...group, entries: visibleCards.filter(card => card.group === group.id),
  })).filter(group => group.entries.length > 0 || reorder || (group.id === "featured" && onAddFeatured && !activeTierGroup));
  const tierSources = new Map<RecommendationTier, RecommendationCard>();
  for (const card of visibleCards) {
    if (card === layout?.alternate) continue;
    if (card.tier && !tierSources.has(card.tier)) tierSources.set(card.tier, card);
  }
  const jumpGroups = groups.filter(group => group.entries.length > 0);
  const showJumps = jumpGroups.length > 1 || jumpGroups[0]?.id === "featured";
  const showTierFilter = tierGroups.length > 0;
  const showMeta = !!mode || showJumps || showTierFilter || Boolean(previousBuild && stats);
  const sampleScope = stats && homeCohortLabel(cohort, stats);
  const updatedSample = stats?.updatedAt && <p className="home-patch-sample">
    {previousBuild ? <>上一版参考 · {stats.queue} {stats.patch} · </> : "体系更新 "}
    <time dateTime={stats.updatedAt} title="北京时间" data-sample-rank={rankFromUrl(stats.statsUrl)}
      data-sample-days={stats.days}>{beijingDateTime.format(new Date(stats.updatedAt))}</time>
    {sampleScope && " · " + sampleScope}
    {stats.spansBuilds && " · 采样窗口跨热补"}
  </p>;

  return <div className="home-patch-recommendations" data-reader={!onEditTier && !onEdit && !onEditCopy && !reorder || undefined}>
    {showMeta && <div className="home-patch-meta">
      {mode && (onModeChange ? <RecommendationModes mode={mode} change={next => { setSampleId(undefined); onModeChange(next); }} />
        : !previousBuild && <span className="home-rec-fallback">本版样本不足</span>)}
      {showTierFilter && <div className="home-patch-tier-filter" role="group" aria-label="按评级筛选推荐阵容">
        <span className="home-patch-tier-filter-label">评级</span>
        <button type="button" aria-pressed={!activeTierGroup} onClick={() => setSelectedTierGroup(undefined)}>全部</button>
        {tierGroups.map(bucket => <button key={bucket} type="button" data-tier={bucket}
          aria-label={"仅看 " + bucket + " 级"} aria-pressed={activeTierGroup === bucket}
          onClick={() => setSelectedTierGroup(activeTierGroup === bucket ? undefined : bucket)}>
          <span>{bucket}</span>
        </button>)}
      </div>}
      {updatedSample}
      {showJumps && <select className="home-jump-select" aria-label="跳到推荐分组" value="" onChange={event => {
        const target = document.getElementById(event.target.value);
        if (!target) return;
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView();
      }}>
        <option value="" disabled>跳转分组</option>
        {jumpGroups.map(({ id, label }) => <option key={id} value={"home-patch-" + id}>{label}</option>)}
      </select>}
      {showJumps && <nav className="home-patch-jumps" aria-label="跳到推荐分组">
        {jumpGroups.map(({ id, label }) => <a key={id} href={"#home-patch-" + id}>{!layout && id === "reroll" ? "赌狗" : label}</a>)}
      </nav>}
    </div>}
    <RecommendationSort className="home-patch-groups" move={reorder} canDrop={(teamId, group) =>
      recommendationGroupAllowsGuide(group, Boolean(cards.find(card => card.team.id === teamId)?.isHeroAugment))}>
    {groups.map(({ id: group, label, entries }, groupIndex) => {
      const heading = "home-patch-" + group;
      return <section key={group} className="home-patch-group" aria-labelledby={heading} data-sort-group={reorder ? group : undefined}>
        <div className="home-patch-group-head" data-sort-end={reorder ? true : undefined}>
          <h2 id={heading}>{label}</h2>
          {!showMeta && jumpGroups[0]?.id === group && updatedSample}
          {group === "featured" && onAddFeatured && <button type="button" className="owner-add-featured" onClick={onAddFeatured}>
            <span aria-hidden="true">+</span> {addFeaturedLabel ?? "添加推荐阵容"}
          </button>}
        </div>
        {entries.length === 0 && reorder && group !== "featured" && <button className="recommendation-empty-drop" type="button"
          data-sort-end>拖入阵容</button>}
        {entries.length > 0 && <div className="home-patch-cards" data-sort-list={reorder ? true : undefined}>
          {entries.map((card, cardIndex) => {
            const { tier, overviewTier, rating, team, title, opening, timing, upgrade, avatars, entryTeamId, stages, conditions, strategy, hit } = card;
            const carry = avatars.find(avatar => avatar.role === "主C")?.unit;
            const loadout = carry && team.pieces.find(piece => piece.unitId === carry.id)?.items
              .flatMap(id => itemMap.get(id) ?? []);
            const priorityAvatars = jumpGroups[0]?.id === group && cardIndex === 0;
            const copyEditor = renderCopyEditor?.(card);
            const edit = onEditCopy ?? onEdit;
            const cardId = "patch-" + rating.sectionId + "-" + team.id;
            const id = "guide-card-" + cardId;
            const labelId = `${listId}-${groupIndex}-${cardIndex}`;
            const tierMark = tier && <RecommendationTierMark id={labelId + "-tier"} tier={tier} automatic={!!card.dataMode}
              glyphId={listId + "-" + tier} defineGlyph={tierSources.get(tier) === card} />;
            const back = homeGuideReturn(home, cardId, team.id);
            const href = guideLink(rating.sectionId, entryTeamId ?? team.id, back);
            const alternate = card === layout?.primary ? layout.alternate : undefined;
            const note = timing === "" || upgrade === "" ? "" : opening;
            const hasAdvice = Boolean(timing || upgrade) && !copyEditor;
            const pending = team.pilotApplied && team.publishedRosterNeedsReview;
            const ratingId = pending || rating.mean === undefined ? undefined : labelId + "-mean";
            const shownStrategy = (layout && group !== card.group) || repeatsFormationLabel(label, strategy) ? undefined : strategy;
            return <article key={id} id={id} className="home-patch-card" data-tier={tier} data-sort-id={reorder ? team.id : undefined}
              data-sort-title={reorder ? title : undefined} data-owner-editing={!!edit || undefined} data-owner-rating={!!onEditTier || undefined}
              data-owner-selected={!!copyEditor || !!edit && selectedEntry === rating.sectionId + ":" + team.id || undefined}>
              <a href={href} data-home-board={team.id} className="home-patch-card-link"
                aria-labelledby={labelId + "-title"} aria-describedby={[labelId + "-roles", shownStrategy && labelId + "-strategy",
                  !!loadout?.length && !edit && labelId + "-carry", (hasAdvice || !copyEditor && note) && labelId + "-note", ratingId, tier && labelId + "-tier"].filter(Boolean).join(" ")}>
                {!pending && !onEditTier && tierMark}
                <div className="home-patch-avatars" id={labelId + "-roles"}>
                  {avatars.map(({ unit, role, context }) => <span key={unit.id} className="home-patch-avatar" data-core={role}>
                    <GameIconImage compact defer={group !== jumpGroups[0]?.id || cardIndex >= 6} className={"cost-" + unit.cost} src={unit.image} alt="" title={unit.name}
                      width={32} height={32} decoding="async" loading={priorityAvatars ? "eager" : "lazy"} fetchPriority={priorityAvatars ? "high" : undefined} />
                    {role && <small><span className="sr-only">{unit.name} </span>{role}
                      {context && <span className="home-patch-avatar-context" title={context.title}> · {context.label}</span>}
                    </small>}
                  </span>)}
                </div>
                {card.dataMode && rating.mean !== undefined && <div className="home-rec-comparison" aria-hidden="true">
                  {card.dataMode !== "auto" && <span>均名 <b>{formatRecommendationMean(rating.mean)}</b></span>}
                  {card.dataMode !== "top4" && <span>前四 <b>{formatRate(rating.topFourRate)}</b></span>}
                  {card.dataMode !== "win" && <span>登顶 <b>{formatRate(rating.winRate)}</b></span>}
                </div>}
                <div className="home-patch-card-copy">
                  <div className="home-patch-title">
                    <h3 id={labelId + "-title"}>{title}</h3>
                    {!pending && card.rise && <TrendBadge rise={card.rise} />}
                    {shownStrategy && <span id={labelId + "-strategy"} className="home-patch-strategy">{shownStrategy}</span>}
                    {pending && <span className="home-patch-strategy">{team.pilotApplied?.summary ?? "战绩待更新"}</span>}
                    {!pending && overviewTier && !ratingId && <span className="home-patch-strategy" data-overview-tier={overviewTier.id}>{overviewTier.label}</span>}
                  </div>
                  {carry && !!loadout?.length && !edit && <div className="rec-loadout" id={labelId + "-carry"} aria-label={carry.name + "出装 " + loadout.map(item => item.name).join("、")} role="group">
                    {loadout.map((item, i) => <span key={i} title={item.name}><ItemIcon item={item} size={32} defer /></span>)}
                    <small>{carry.name}出装</small>
                  </div>}
                  {hasAdvice ? <dl id={labelId + "-note"} className="home-patch-advice">
                    {timing && <><dt>开局</dt><dd className="home-timing">{timing}</dd></>}
                    {upgrade && <><dt>节奏</dt><dd className="home-upgrade">{upgrade}</dd></>}
                  </dl> : !copyEditor && note && <p className="home-opening" id={labelId + "-note"}>{note}</p>}
                  {hit && <p className="home-patch-hit">{hit}</p>}
                </div>
              </a>
              {ratingId && <RecommendationSample card={card} stats={stats} labelId={labelId}
                open={sampleId === id} onToggle={open => setSampleId(open ? id : undefined)} />}
              {onEditTier && <Suspense fallback={tierMark}>
                <RecommendationTierEdit title={title} tier={card.editorTier ? card.editorTier.selected : tier}
                  resetLabel={card.editorTier && (card.editorTier.automatic ? "自动（" + card.editorTier.automatic + "）" : "自动")} onChange={next => {
                  if (activeTierGroup && recommendationTierGroup(next) !== activeTierGroup) setSelectedTierGroup(undefined);
                  onEditTier(rating.sectionId, team.id, next);
                }}>{tierMark ?? <Star size={16} aria-hidden />}</RecommendationTierEdit>
              </Suspense>}
              {edit && (!card.sourceLabel || !copyEditor) && <div className="owner-home-card-action">
                {card.sourceLabel && onEdit && onEditCopy && <button type="button" className="owner-place-card"
                  aria-label={"调整" + title + "的推荐"} onClick={() => onEdit(rating.sectionId,team.id)}>调整推荐</button>}
                <OwnerInlineEdit label={onEditCopy ? "编辑" + title + "的卡片文案" : "调整" + title + "的推荐"}
                  caption={card.sourceLabel && onEditCopy ? "文案" : undefined} onClick={() => edit(rating.sectionId, team.id)} />
                {reorder && <SortHandle title={title} />}</div>}
              {card.sourceLabel && <small className="workspace-source">{card.sourceLabel}</small>}
              {copyEditor}
              {!!conditions?.length && <div className="guide-featured-conditions home-patch-conditions" aria-label="定阵条件">
                <span>定阵条件</span>
                {conditions.map(condition => <a key={condition.id + ":" + (condition.recipient?.id ?? "")}
                  href={guideLink(rating.sectionId, team.id, back) + "#" + guideConditionsAnchor} data-home-board={team.id}>
                  <GuideConditionIcon condition={condition} size={20} />{guideConditionName(condition)}
                </a>)}
              </div>}
              {(stages.length > 0 || alternate) && <nav className="home-patch-steps" aria-label={title + "的运营阶段"}>
                {stages.map(({ team: board, label }) => <a key={board.id} data-home-board={board.id}
                  href={guideLink(rating.sectionId, board.id, homeGuideReturn(home, cardId, board.id))}>{label}</a>)}
                {alternate && <a data-home-board={alternate.team.id}
                  href={guideLink(alternate.rating.sectionId, alternate.entryTeamId ?? alternate.team.id, back)}>
                  佛耶戈来得早 · {alternate.title} ↗
                </a>}
              </nav>}
            </article>;
          })}
        </div>}
      </section>;
    })}
    </RecommendationSort>
  </div>;
}
