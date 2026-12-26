import { notFound, redirect } from "next/navigation";
import { DocumentView } from "@/components/DocumentView";
import { PatchExplorer } from "@/components/PatchExplorer";
import { PatchReadingLink, PatchVersionMenu } from "@/components/PatchReadingLink";
import { LobbyObservation } from "@/components/LobbyObservation";
import { OwnerAnnouncementEditor } from "@/components/OwnerAnnouncementEditor";
import { UpdateAnnouncement, type UpdateAnnouncementProps } from "@/components/UpdateAnnouncement";
import lobbySample from "@/data/lobby-sample.json";
import { season, unitMap } from "@/data";
import { augmentArtPath } from "@/data/augment-art";
import augmentCatalog from "@/data/augment-catalog.json";
import bundledItems from "@/data/item-art.json";
import familyData from "@/data/guide-family-stats.json";
import { findPatchObjects, patchGuideImpactLabels, type PatchReference } from "@/domain/patch-reference";
import { readablePatchIntroduction } from "@/domain/patch-recommendations";
import { recommendationBoardTitle } from "@/domain/guide-families";
import { currentFamilyBatch, guideFamilyRows, type GuideFamilyBatch } from "@/domain/guide-family-stats";
import { patchComparisons } from "@/domain/patch-impact";
import type { CompTrendHistory } from "@/domain/comp-trends";
import { rankLabel, normalizeRank } from "@/domain/rank-scope.mjs";
import trendData from "@/data/comp-trends.json";
import { PatchImpact } from "./PatchImpact";
import { sectionTeams } from "@/domain/document-flow";
import { guideLink, guideRoster, readingNotes } from "@/domain/guide-reading";
import { currentPatchRecommendations } from "@/server/patch-recommendations";
import currentPatch from "@/data/current-patch.json";
import { isLiveLaunchTransition, isOfficialEdition, isVersionUpdate, officialPatchNotes, sameEdition, versionUpdateLink } from "@/domain/version-updates";
import { publishedSnapshot } from "@/server/publication";
import { currentMember, databaseConfigured } from "@/server/access";
import { applyAnnouncementEdits, publishedAnnouncementEdits } from "@/server/owner-content";
import { announcementBaseline, announcementId, announcementKey, impactNoteId, updateCatalog, updateTitle } from "@/server/update-catalog";
import placement from "@/data/guide-placement.json";
import { PlacementBadge } from "@/components/GuidePlacement";
import type { PlacementBatch } from "@/domain/guide-placement";
import { formatGameCount } from "@/lib/game-count";
import "./patch-notes.css";

export const metadata = { title: "版本更新" };
export const dynamic = "force-dynamic";
const familyStats = familyData as GuideFamilyBatch;
const duringLaunch = isLiveLaunchTransition(currentPatch);

function patchImages(patch: PatchReference) {
  const icons: Record<string, string> = {};
  for (const [category, rows] of Object.entries(patch.groups)) {
    for (const row of rows) {
      let src = row.unit && unitMap.get(row.unit)?.image;
      if (category === "羁绊") {
        const aliases = [row.name, ...(row.aliases ?? [])];
        src = (season.traits.find(trait => aliases.includes(trait.name) || aliases.includes(trait.nameEn)) ??
          season.traits.find(trait => trait.aliases?.some(alias => aliases.includes(alias))))?.image;
      } else if (category === "海克斯") {
        const augment = augmentCatalog.rows.find(entry => entry.name === row.name || row.aliases?.includes(entry.english));
        if (augment) src = augmentArtPath(augment);
      } else if (category === "装备") {
        const item = season.items.find(entry => entry.name === row.name);
        if (item) src = bundledItems.includes(item.id) ? "/assets/items/" + item.id + ".webp" : item.image;
      }
      if (src) icons[category + row.name] = src;
    }
  }
  return icons;
}

