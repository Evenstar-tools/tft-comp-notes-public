// Package just the public guide inputs. No account, manager service or deployment key is needed at runtime.
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { deepStrictEqual } from "node:assert";
import { boardsForBuild, readData, season } from "./guide-draft-source.mjs";
import { createGuideDraft } from "./guide-draft.mjs";

const {values:{out}}=parseArgs({options:{out:{type:"string"}}});
if (!out) throw Error("请用 --out 指定一个新目录。");
const folder=resolve(out);
const root=dirname(fileURLToPath(import.meta.url));
process.chdir(resolve(root,".."));
const catalog=await boardsForBuild();
const {rules,meta,boards}=catalog;
const exampleFile="guide-draft.example.json";
const example=await readFile(resolve(root,exampleFile),"utf8");
const data={};
for (const name of ["guide-placement","item-wearers","lineup-discoveries"]) data[name]=await readData(name);
const snapshot={
  season:{id:season.id,
    items:season.items.map(({id,name,category})=>({id,name,category})),
    units:season.units.map(({id,name,nameEn,aliases,cost,unlock})=>({id,name,nameEn,aliases,cost,unlock}))},
  rules,meta,data,
  boards:[...boards.values()].filter(b=>!b.team.flexSlots?.length&&!b.team.guideOnly)
    .map(({id,href,title,name,sheet})=>[id,{id,href,title,name,team:{},sheet:{
      notes:sheet.notes,copy:{opening:Object.values(sheet.copy)[0]},pieces:sheet.pieces.map(({unitId})=>({unitId}))}}])
};
// Bundle the same draft validation, query and evidence code used in the repository.
const result=await build({
  entryPoints:["management/guide-draft.mjs"],platform:"node",target:"node22",format:"esm",
  bundle:true,write:false,metafile:true,charset:"utf8",
  plugins:[{name:"public-snapshot",setup(b){
    b.onLoad({filter:/[\\/]guide-draft-source\.mjs$/},()=>({contents:[
      "const s="+JSON.stringify(snapshot)+";",
      "export const portable=true,season=s.season;",
      "export const boardsForBuild=async()=>({rules:s.rules,meta:s.meta,boards:new Map(s.boards)});",
      "export const readData=async name=>s.data[name];"
    ].join("\n")}));
  }}]
});
const imports=Object.values(result.metafile.outputs).flatMap(o=>o.imports);
if (imports.some(i=>!i.path.startsWith("node:"))) throw Error("便携版仍有外部依赖。");
const doc=await readFile(resolve(root,"guide-draft.md"),"utf8");
const prompt=doc.split("\n").find(line=>line.startsWith("> 我会口述"));
const details=doc.split("## 核对棋盘和文案")[1]?.split("维护时在")[0]?.trim();
if(!prompt || !details)throw Error("缺少 AI 操作说明。");
const usage=[
  "# 云顶笔记 · 攻略起稿",
  "适用于 "+meta.patch.label+"，构建 "+meta.patch.build+"。内置战绩截至 "+data["guide-placement"].date+"。换版本后请使用新版工具。",
  "解压后在这个文件夹运行。需要 Node.js 22.13 或以上，无需安装依赖或登录。只手写攻略时，直接使用站主管理站即可。",
  "## 复制给能在本机运行命令的 AI",
  prompt.replace("本仓库 `site/management/","同目录 `"),
  "## 试跑",
  ["~~~powershell","node guide-draft.mjs --research guide-draft.example.json",
    "node guide-draft.mjs guide-draft.example.json --out 试写草稿.json","~~~"].join("\n"),
  "第一条返回解锁条件、装备和同盘攻略线索。第二条输出可导入的 JSON。示例是一篇已有攻略，练习时只预览即可。写新攻略请复制输入样例另存，保留原稿。输出同名时工具会停止。",
  "默认读取本地快照。需要向 MetaTFT 查询最新同条件战绩时加 --online。只有棋子、人口、必要的装备条件和统计筛选会发给公开查询接口。查数失败会留空并说明原因。",
  "管理站点「新建攻略 → 导入 AI 草稿」，选输出文件，确认后创建私有草稿。核对站位、装备、文案，点「预览与发布」再确认。站主口令只在管理站填写。",
  "## 核对棋盘和文案",
  details.replace("[攻略规范](../docs/阵容撰写与维护全流程规范.md)","原图")
].join("\n\n")+"\n";
await mkdir(folder);
const save=(name,contents)=>writeFile(resolve(folder,name),contents,{flag:"wx"});
await save("guide-draft.mjs",result.outputFiles[0].contents);
await save(exampleFile,example);
await save("使用说明.md",usage);
for(const research of [false,true]){
  const expected=await createGuideDraft(JSON.parse(example),{research,catalog});
  const actual=execFileSync(process.execPath,["guide-draft.mjs",...(research?["--research"]:[]),exampleFile],
    {cwd:folder,windowsHide:true,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
  deepStrictEqual(JSON.parse(actual),expected,"便携版与仓库结果不一致。");
}
console.log("已核对 "+meta.patch.label+" 的离线查数与攻略草稿。输出目录 "+folder);
