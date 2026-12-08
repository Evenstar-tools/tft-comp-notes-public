import { smallPortrait } from "@/domain/small-portrait.mjs";
import { useId, useState, type ReactNode } from "react";
import { Star } from "lucide-react";
import { guideLink, repeatsFormationLabel } from "@/domain/guide-reading";
import { guideConditionName, guideConditionsAnchor, type GuideCondition } from "@/domain/guide-equipment-conditions";
import { availableRecommendationTierGroups, recommendationGroupAllowsGuide, formatRecommendationMean, recommendationGroups, recommendationTierGroup, recommendationTiers, type GuideFamilyBatch, type HomeRecommendationRating, type RecommendationGroup, type RecommendationStrengthTier as RecommendationTier, type RecommendationTierGroup } from "@/domain/guide-family-stats";
import type { Team, Unit } from "@/domain/types";
import { beijingDateTime } from "@/lib/beijing-time";
import { homeGuideReturn } from "@/lib/home-position";
import { formatGameCount } from "@/lib/game-count";
import { overviewMeanLabel, type compTiers } from "@/domain/comp-overview";
import { homeCohortLabel, rankFromUrl } from "@/domain/rank-scope.mjs";
import type { GuideFeature } from "@/domain/guide-placement";
import { GuideFeatureBadges } from "./GuideFeatureBadges";
import { GuideConditionIcon } from "./GuideEquipmentConditions";
import { RecommendationSort, SortHandle } from "./RecommendationSort";
import { OwnerInlineEdit } from "./OwnerPageEditor";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