export default async function VersionUpdates({ searchParams }: { searchParams: Promise<{ entry?: string; q?: string; category?: string; lobby?: string; across?: string }> }) {
  const [publication, { entry, q, category, lobby, across }, owner, edits] = await Promise.all([
    publishedSnapshot(), searchParams, currentMember(), publishedAnnouncementEdits(),
  ]);
  const { versions, activeVersions, listedVersions, intro, introReference, currentBuild, omittedBuildIds } = updateCatalog(publication);
  const requested = entry === "introduction" && introReference ? introReference.id : entry;
  const current = requested
    ? versions.find(version => version.id === requested || version.reference?.id === requested)
    : activeVersions.find(version => version.reference?.id === (currentBuild?.id ?? currentPatch.updateId)) ??
      activeVersions.find(version => version.reference) ?? activeVersions[0];
  const officialVersions = listedVersions.filter(version => isOfficialEdition(version.edition));
  const pbeVersions = listedVersions.filter(version => !isOfficialEdition(version.edition));
  if (requested && !current) {
    if (omittedBuildIds.includes(requested)) redirect("/updates");
    notFound();
  }
  const patch = current?.reference;
  const samePublication = publication && sameEdition(season.id, publication.season.id) ? publication : undefined;
  const sameBuild = !!currentBuild && patch === currentBuild;
  const recommendation = sameBuild || current?.chapter === intro && intro
    ? currentPatchRecommendations(samePublication ?? null)
    : undefined;
  const impacts = patch?.impacts ?? [];
  const placementBatch = placement as PlacementBatch;
  const currentPlacements = sameEdition(placementBatch.edition ?? "", season.id) && placementBatch.build === currentPatch.build;
  const sampledBoards = (duringLaunch && !currentPlacements ? [] : placementBatch.records).flatMap(row => {
    const note = row.boardObservation;
    const mean = row.mean;
    return note && note.patchId === patch?.id && row.games > 100 && mean !== undefined && (!duringLaunch || !row.sourcePeriod)
      ? [{ row, note, mean }] : [];
  }).sort((a, b) => a.mean - b.mean);
  const guideTitles = Object.fromEntries((samePublication?.sections ?? [])
    .filter(section => section.kind !== "category" && !isVersionUpdate(section) && (section.team || section.teams?.length))
    .map(section => [section.id, section.title]));
  const hasChanges = patch && Object.keys(patch.groups).length > 0;
  const observationStats = duringLaunch ? patch?.observationStats?.filter(row => row.games >= 100) : patch?.observationStats;
  const source = (patch || isOfficialEdition(season.id)) && <div className="patch-edition-line">
    {patch && <time dateTime={patch.date} title={patch.dateLabel + " · " + patch.build}>{patch.date}</time>}
    <a className="patch-source" href={patch?.source.url ?? officialPatchNotes} target="_blank" rel="noreferrer">
      {patch?.source.name ?? "Riot 公告"}
    </a>
    {sameBuild && familyStats.spansBuilds && familyStats.build === currentPatch.build && sameEdition(familyStats.seasonId, season.id) &&
      (!duringLaunch || familyStats.rows.some(row => row.games >= 100)) &&
      <span>战绩跨构建</span>}
  </div>;
  const historyQuery = typeof q === "string" ? q.trim().slice(0, 80) : "";
  const showHistory = (across === "live" || across === "pbe") && !!historyQuery;
  const selected = listedVersions.find(version => version.reference && version.reference.id === current?.reference?.supersededBy) ?? current;
  function renderGroup(name: string, entries: typeof versions) {
    if (!entries.length) return null;
    return <nav className="patch-editions" aria-label={name + "版本"}>
      <h2>{name}</h2>
      {entries.map((version, index) => {
        const { indexDate, indexLabel } = version;
        const title = edits.get(announcementKey(version.edition, announcementId(version)))?.announcementTitle ??
          updateTitle(version.title, version.reference?.date);
        return <PatchReadingLink key={version.id} title={title}
          href={versionUpdateLink(version.id, { query: q, category })}
          aria-current={!showHistory && version === selected ? "page" : undefined}>
          {indexDate && <time dateTime={indexDate}>{indexDate.slice(5).replace("-", ".")}</time>}
          <span>{indexLabel}</span>
          {indexDate && index === 0 && <small>new</small>}
        </PatchReadingLink>;
      })}
    </nav>;
  }
  const archive = across === "pbe";
  const index = <aside className="patch-index">
    <h1>版本更新</h1>
    {showHistory && <form className="patch-all-search" action="/updates" method="get">
      <label htmlFor="patch-history-search">跨版本查改动</label>
      <input type="search" id="patch-history-search" name="q" defaultValue={historyQuery}
        maxLength={80} placeholder="搜英雄、羁绊或装备" required />
      <div><select name="across" aria-label="版本范围" defaultValue={archive ? "pbe" : "live"}>
        <option value="live">正式服</option><option value="pbe">测试服</option>
      </select>
      <button type="submit">查历次</button></div>
    </form>}
    {!!listedVersions.length && <PatchVersionMenu>
      {renderGroup("正式服", officialVersions)}
      {renderGroup("PBE", pbeVersions)}
    </PatchVersionMenu>}
  </aside>;
  if (showHistory) {
    const matches = (archive ? pbeVersions : officialVersions).flatMap(version => {
      if (!version.reference) return [];
      const rows = findPatchObjects(version.reference, "", historyQuery, unitMap);
      return rows.length ? [{ version, rows, date: version.reference.date }] : [];
    });
    return <div className="patch-page"><div className="patch-layout">
      {index}
      <div className="patch-content patch-history">
        <h2>{historyQuery} · 历次改动</h2>
        <p>{archive ? "测试服" : "正式服"} · {matches.length} 份公告　同一项可能在多份公告中收录，数值不累计。</p>
        {!matches.length && <p>没有匹配的记录。请换个关键词或切换版本范围。</p>}
        {matches.map(({ version, rows, date }) => <section key={version.id}>
          <h3><time dateTime={date}>{date}</time>
            <a href={versionUpdateLink(version.id, { query: historyQuery, anchor: "patch-changes" })}>
              {edits.get(announcementKey(version.edition, announcementId(version)))?.announcementTitle ?? updateTitle(version.title, date)} ↗
            </a>
          </h3>
          {rows.map(({ category: group, object }) => <div key={group + object.name} className="patch-history-row">
            <strong>{object.name}<small>{group}</small></strong>
            <div>{object.values.map(([label, before, after], i) => <p key={i}>
              <span>{label}</span><span>{before} → <b>{after}</b></span>
            </p>)}</div>
          </div>)}
        </section>)}
        <a href="/updates">返回最新公告</a>
      </div>
    </div></div>;
  }
  if (!current) return <div className="patch-page">
    <div className="patch-layout">
      {index}
      <div className="patch-content"><p className="muted">本赛季暂无版本更新。<a className="patch-source" href={officialPatchNotes}>Riot 公告</a></p></div>
    </div>
  </div>;
  const id = announcementId(current);
  const fields = applyAnnouncementEdits(announcementBaseline(current), edits.get(announcementKey(current.edition, id)));
  const lineups = impacts.flatMap(record => {
    const guide = samePublication?.sections.find(section => section.id === record.sectionId);
    const teams = guide ? sectionTeams(guide) : [];
    const team = record.teamId ? teams.find(board => board.id === record.teamId) : teams[0];
    if (!guide || !team) return [];
    const data = guide.gameData ?? season;
    const lead = guideRoster(team, data, readingNotes(guide, team, data).roles)[0]?.unit;
    const title = recommendationBoardTitle(guide, team, lead?.name);
    const familyPrefix = guide.title + " · ";
    const familyVariant = title.startsWith(familyPrefix);
    const [formation, ...boardDetails] = familyVariant ? title.slice(familyPrefix.length).split(" · ") : [];
    const population = formation?.match(/^([一二三四五六七八九十\d]+(?:级|人口))(.+)$/);
    const boardLabel = [population && guide.title.startsWith(population[2]) ? population[1] : formation,
      ...boardDetails].filter(Boolean).join(" · ");
    const titleLabel = familyVariant ? guide.title : title;
    const label = boardLabel ? titleLabel + " · " + boardLabel : titleLabel;
    const from = versionUpdateLink(current.id, { query: q, category, anchor: "patch-recommendations" });
    return [{ id: impactNoteId(record), title: label, heading: <div className="patch-recommendation-heading">
      {lead && <img className={"patch-recommendation-portrait cost-" + lead.cost} src={lead.image} width={34} height={34} alt="" />}
      <div className="patch-recommendation-title">
        <h4><PatchReadingLink href={guideLink(guide.id, team.id, from)} aria-label={boardLabel ? label : undefined}>
          {titleLabel}
        </PatchReadingLink></h4>
        <span className="patch-status" data-status={record.direction}>{patchGuideImpactLabels[record.direction]}</span>
        {boardLabel && <small className="patch-board-variant">{boardLabel}</small>}
      </div>
    </div> }];
  });
  const followUp = sameBuild && patch?.build === currentPatch.build && currentFamilyBatch(familyStats, season.id, currentPatch)
    ? patchComparisons(trendData as CompTrendHistory, currentPatch) : [];
  const impactFrom = versionUpdateLink(current.id, { query: q, category, anchor: "patch-impact" });
  const tracked = followUp.flatMap(row => {
    if (!impacts.some(record => record.sectionId === row.sectionId && (!record.teamId || record.teamId === row.teamId)) ||
        familyStats.isolatedBindings?.some(item => String(item.clusterId) === row.clusterId)) return [];
    const guide = samePublication?.sections.find(section => section.id === row.sectionId);
    if (!guide) return [];
    const binding = guideFamilyRows(familyStats, season.id, guide.id, sectionTeams(guide), { includeTrendOnly: true })
      .find(({ stat }) => stat.teamId === row.teamId && String(stat.clusterId) === row.clusterId);
    return binding ? [{ ...row, title: binding.stat.name, href: guideLink(guide.id, binding.team.id, impactFrom) }] : [];
  });
  const content: UpdateAnnouncementProps = {
    impact: tracked.length > 0 && <PatchImpact rows={tracked} rank={rankLabel(normalizeRank(currentPatch.tierFilter))} />,
    fields, source, lineups,
    chapter: current.chapter && <DocumentView section={
      current.chapter === intro ? readablePatchIntroduction(current.chapter, recommendation?.summary) : current.chapter
    } showCategory={false} hideTitle />,
    lobby: owner && patch && sameEdition(patch.edition, "s19-pbe") && <LobbyObservation key={patch.id + (lobby ?? "")}
      initialTarget={lobby} lobbies={lobbySample.filter(game => game.build === patch.build).sort((a, b) => b.at - a.at)} />,
    changes: hasChanges && <PatchExplorer key={patch.id} patch={patch} guides={guideTitles} icons={patchImages(patch)}
      initialQuery={q ?? ""} initialCategory={category ?? ""} />,
    observationStats: !current.chapter && !!observationStats?.length && <table className="patch-environment-stats">
      <caption>热补后首批体系战绩</caption>
      <thead><tr><th scope="col">阵容</th><th scope="col">场数</th><th scope="col">均名</th></tr></thead>
      <tbody>{observationStats.map(({ name, games, mean }) => <tr key={name}>
        <th scope="row">{name}</th><td>{formatGameCount(games)}</td><td>{mean.toFixed(2)}</td>
      </tr>)}</tbody>
    </table>,
    samples: !!sampledBoards.length && <section className="patch-board-observation" id="eight-board-samples">
      <h3>八级棋盘实测</h3>
      <p>MetaTFT · {placementBatch.patch} · <span title="固定八人，排除纹章和冠冕">固定八人无纹章<span className="sr-only">、无冠冕</span></span></p>
      <ul>{sampledBoards.map(({ row, note, mean }) => {
        const tone = mean <= placementBatch.greenThrough ? "strong" : mean >= placementBatch.redFrom ? "weak" : "middle";
        const guide = note.guide && new URL(note.guide, "https://site.invalid");
        if (guide) guide.searchParams.set("from", versionUpdateLink(current.id, { query: q, category, anchor: "eight-board-samples" }));
        return <li key={row.url}>
          <div className="patch-board-heading">
            <h4>{guide ? <PatchReadingLink href={guide.pathname + guide.search}>{note.title}</PatchReadingLink> : note.title}</h4>
            <PlacementBadge rating={{ ...row, tone, patch: placementBatch.patch, window: placementBatch.window, date: row.observedOn ?? placementBatch.date ?? "" }} />
            <a className="patch-source patch-sample-links" href={row.url} target="_blank" rel="noreferrer">查对局</a>
          </div>
          <p>{note.play}</p>
          {!guide && <p className="patch-board-roster">{[...new Set([...(note.cores ?? []), ...row.roster])].map(id => unitMap.get(id)?.name).filter(Boolean).join("、")}</p>}
        </li>;
      })}</ul>
    </section>,
  };
  return <div className="patch-page">
    <div className="patch-layout">
      {index}
      <div className="patch-content">
        {owner && databaseConfigured() && sameEdition(current.edition, season.id)
          ? <OwnerAnnouncementEditor key={id} announcement={id} {...content} />
          : <UpdateAnnouncement {...content} />}
      </div>
    </div>
  </div>;
}
