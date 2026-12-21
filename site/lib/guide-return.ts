import { validHomeReturn } from "@/lib/home-position";
import { validHeroReturn } from "@/domain/library-navigation";
import { validAugmentReturn } from "@/domain/augment-library";
import { validVersionReturn } from "@/domain/guide-reading";
import { validItemLibraryReturn } from "@/domain/links";

export function validGuideReturn(from: unknown) {
  return validHomeReturn(from) ?? validAugmentReturn(from) ?? validVersionReturn(from) ?? validHeroReturn(from) ?? validItemLibraryReturn(from);
}
