"use client";

import { useEffect, useMemo, useState } from "react";
import { unpackPublicPagePayload } from "@/lib/public-page-payload";
import compTrendHistory from "@/data/comp-trends.json";
import currentPatch from "@/data/current-patch.json";
import { overviewStyles } from "@/domain/comp-overview";
import { buildCompTrendModel, type CompTrendHistory, type CompTrendModel } from "@/domain/comp-trends";
import type { Section } from "@/domain/document";
import { sectionTeams } from "@/domain/document-flow";
import type { Season } from "@/domain/types";
import { editionScope, isLiveLaunchTransition, isOfficialEdition, sameEdition } from "@/domain/version-updates";
import { CompTrendPanel } from "./CompTrendPanel";

// The historical samples ship with this lazy chunk. Only boards in the current
// published index can enter the ranking or link back to a guide.
function homeTrends(season: Season, guides: Section[], history: CompTrendHistory): CompTrendModel | undefined {
  if (!editionScope(season.id)) return;
  const patch = sameEdition(season.id, currentPatch.seasonId) ? currentPatch : undefined;
  const boards = new Map(guides.map(section => [
    section.id, new Set(sectionTeams(section).filter(team => !team.guideOnly).map(team => team.id)),
  ]));
  const sections = new Map(guides.map(section => [section.id, section]));
  const model = buildCompTrendModel(history, season, boards, patch, (sectionId, teamId) => {
    const section = sections.get(sectionId);
    if (!section) return;
    const teams = sectionTeams(section).filter(team => !team.guideOnly);
    const primary = teams.find(team => team.id === section.primaryTeamId) ?? teams[0];
    const team = teamId ? teams.find(team => team.id === teamId) : primary;
    if (team && primary) return overviewStyles(section, team, primary, section.gameData ?? season).playstyle;
  });
  if (isLiveLaunchTransition(patch)) return model && model.days.length >= 2 ? model : undefined;
  return model ?? {
    scope: isOfficialEdition(season.id) ? "国际服排位 · 数据待更新" : "PBE · 数据待更新",
    days: [], tracks: [], patches: [], discoveries: [],
  };
}

export default function HomeTrends({ season, sections, recommended, from, hasArtifacts, version }: {
  version?: string;
  season: Season; sections: Section[]; recommended: string[]; from: string; hasArtifacts: boolean;
}) {
  const [batch, setBatch] = useState<CompTrendHistory | null>();
  useEffect(() => {
    if (!version) return;
    const controller = new AbortController();
    fetch("/api/fast-trends/" + version, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const history = unpackPublicPagePayload<CompTrendHistory>((await response.json()).packed);
        if (!controller.signal.aborted) setBatch(history);
      })
      .catch(() => { if (!controller.signal.aborted) setBatch(null); });
    return () => controller.abort();
  }, [version]);
  const history = version ? batch : compTrendHistory;
  const model = useMemo(() => history && homeTrends(season, sections, history), [season, sections, history]);
  if (version && batch === undefined) return <p className="site-lookup-message">正在加载趋势…</p>;
  if (version && !batch) return <p className="site-lookup-message">趋势加载失败 <button onClick={() => location.reload()}>重新加载</button></p>;
  if (!model) return <p id="comp-trends" className="site-lookup-message">阵容趋势数据待更新</p>;
  const tracks = model.tracks.map(track => ({
    ...track, recommended: track.recommended && !!track.recommendedKey && recommended.includes(track.recommendedKey),
  }));
  return <CompTrendPanel model={{ ...model, tracks }} from={from} hasArtifacts={hasArtifacts} />;
}
