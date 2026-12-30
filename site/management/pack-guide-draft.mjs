// The offline package stays credential-free. --author adds the optional standalone publishing client.
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { deepStrictEqual } from "node:assert";
import { boardsForBuild, readData, researchBoards, season } from "./guide-draft-source.mjs";
import { createGuideDraft } from "./guide-draft.mjs";

const {values:{out,author}}=parseArgs({options:{out:{type:"string"},author:{type:"boolean"}}});
if (!out) throw Error("请用 --out 指定一个新目录。");
const folder=resolve(out);
const root=dirname(fileURLToPath(import.meta.url));
process.chdir(resolve(root,".."));
const catalog=await boardsForBuild();
const {rules,meta}=catalog;
const exampleFile="guide-draft.example.json";
const example=await readFile(resolve(root,exampleFile),"utf8");
const rosterFile="guide-roster.example.json";
const roster=await readFile(resolve(root,rosterFile),"utf8");
const newBoardFile="guide-draft.vayne.example.json";
const newBoard=await readFile(resolve(root,newBoardFile),"utf8");
const data={};
for (const name of ["guide-placement","item-wearers","lineup-discoveries"]) data[name]=await readData(name);
const snapshot={
  season:{id:season.id,
    items:season.items.map(({id,name,category})=>({id,name,category})),
    units:season.units.map(({id,name,nameEn,aliases,cost,unlock,traits})=>({id,name,nameEn,aliases,cost,unlock,traits})),
    traits:season.traits.map(({id,name,dynamic,countMode,thresholds})=>({id,name,dynamic,countMode,thresholds}))},
  rules,meta,data,boards:researchBoards(catalog)
};
// Bundle the same draft validation, query and evidence code used in the repository.
const result=await build({
  entryPoints:["management/guide-draft.mjs"],platform:"node",target:"node22",format:"esm",
  bundle:true,write:false,metafile:true,charset:"utf8",
  plugins:[{name:"public-snapshot",setup(b){
    b.onLoad({filter:/[\\/]guide-draft-source\.mjs$/},()=>({contents:[
      "const s="+JSON.stringify(snapshot)+";",
      "export const portable=true,season=s.season;",
      "export const boardsForBuild=async()=>({rules:s.rules,meta:s.meta});",
      "export const researchBoards=()=>s.boards;",
      "export const readData=async name=>s.data[name];"
    ].join("\n")}));
  }}]
});
const imports=Object.values(result.metafile.outputs).flatMap(o=>o.imports);
if (imports.some(i=>!i.path.startsWith("node:"))) throw Error("便携版仍有外部依赖。");
const doc=await readFile(resolve(root,"guide-draft.md"),"utf8");
const prompt=doc.split("## 可直接交给 AI 的任务")[1]?.split("## 在本机运行")[0]?.trim();
const steps=doc.split("## 用便携包试跑")[1]?.split("## 核对棋盘和文案")[0]?.trim();
const details=doc.split("## 核对棋盘和文案")[1]?.split("维护时在")[0]?.trim();
if(!prompt || !steps || !details)throw Error("缺少 AI 操作说明。");
const usage=[
  "# 云顶笔记 · 攻略起稿",
  "适用于 "+meta.patch.label+"，构建 "+meta.patch.build+"。内置战绩截至 "+data["guide-placement"].date+"。换版本后请使用新版工具。",
  "解压后在这个文件夹运行。需要 Node.js 22.13 或以上，无需安装依赖或登录。只手写攻略时，直接使用站主管理站即可。",
  "## 复制给能在本机运行命令的 AI",
  prompt,
  "## 试跑",
  steps,
  "## 核对棋盘和文案",
  details.replace("[攻略规范](../docs/阵容撰写与维护全流程规范.md)","原图")
].join("\n\n")+"\n";
await mkdir(folder);
const save=(name,contents)=>writeFile(resolve(folder,name),contents,{flag:"wx"});
await save("guide-draft.mjs",result.outputFiles[0].contents);
await save(exampleFile,example);
await save(rosterFile,roster);
await save(newBoardFile,newBoard);
if(author){
  const [intro,guide]= (await readFile(resolve(root,"guide-author.md"),"utf8")).split("## 给 AI 看");
  if(!intro?.trim()||!guide?.trim())throw Error("缺少作者操作说明。");
  await save("先读我.txt",intro.trim().replace(/^# /,"").replace(/\r?\n/g,"\r\n")+"\r\n");
  await save("给 AI 看.md","# 给 AI 看"+guide);
  await save("查数和起稿.md",usage);
  await save("guide-author.mjs",await readFile(resolve(root,"guide-author.mjs")));
  const help=execFileSync(process.execPath,["guide-author.mjs","--help"],
    {cwd:folder,windowsHide:true,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
  if(!help.includes("--code-file"))throw Error("作者工具启动失败。");
}else{
  await save("使用说明.md",usage);
}
for(const [file,input,research,carry] of [[exampleFile,example,false],[exampleFile,example,true],
  [rosterFile,roster,true,"薇恩"],[newBoardFile,newBoard,false]]){
  const expected=await createGuideDraft(JSON.parse(input),{research,carry,catalog});
  const actual=execFileSync(process.execPath,["guide-draft.mjs",...(research?["--research"]:[]),...(carry?["--carry",carry]:[]),file],
    {cwd:folder,windowsHide:true,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
  deepStrictEqual(JSON.parse(actual),expected,"便携版与仓库结果不一致。");
}
console.log("已核对 "+meta.patch.label+" 的离线查数与攻略草稿。输出目录 "+folder);
