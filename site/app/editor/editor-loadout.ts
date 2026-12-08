import { itemMap } from "@/data";
import { itemWearers } from "@/data/item-wearers";
import { commonHeroItems } from "@/domain/hero-insights";
import { packPublicPagePayload } from "@/server/public-page-payload";

const { items, ...gearSource } = itemWearers;

export const editorLoadout = {
  gearSource,
  packedCommonItems: packPublicPagePayload(commonHeroItems(itemMap, items, gearSource.minGames)),
};