export type RecommendationCard = {
  group: RecommendationGroup;
  isHeroAugment?: boolean;
  tier?: RecommendationTier;
  overviewTier?: typeof compTiers[number];
  features?: GuideFeature[];
  rating: HomeRecommendationRating;
  team: Team;
  title: string;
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

function RecommendationTierMark({ tier, id }: { tier: RecommendationTier; id: string }) {
  const gradientId = useId();
  const isOP = tier === "OP";
  const hasSign = !isOP && tier.length === 2;
  const width = isOP ? 58 : hasSign ? 44 : 34;
  const height = 38;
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

  return <svg id={id} className="home-patch-tier-mark" data-tier={tier} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    role="img" aria-label={"强度评级 " + tier}>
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
    <g aria-hidden="true">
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

function RecommendationTierEdit({ id, title, tier, onChange }: {
  id: string; title: string; tier?: RecommendationTier; onChange: (tier?: RecommendationTier) => void;
}) {
  const [open, setOpen] = useState(false);
  function select(next?: RecommendationTier) {
    setOpen(false);
    if (next !== tier) onChange(next);
  }
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="home-rating-trigger" aria-label={`编辑${title}的评级`} title={tier ? `评级 ${tier}` : "设置评级"}>
        {tier ? <RecommendationTierMark id={id} tier={tier} /> : <Star size={16} aria-hidden />}
      </button>
    </PopoverTrigger>
    <PopoverContent className="home-rating-options" align="start" collisionPadding={8} aria-label={`${title}的强度评级`}>
      {recommendationTiers.map(option => <button type="button" key={option} data-tier={option} aria-label={option}
        aria-pressed={tier === option} onClick={() => select(option)}>{option.replace("-", "–")}</button>)}
      <button type="button" aria-pressed={!tier} onClick={() => select()}>无评级</button>
    </PopoverContent>
  </Popover>;
}

export function PatchRecommendationList({ stats, cohort, cards, home, previousBuild, onEdit, onEditCopy, onEditTier, renderCopyEditor, onAddFeatured, onReorder: reorder, selectedEntry, initialTierGroup }: {
  stats?: Pick<GuideFamilyBatch, "patch" | "queue" | "days" | "statsUrl" | "updatedAt" | "spansBuilds">;
  cohort?: Parameters<typeof homeCohortLabel>[0];
  cards: RecommendationCard[];
  home: string;
  previousBuild?: boolean;
  onEdit?: (sectionId: string, teamId: string) => void;
  onEditCopy?: (sectionId: string, teamId: string) => void;
  onEditTier?: (sectionId: string, teamId: string, tier?: RecommendationTier) => void;
  renderCopyEditor?: (card: RecommendationCard) => ReactNode;
  onAddFeatured?: () => void;
  onReorder?: (from: string, to: string | undefined, group?: RecommendationGroup, after?: boolean) => boolean | void;
  selectedEntry?: string;
  initialTierGroup?: RecommendationTierGroup;
}) {
  const listId = useId();
  const [selectedTierGroup, setSelectedTierGroup] = useState<RecommendationTierGroup | undefined>(initialTierGroup);
  if (!cards.length && !onAddFeatured) return null;
  const tierGroups = availableRecommendationTierGroups(cards.map(card => card.tier));
  const activeTierGroup = selectedTierGroup && tierGroups.includes(selectedTierGroup) ? selectedTierGroup : undefined;
  const visibleCards = activeTierGroup ? cards.filter(card => recommendationTierGroup(card.tier) === activeTierGroup) : cards;
  const groups = recommendationGroups.map(group => ({
    ...group, entries: visibleCards.filter(card => card.group === group.id),
  })).filter(group => group.entries.length > 0 || reorder || (group.id === "featured" && onAddFeatured && !activeTierGroup));
  const jumpGroups = groups.filter(group => group.entries.length > 0);
  const showJumps = jumpGroups.length > 1 || jumpGroups[0]?.id === "featured";
  const showTierFilter = tierGroups.length > 0;
  const showMeta = showJumps || showTierFilter || Boolean(previousBuild && stats);
  const sampleScope = stats && homeCohortLabel(cohort, stats);
  const updatedSample = stats?.updatedAt && <p className="home-patch-sample">
    {previousBuild ? <>上一版参考 · {stats.queue} {stats.patch} · </> : "数据更新 "}
    <time dateTime={stats.updatedAt} title="北京时间" data-sample-rank={rankFromUrl(stats.statsUrl)}
      data-sample-days={stats.days}>{beijingDateTime.format(new Date(stats.updatedAt))}</time>
    {sampleScope && " · " + sampleScope}
    {stats.spansBuilds && " · 采样窗口跨热补"}
  </p>;

  return <div className="home-patch-recommendations">
    {showMeta && <div className="home-patch-meta">
      {updatedSample}
      {showTierFilter && <div className="home-patch-tier-filter" role="group" aria-label="按评级筛选推荐阵容">
        <span className="home-patch-tier-filter-label">评级</span>
        <button type="button" aria-pressed={!activeTierGroup} onClick={() => setSelectedTierGroup(undefined)}>全部</button>
        {tierGroups.map(bucket => <button key={bucket} type="button" data-tier={bucket}
          aria-label={"仅看 " + bucket + " 级"} aria-pressed={activeTierGroup === bucket}
          onClick={() => setSelectedTierGroup(activeTierGroup === bucket ? undefined : bucket)}>
          <span>{bucket}</span>
        </button>)}
      </div>}
      {showJumps && <nav className="home-patch-jumps" aria-label="跳到推荐分组">
        {jumpGroups.map(({ id, label }) => <a key={id} href={"#home-patch-" + id}>{id === "reroll" ? "赌狗" : label}</a>)}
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
            <span aria-hidden="true">+</span> 添加推荐阵容
          </button>}
        </div>
        {entries.length === 0 && reorder && group !== "featured" && <button className="recommendation-empty-drop" type="button"
          data-sort-end>拖入阵容</button>}
        {entries.length > 0 && <div className="home-patch-cards" data-sort-list={reorder ? true : undefined}>
          {entries.map((card, cardIndex) => {
            const { tier, overviewTier, features, rating, team, title, opening, coreMean, timing, upgrade, avatars, entryTeamId, stages, conditions, strategy, hit } = card;
            const priorityAvatars = jumpGroups[0]?.id === group && cardIndex === 0;
            const copyEditor = renderCopyEditor?.(card);
            const edit = onEditCopy ?? onEdit;
            const cardId = "patch-" + rating.sectionId + "-" + team.id;
            const id = "guide-card-" + cardId;
            const labelId = `${listId}-${groupIndex}-${cardIndex}`;
            const back = homeGuideReturn(home, cardId, team.id);
            const href = guideLink(rating.sectionId, entryTeamId ?? team.id, back);
            const note = timing === "" || upgrade === "" ? "" : opening;
            const hasAdvice = Boolean(timing || upgrade) && !copyEditor;
            const ratingId = rating.mean === undefined ? undefined : labelId + "-mean";
            let placement;
            if (rating.mean !== undefined) {
              const tone = rating.mean < 4.5 ? "strong" : rating.mean > 4.5 ? "weak" : "middle";
              const mean = overviewTier ? overviewMeanLabel({ mean: rating.mean }) : formatRecommendationMean(rating.mean);
              const [topFour, winRate] = [rating.topFourRate, rating.winRate].map(rate =>
                rate != null && Number.isFinite(rate) && rate >= 0 && rate <= 1 ? (rate * 100).toFixed(1) + "%" : undefined);
              const meanLabel = features?.length || coreMean === "approved" ? "体系均名" : coreMean ? "核心均名" : "均名";
              const sample = [(coreMean ? meanLabel : "平均排名") + " " + mean, topFour && "前四 " + topFour, winRate && "夺冠率 " + winRate,
                formatGameCount(rating.games) + " 场",
                !coreMean && stats && `${stats.queue} ${stats.patch} · 体系样本`, rating.sampleScope,
              ].filter(Boolean).join(" · ");
              placement = <span id={ratingId} className={"home-patch-mean guide-placement " + tone} role="group" title={sample} aria-label={sample}>
                <span className="home-patch-mean-row"><span className="home-patch-mean-label">{meanLabel}</span> <b>{mean}</b></span>
                <GuideFeatureBadges features={features} />
                {winRate && <span className="home-patch-win-rate">夺冠率 <b>{winRate}</b></span>}
              </span>;
            }
            const shownStrategy = repeatsFormationLabel(label, strategy) ? undefined : strategy;
            return <article key={id} id={id} className="home-patch-card" data-tier={tier} data-sort-id={reorder ? team.id : undefined}
              data-sort-title={reorder ? title : undefined} data-owner-editing={!!edit || undefined} data-owner-rating={!!onEditTier || undefined}
              data-owner-selected={!!copyEditor || !!edit && selectedEntry === rating.sectionId + ":" + team.id || undefined}>
              <a href={href} data-home-board={team.id} className="home-patch-card-link"
                aria-labelledby={labelId + "-title"} aria-describedby={[labelId + "-roles", shownStrategy && labelId + "-strategy",
                  (hasAdvice || !copyEditor && note) && labelId + "-note", ratingId, tier && labelId + "-tier"].filter(Boolean).join(" ")}>
                {tier && !onEditTier && <RecommendationTierMark id={labelId + "-tier"} tier={tier} />}
                <div className="home-patch-avatars" id={labelId + "-roles"}>
                  {avatars.map(({ unit, role, context }) => <span key={unit.id} className="home-patch-avatar" data-core={role}>
                    <img className={"cost-" + unit.cost} src={smallPortrait(unit.image)} alt="" title={unit.name}
                      width={32} height={32} decoding="async" loading={priorityAvatars ? "eager" : "lazy"} fetchPriority={priorityAvatars ? "high" : undefined} />
                    {role && <small><span className="sr-only">{unit.name} </span>{role}
                      {context && <span className="home-patch-avatar-context" title={context.title}> · {context.label}</span>}
                    </small>}
                  </span>)}
                </div>
                <div className="home-patch-card-copy">
                  <div className="home-patch-title">
                    <h3 id={labelId + "-title"}>{title}</h3>
                    {shownStrategy && <span id={labelId + "-strategy"} className="home-patch-strategy">{shownStrategy}</span>}
                    {overviewTier && <span className="home-patch-strategy" data-overview-tier={overviewTier.id}>{overviewTier.label}</span>}
                  </div>
                  {hasAdvice ? <dl id={labelId + "-note"} className="home-patch-advice">
                    {timing && <><dt>时机</dt><dd>{timing}</dd></>}
                    {upgrade && <><dt>升等</dt><dd>{upgrade}</dd></>}
                  </dl> : !copyEditor && note && <p id={labelId + "-note"}>{note}</p>}
                  {hit && <p className="home-patch-hit">{hit}</p>}
                </div>
                {placement}
              </a>
              {onEditTier && <RecommendationTierEdit id={labelId + "-tier"} title={title} tier={tier} onChange={next => {
                if (activeTierGroup && recommendationTierGroup(next) !== activeTierGroup) setSelectedTierGroup(undefined);
                onEditTier(rating.sectionId, team.id, next);
              }} />}
              {edit && <div className="owner-home-card-action"><OwnerInlineEdit label={onEditCopy ? "编辑" + title + "的卡片文案" : "调整" + title + "的推荐"}
                onClick={() => edit(rating.sectionId, team.id)} />
                {reorder && <SortHandle title={title} />}</div>}
              {copyEditor}
              {!!conditions?.length && <div className="guide-featured-conditions home-patch-conditions" aria-label="定阵条件">
                <span>定阵条件</span>
                {conditions.map(condition => <a key={condition.id + ":" + (condition.recipient?.id ?? "")}
                  href={guideLink(rating.sectionId, team.id, back) + "#" + guideConditionsAnchor} data-home-board={team.id}>
                  <GuideConditionIcon condition={condition} size={20} />{guideConditionName(condition)}
                </a>)}
              </div>}
              {stages.length > 0 && <nav className="home-patch-steps" aria-label={title + "的运营阶段"}>
                {stages.map(({ team: board, label }) => <a key={board.id} data-home-board={board.id}
                  href={guideLink(rating.sectionId, board.id, homeGuideReturn(home, cardId, board.id))}>{label}</a>)}
              </nav>}
            </article>;
          })}
        </div>}
      </section>;
    })}
    </RecommendationSort>
  </div>;
}
