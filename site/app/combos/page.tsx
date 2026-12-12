import { Suspense } from "react";
import { HeroCompare } from "@/components/HeroCompare";
import { ComboLibrary } from "@/components/ComboLibrary";
import { season } from "@/data";
import { readableSection, sectionTeams } from "@/domain/document-flow";
import { isEditorialSection, readingNotes } from "@/domain/guide-reading";
import type { SmeechGuideBoard } from "@/domain/smeech-solver";
import { sameEdition } from "@/domain/version-updates";
import { GuideUnavailable } from "@/components/GuideUnavailable";
import { publicGuidePublication } from "@/server/publication";
import { packPublicPagePayload } from "@/server/public-page-payload";
import "./combos.css";

export const metadata = { title: "史密奇解锁" };
export const dynamic = "force-dynamic";

export default async function CombosPage() {
  const publication = await publicGuidePublication().catch(() => undefined);
  const guides: SmeechGuideBoard[] = publication?.sections.flatMap(section => {
    const data = section.gameData ?? publication.season;
    if (!sameEdition(data.id, season.id) || !readableSection(section) || isEditorialSection(section)) return [];
    return sectionTeams(section).filter(team => team.pieces.length >= 7).map(team => {
      const unitIds = [...new Set(team.pieces.map(piece => piece.unitId))];
      const coreIds = readingNotes(section, team, data).roles
        .filter(role => /^(主坦|主C|主输出)$/.test(role.label)).flatMap(role => role.units).filter(id => unitIds.includes(id));
      return {
        sectionId: section.id, teamId: team.id, title: section.title,
        unitIds, coreIds: [...new Set(coreIds.length ? coreIds : team.pieces.filter(piece => piece.items.length > 1).map(piece => piece.unitId))],
      };
    });
  }) ?? [];
  return <>
    <div className="combos-page">
      {publication === undefined && <GuideUnavailable partial />}
      <Suspense fallback={<p role="status">正在求解…</p>}>
        <ComboLibrary packedGuides={packPublicPagePayload(guides)} />
      </Suspense>
    </div>
    <HeroCompare />
  </>;
}
