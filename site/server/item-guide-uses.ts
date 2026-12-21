import { itemUseIndex } from "@/domain/item-use-index";
import type { ItemGuideUse } from "@/domain/gear-library";
import { packPublicPagePayload } from "@/server/public-page-payload";
import { publicGuidePublication } from "@/server/publication";

type Published = NonNullable<Awaited<ReturnType<typeof publicGuidePublication>>>;
const indexes = new WeakMap<Published, Map<string, ItemGuideUse[]>>();

function byItem(live: Published) {
  const cached = indexes.get(live);
  if (cached) return cached;
  const result = itemUseIndex(live);
  indexes.set(live, result);
  return result;
}

export async function publicItemGuideUses(itemId: string, packed: boolean) {
  const live = await publicGuidePublication();
  if (!live) throw new Error("暂无公开攻略。");
  const uses = byItem(live).get(itemId) ?? [];
  return packed && uses.length > 2 ? { packed: packPublicPagePayload(uses) } : { uses };
}
