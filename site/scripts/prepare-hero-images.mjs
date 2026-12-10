import { readdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { smallPortrait, splashPreview } from "../domain/small-portrait.mjs";

export async function prepareHeroImages() {
  const directory = "public/assets/datatft";
  for (const name of await readdir(directory)) {
    const source = "/assets/datatft/" + name;
    const isPortrait = name.endsWith("-portrait.jpg");
    const target = isPortrait ? smallPortrait(source) : splashPreview(source);
    if (source === target) continue;
    await sharp(path.join(directory, name)).webp({ quality: isPortrait ? 78 : 82, effort: isPortrait ? 5 : 4 })
      .toFile(path.join("public", target));
  }
}
