// Only these public inputs are replaced by the versioned snapshot in the portable CLI.
import { readFile } from "node:fs/promises";
export { currentGuideSeason as season } from "../scripts/export-family-catalog.mjs";
export { boardsForBuild } from "./catalog.mjs";
export const readData = async name => JSON.parse(await readFile(new URL("../data/"+name+".json",import.meta.url),"utf8"));
export const portable = false;
