import { notFound, permanentRedirect, redirect } from "next/navigation";
import { GuideUnavailable } from "@/components/GuideUnavailable";
import { renderPublication } from "@/server/render-publication";
import { PackedGuideDocument, type GuideDocumentPayload } from "@/components/PackedGuideDocument";
import { packPublicPagePayload } from "@/server/public-page-payload";
import { OwnerGate } from "@/components/OwnerGate";
import { familyVariants, groupGuides } from "@/domain/guide-families";
import { guideCorePlacement, teamPlacement } from "@/components/GuidePlacement";
import { isApprovedSystemSample } from "@/domain/guide-placement";
import { sectionTeams } from "@/domain/document-flow";
import { approvedGuideSystemCore, guideSystems, selectGuideSystem } from "@/domain/guide-variant-strip";
import { canonicalGuidePath } from "@/domain/guide-slugs";
import { isOfficialEdition, isVersionUpdate, pbeUpdateEdition, publishedVersionUpdates, versionUpdateLink } from "@/domain/version-updates";
import { season } from "@/data";
import { validHomeReturn } from "@/lib/home-position";
import { validHeroReturn } from "@/domain/library-navigation";
import { validAugmentReturn } from "@/domain/augment-library";
import { guideMainLevel, guideMainTeam, validVersionReturn } from "@/domain/guide-reading";
import { currentPatchRecommendations } from "@/server/patch-recommendations";
import { patchRecommendationLabels } from "@/domain/patch-recommendations";
import currentPatch from "@/data/current-patch.json";
import { fastGuideFamily } from "@/domain/fast-release";
import { activeFast } from "@/server/fast-release";
import baselineFamily from "@/data/guide-family-stats.json";
import placementBatch from "@/data/guide-placement.json";
import { readPosterShare, validItemLibraryReturn } from "@/domain/links";
import { boardStages } from "@/domain/team-stages";
import { resolveGuideRequest } from "@/domain/legacy-guide-redirects";
import { publicSlug } from "@/domain/public-read";
import "./guide-detail.css";
export const metadata = { title: "阵容笔记" };
export const dynamic = "force-dynamic";
export default async function Guide({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { team, stage, flex, poster, posterFormat, posterStages, from, stats, ownerEdit } = await searchParams;
  // Repair only the exact same-site duplicated destination already saved by
  // a browser after an EdgeOne 308. Never redirect to a caller-supplied URL.
  if (typeof team === "string" && team.includes(", ")) {
    const [first] = team.split(", ", 1);
    const target = "/guides/" + id + "?team=" + first;
    if (publicSlug.test(id) && publicSlug.test(first) && team === first + ", " + target) redirect(target);
  }
  const returnTo = validHomeReturn(from) ?? validAugmentReturn(from) ?? validVersionReturn(from) ?? validHeroReturn(from) ?? validItemLibraryReturn(from);
  const initialStage = boardStages.find(option => option === stage);
  const initialFlex = typeof flex === "string" ? flex : undefined;
  const posterShare = readPosterShare(posterFormat, posterStages);
  const [live, fast] = await Promise.all([renderPublication().catch(() => undefined), activeFast()]);
  if (live === undefined) return <GuideUnavailable />;
  const linkParams = {
    ...(ownerEdit === "1" && { ownerEdit: "1" }),
    stage: initialStage, flex: initialFlex, poster: poster === "1" ? poster : undefined,
    posterFormat: posterShare.format, posterStages: typeof posterStages === "string" ? posterStages : undefined,
    from: returnTo, stats: typeof stats === "string" ? stats : undefined,
  };
  const request = resolveGuideRequest(id, typeof team === "string" ? team : undefined, live?.sections ?? [], linkParams);
  if (!live || !request) notFound();
  if (request.redirectTo !== undefined) permanentRedirect(request.redirectTo);
  const { section, teamId } = request;
  if (isVersionUpdate(section)) {
    const pbe = isOfficialEdition(season.id) && pbeUpdateEdition(season.id);
    const isRequested = (update: typeof section) => update.id === section.id;
    if (publishedVersionUpdates(season.id, live).some(isRequested) ||
      (pbe && publishedVersionUpdates(pbe, live, { archived: true }).some(isRequested))) redirect(versionUpdateLink(section.id));
    notFound();
  }
  const family = groupGuides(live.sections, live.season, teamPlacement).find(group => group.sections.some(s => s.id === section.id));
  const preferred = family?.lead.section.id === section.id ? family.lead.team : undefined;
  const variants = Object.fromEntries((family?.boards ?? []).filter(b => b.section.id === section.id)
    .map(b => [b.team.id, familyVariants(family!, b.team.id)]));
  const familyStats = fast?.family ?? baselineFamily;
  const recommendations = currentPatchRecommendations(live);
  const systemsFor = (candidate: typeof section) => {
    const teams = sectionTeams(candidate);
    return guideSystems(candidate, familyStats, (candidate.gameData ?? live.season).id, currentPatch,
      placementBatch.minGames, recommendations?.reviewedRollingPatch).map(system => {
      const boards = teams.filter(board => system.boardIds.includes(board.id));
      const sample = guideCorePlacement(candidate, boards, system.teamId, { boundOnly: true, systemOnly: true });
      if (sample && isApprovedSystemSample(sample)) return { ...system, preferredCore: sample };
      if (system.stat) return system;
      const boundBoard = sample?.conditions?.teamId;
      const approvedCore = boundBoard && approvedGuideSystemCore(sample, boundBoard, currentPatch.build);
      return approvedCore ? { ...system, approvedCore } : system;
    });
  };
  const localSystems = systemsFor(section);
  const siblings = Object.values(variants).flat().filter(variant => variant.sectionId !== section.id);
  const siblingSystems = (family?.sections ?? []).filter(candidate => candidate.id !== section.id).flatMap(candidate =>
    systemsFor(candidate).flatMap(system => {
      const sibling = siblings.find(variant => variant.sectionId === candidate.id && system.boardIds.includes(variant.teamId));
      return sibling ? [{ ...system, change: sibling.change }] : [];
    }));
  const teams = sectionTeams(section);
  const authoredTeam = guideMainTeam(section, teams, preferred)?.id;
  const allowSibling = team === undefined && !initialStage && !initialFlex && !linkParams.poster && !linkParams.stats;
  const allSystems = [...localSystems, ...siblingSystems];
  const selection = section.ownerPrimaryTeamId ? { sectionId: section.id, teamId: section.ownerPrimaryTeamId, systems: allSystems }
    : selectGuideSystem(allSystems, { sectionId: section.id, teamId: authoredTeam, level: guideMainLevel(section, teams) }, allowSibling);
  if (selection.sectionId !== section.id) {
    const sibling = live.sections.find(candidate => candidate.id === selection.sectionId);
    redirect(canonicalGuidePath(sibling ?? selection.sectionId, selection.teamId, linkParams));
  }
  const patchAdvice = recommendations?.entries.filter(entry => entry.sectionId === section.id).map(entry => ({
    teamId: entry.teamId, note: entry.note, label: "本版 · " + patchRecommendationLabels[entry.status],
    href: versionUpdateLink(currentPatch.updateId, { anchor: entry.sources?.length ? "patch-recommendations" : undefined }),
  }));
  const guideDocument: GuideDocumentPayload = {
    fastFamily: fast && fastGuideFamily(fast.family, section.id),
    section, gameData: section.gameData ? undefined : live.season, publicationId: live.id,
    initialTeam: teamId, defaultTeam: selection.teamId, initialStage, initialFlex,
    variants, systems: selection.systems, openPoster: poster === "1", returnTo,
    initialPosterShare: poster === "1" ? posterShare : undefined, patchAdvice,
  };
  const content = (
    <div className="reading-page guide-detail-page">
      <PackedGuideDocument payload={packPublicPagePayload(guideDocument)} />
    </div>
  );
  return ownerEdit === "1" ? <OwnerGate resumeTitle={"编辑 · " + section.title}
    readerHref={canonicalGuidePath(section, teamId, { ...linkParams, ownerEdit: undefined })}>{content}</OwnerGate> : content;
}
