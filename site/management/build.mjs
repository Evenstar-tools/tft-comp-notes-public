import { build } from "esbuild";
import { readFile, writeFile, mkdir, cp, copyFile } from "node:fs/promises";
import { compile } from "../pilot/runtime.mjs";

const root="out/management";
const assets=root+"/assets";
await mkdir(assets,{recursive:true});
await compile();
for(const file of ["app.js","app.css"])await copyFile("out/position-pilot/"+file,assets+"/"+file);
await writeFile(assets+"/index.html",(await readFile("pilot/index.html","utf8")).replace('<html lang','<html data-manager lang'),"utf8");
await copyFile("public/favicon.svg",assets+"/favicon.svg");
await cp("public/assets",assets+"/assets",{recursive:true});
await build({bundle:true,format:"esm",target:"es2022",minify:true,platform:"browser",external:["cloudflare:workers"],
  loader:{".sql":"text"},entryPoints:["management/worker.mjs"],outfile:root+"/worker.mjs"});
