// Publish the exact public projection for the independent manager, including new daily rankings.
// No login, editorial data, URLs to private services or admin code in this asset.
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export async function writeHomeView(dir, publication) {
  const target = resolve("out/home-view/project.cjs");
  await build({stdin: {resolveDir:process.cwd(), contents: `
    import { homePageIndex } from "./server/home-page-index";
    import { season } from "./data";
    import { readableSection, sectionTeams } from "./domain/document-flow";
    import { isEditorialSection } from "./domain/guide-reading";
    import { isVersionUpdate } from "./domain/version-updates";
    import patch from "./data/current-patch.json";
    import family from "./data/guide-family-stats.json";
    import core from "./data/patch-recommendation-stats.json";
    import template from "./.home-guides/template.json";
    export function project(live) {
      const guides = live.sections.filter(s => readableSection(s) && !isEditorialSection(s) &&
        !isVersionUpdate(s) && (s.kind==="guide" || sectionTeams(s).length || s.title!==s.category));
      return {index:homePageIndex(live,season,guides,patch), template, patch, family, core};
    }
  `}, outfile:target,bundle:true,platform:"node",format:"cjs",packages:"external",jsx:"automatic",loader:{".css":"empty"}});
  const { project } = await import(pathToFileURL(target).href);
  await mkdir(dir,{recursive:true});
  await writeFile(dir+"/home.json",JSON.stringify(project(publication)));
}
