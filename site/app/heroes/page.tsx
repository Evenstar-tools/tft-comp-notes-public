import { itemMap } from "@/data";
import { itemWearers } from "@/data/item-wearers";
import { commonHeroItems } from "@/domain/hero-insights";
import { heroLibraryUrlKeys } from "@/domain/hero-library-url";
import { urlPendingScript } from "@/domain/url-pending";
import { HeroCompare } from "@/components/HeroCompare";
import { HeroLibrary } from "@/components/HeroLibrary";
import "./hero-library.css";
export const metadata = { title: "英雄图鉴" };

// Prerendered at build time like the equipment page: dynamic HTML on EdgeOne
// Pages is sent uncompressed and uncached. The URL selection is applied on the
// client and related guides are fetched from /api/hero-guides when needed.
export const dynamic = "force-static";
const { items, ...gearSource } = itemWearers;
const commonItems = commonHeroItems(itemMap, items, gearSource.minGames);
const hideUntilApplied = urlPendingScript(heroLibraryUrlKeys);

export default function Heroes() {
  return <>
    <script dangerouslySetInnerHTML={{ __html: hideUntilApplied }} />
    <div className="url-pending-scope">
      <HeroLibrary commonItems={commonItems} gearSource={gearSource} />
    </div>
    <HeroCompare />
  </>;
}
