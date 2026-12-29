import { build } from "esbuild";
import { readFile, writeFile, mkdir, cp, copyFile } from "node:fs/promises";
import { compile } from "../pilot/runtime.mjs";

const root="out/management";
const assets=root+"/assets";
await mkdir(assets+"/api/home",{recursive:true});
await compile();
await build({
  entryPoints:["management/HomeScreen.tsx"],outfile:assets+"/api/home/view.js",jsx:"automatic",format:"esm",
  bundle:true,minify:true,target:"es2022",platform:"browser",loader:{".css":"empty"},
  // Home uses the ordinary image URLs. The legacy stage drawer's Next-only sprites are optional.
  plugins:[{name:"standalone-icons",setup(ctx) {
    ctx.onLoad({filter:/[\\/]components[\\/]editor-art\.ts$/},()=>({contents:"export const editorArt = new Map()"}));
  }}],
  define:{"process.env":"{}", "process.env.NODE_ENV":'"production"', "process.env.NEXT_PUBLIC_TFT_LIVE_RELEASES":'"0"',
    "process.env.NEXT_PUBLIC_TFT_POSITION_PILOT":'"0"'},
  alias:{"next/dynamic":"./management/standalone.tsx","next/navigation":"./management/standalone.tsx"}
});
const styles = await Promise.all(["node_modules/tailwindcss/preflight.css","app/library-flows.css","app/task-navigation.css","app/home-recommendations.css",
  "components/comp-overview.css","components/home-gear-search.css","components/gear-planner.css",
  "components/comp-trend-panel.css","components/lineup-discoveries.css",
  "components/owner-page-editor.css","management/home-screen.css"].map(file=>readFile(file,"utf8")));
await writeFile(assets+"/api/home/view.css","@layer base {"+styles.shift()+"}\n"+styles.join("\n"));
for(const file of ["app.js","app.css"])await copyFile("out/position-pilot/"+file,assets+"/"+file);
await writeFile(assets+"/index.html",(await readFile("pilot/index.html","utf8")).replace('<html lang','<html data-manager lang'),"utf8");
await copyFile("public/favicon.svg",assets+"/favicon.svg");
await cp("public/assets",assets+"/assets",{recursive:true});
await build({bundle:true,format:"esm",target:"es2022",minify:true,platform:"browser",external:["cloudflare:workers"],
  loader:{".sql":"text"},entryPoints:["management/worker.mjs"],outfile:root+"/worker.mjs"});
