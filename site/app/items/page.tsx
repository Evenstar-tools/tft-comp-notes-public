import { ItemLibrary } from "@/components/ItemLibrary";
import { readableSection, sectionTeams } from "@/domain/document-flow";
import { gearFilters, type GearPageParams } from "@/domain/gear-library";
import { itemGuideOrigin } from "@/domain/links";
import { publicGuidePublication } from "@/server/publication";

export const dynamic = "force-dynamic";

export default async function Items({ searchParams }: {
  searchParams: Promise<GearPageParams>;
}) {
  const params = await searchParams;
  const { item, unit, view, from } = params;
  const origin = itemGuideOrigin(from);
  let guideOrigin: typeof origin;
  if (origin) {
    try {
      const live = await publicGuidePublication();
      const section = live?.sections.find(section => section.id === origin.sectionId && readableSection(section));
      if (section && sectionTeams(section).some(team => team.id === origin.teamId)) guideOrigin = origin;
    } catch {
      // The equipment catalogue can still render if the guide publication is unavailable.
    }
  }
  return <ItemLibrary itemId={item} unitId={unit} initialView={view} initialFilters={gearFilters(params)} openBuilds={params.builds === "1"}
    origin={guideOrigin} />;
}
