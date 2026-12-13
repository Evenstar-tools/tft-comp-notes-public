import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { compactIcon, smallPortrait } from "../domain/small-portrait.mjs";

export async function prepareSmallPortraits() {
  const directory = "public/assets/datatft";
  const items = JSON.parse(await readFile("data/item-art.json", "utf8"));
  for (const group of ["items", "datatft"]) {
    await mkdir(path.join("public/assets/compact", group), { recursive: true });
  }
  async function thumbnail(source, target) {
    const output = compactIcon(target);
    if (output === target) throw new Error("Unexpected icon path: " + target);
    await sharp(path.join("public", source)).resize(72, 72, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 76, effort: 5 }).toFile(path.join("public", output));
  }
  await Promise.all(items.map(id => {
    const src = "/assets/items/" + id + ".webp";
    return thumbnail(src, src);
  }));
  await Promise.all((await readdir(directory)).filter(name => name.endsWith("-portrait.jpg")).map(async name => {
    const source = "/assets/datatft/" + name;
    const target = smallPortrait(source);
    if (source === target) return;
    await thumbnail(source, target);
    await sharp(path.join(directory, name)).webp({ quality: 78, effort: 5 }).toFile(path.join("public", target));
  }));
}
