import { cache } from "react";
import { publicGuidePublication } from "./publication";

// Preflight and rendering use one database snapshot in the same React request.
// Never store the retry/offline placeholders returned by the live route.
export const renderPublication = cache(publicGuidePublication);

export async function requirePublicRead() {
  if (!await renderPublication()) throw new Error("暂无公开攻略。");
}
