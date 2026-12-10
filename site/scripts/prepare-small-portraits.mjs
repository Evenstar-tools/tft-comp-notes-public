import { readdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { smallPortrait } from "../domain/small-portrait.mjs";

export async function prepareSmallPortraits() {
  const directory = "public/assets/datatft";
  await Promise.all((await readdir(directory)).filter(name => name.endsWith("-portrait.jpg")).map(async name => {
    const source = "/assets/datatft/" + name;
    const target = smallPortrait(source);
    if (source === target) return;
    await sharp(path.join(directory, name)).webp({ quality: 78, effort: 5 }).toFile(path.join("public", target));
  }));
}
