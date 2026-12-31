#!/usr/bin/env node
// Standalone author client for Node >= 22.13. No config, persisted session or external dependencies.
import { randomUUID } from "node:crypto";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const origin="https://admin.tftnotes.com", edition="s19-live", editSchema="tft-author-edit/v1";
const help=[
  "需要 Node.js 22.13 或更高版本。每条命令末尾加 --code-file 作者.txt，只提供本机的文件路径。",
  "node guide-author.mjs whoami",
  "node guide-author.mjs list",
  "node guide-author.mjs create 起稿.json",
  "node guide-author.mjs get 稿件ID --out 新文件.json",
  "node guide-author.mjs save 编辑后.json",
  "node guide-author.mjs publish 稿件ID --revision 已保存版本号 --confirm \"完整攻略标题\"",
  "create 和 save 只存自己的草稿。用 get 导出后，只改 layout 里的棋盘和文案，保留棋子 instanceId、人口和版本号。",
  "等作者确认后再用 publish 公开。版本号取最近一次保存返回的 revision，首版是 0。再次编辑前重新 get。"
].join("\n");
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const token=v=>typeof v==="string"&&v.length===72&&uuid(v.slice(0,36))&&uuid(v.slice(36));
const version=n=>Number.isSafeInteger(n)&&n>=0;
const plain=o=>o&&typeof o==="object"&&!Array.isArray(o);
const only=(o,keys)=>plain(o)&&Object.keys(o).every(k=>keys.includes(k));
const text=s=>typeof s==="string"&&!!s.trim();
const conflict="这篇攻略的版本已变更。请重新导出并核对，双方都改过时请到管理站对照两版。";
const invalid="无法核对管理站返回的内容，请在「我的稿件」里确认当前版本。";
const badLayout="请保留棋子身份、人数和文案字段，检查站位、星级、装备与特殊条件。";
class Notice extends Error {}
function check(ok,message=invalid){if(!ok)throw new Notice(message)}
// No server text, local paths, JSON fragments or exception details in diagnostics.
function noCredentials(value){
  check(!/writer-[a-f0-9]{32}|__Host-tft_position|(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}){2}/i.test(JSON.stringify(value)),
    "内容疑似包含登录凭据，已停止。");
}
function options(args){
  let parsed;
  try{
    parsed=parseArgs({args,allowPositionals:true,tokens:true,options:{
      "code-file":{type:"string"},out:{type:"string"},confirm:{type:"string"},revision:{type:"string"}
    }});
  }catch{throw new Notice(help)}
  const {values:v,positionals:p,tokens}=parsed, [cmd,arg]=p;
  const expected={whoami:[],list:[],create:[],get:["out"],save:[],publish:["revision","confirm"]};
  check(Object.hasOwn(expected,cmd)&&p.length===(["list","whoami"].includes(cmd)?1:2),help);
  const names=["code-file",...expected[cmd]];
  check(tokens.filter(t=>t.kind==="option").length===names.length&&names.every(k=>text(v[k])),help);
  if(cmd==="publish"||cmd==="get")check(uuid(arg),"请用 list 返回的完整稿件 ID。");
  if(cmd==="publish")check(version(Number(v.revision))&&String(Number(v.revision))===v.revision&&v.confirm===v.confirm.trim(),help);
  return {cmd,arg,...v};
}
function local(path,extension){
  check(!/^[\\/]{2}|^[\w+.-]+:\/\//.test(path)&&!path.replace(/^[A-Za-z]:[\\/]/,"").includes(":")&&
    path.toLowerCase().endsWith(extension),"请指定本地 "+extension+" 文件。");
  return resolve(path);
}
async function input(path,ext){
  try{
    const file=local(path,ext);
    const stat=await lstat(file);
    check(stat.isFile()&&stat.size<=1024*1024);
    local(await realpath(file),ext);
    return new TextDecoder("utf-8",{fatal:true}).decode(await readFile(file));
  }catch{throw new Notice("无法读取本地 "+ext+" 文件，请检查类型、大小和 UTF-8 编码。")}
}
async function codeFrom(file){
  const lines=(await input(file,".txt")).split(/\r\n?|\n/);
  const matches=lines.filter(line=>/^writer-[a-f0-9]{32}$/.test(line));
  check(matches.length===1&&lines.filter(line=>/writer-[a-f0-9]{32}/i.test(line)).length===1,
    "作者 TXT 中须有且仅有一行独立的有效作者口令。");
  const labels=lines.map(line=>/^云顶笔记｜(.+)的作者口令$/.exec(line)?.[1]).filter(Boolean);
  check(labels.length<=1,"请将每位作者的口令分开放在各自的 TXT 中。");
  return {code:matches[0],expectedAuthor:labels[0]};
}
async function readJSON(file){
  const data=await input(file,".json");
  try{return JSON.parse(data)}catch{throw new Notice("请检查输入文件的 JSON 格式。")}
}
function prose(value,max=300,required=false){
  check(typeof value==="string"&&value.length<=max&&(!required||text(value))&&
    !/[\x00-\x1f<>]|https?:\/\/|棋盘配装\s*·/iu.test(value),"请检查攻略标题、棋盘名称和单段正文的长度与格式。");
  return value.trim();
}
function pieces(rows,editing){
  const keys=["unitId","position","stars","items",...(editing?["instanceId"]:[])];
  check(Array.isArray(rows)&&rows.length>=1&&rows.length<=10&&rows.every(p=>only(p,keys)&&
    (!editing||uuid(p.instanceId))&&text(p.unitId)&&Number.isInteger(p.position)&&p.position>=0&&p.position<28&&
    [1,2,3].includes(p.stars)&&Array.isArray(p.items)&&p.items.length<=3&&p.items.every(text)),badLayout);
  for(const k of ["unitId","position",...(editing?["instanceId"]:[])])
    check(new Set(rows.map(p=>p[k])).size===rows.length,badLayout);
  return rows;
}
function draft(data){
  check(only(data,["schema","edition","category","title","name","notes","opening","play","alternatives","pieces","review"])&&
    data.schema==="tft-guide-draft/v1"&&data.edition===edition&&text(data.category),"请选择本赛季 guide-draft 生成的攻略 JSON。");
  // The private review (including player examples) never leaves the local file.
  const {review,...content}=data;
  noCredentials(content);
  content.title=prose(data.title,42,true);
  content.name=prose(data.name,24,true);
  for(const k of ["notes","opening","play","alternatives"])content[k]=prose(data[k]);
  pieces(data.pieces,false);
  return content;
}
function sheet(s){
  check(only(s,["notes","pieces","conditions","copy"])&&only(s.copy,["p_title","p_board","p_open","p_play","p_alt"]),badLayout);
  const {p_title,p_board,p_open,p_play,p_alt}=s.copy;
  const rows=pieces(s.pieces,true), conditions=s.conditions;
  check(Array.isArray(conditions)&&conditions.length<=8&&conditions.every(c=>only(c,["kind","itemId","recipientId"])&&
    ["required","option","upgrade"].includes(c.kind)&&text(c.itemId)&&rows.some(p=>p.unitId===c.recipientId)),badLayout);
  noCredentials(s);
  return {pieces:rows,notes:prose(s.notes),conditions,copy:{p_title:prose(p_title,42,true),p_board:prose(p_board,24,true),
    p_open:prose(p_open),p_play:prose(p_play),p_alt:prose(p_alt)}};
}
const httpErrors={
  400:"管理站拒绝了稿件内容，请核对本赛季编号、人口、装备、站位与必填文案。",
  401:"作者口令或登录已失效，请核对口令文件或联系站主。",
  403:"没有操作权限，作者可能已停用或目前只读。",
  404:"未找到本人的稿件，请重新 list。",
  409:conflict,
  429:"请求过多，请稍后再试。"
};
async function authenticated({code,expectedAuthor},transport,task){
  let cookie,csrf,warning;
  async function api(path,payload){
    const headers={Accept:"application/json"};
    if(cookie)headers.Cookie=cookie;
    let body;
    if(payload){
      if(path!=="login")noCredentials(payload);
      body=JSON.stringify(payload);
      check(Buffer.byteLength(body)<=32000,"请求内容过长，请精简稿件。");
      headers.Origin=origin;
      headers["Content-Type"]="application/json";
      if(csrf)headers["X-CSRF-Token"]=csrf;
    }
    const url=origin+"/api/"+path;
    let response;
    try{
      response=await transport(url,{method:body?"POST":"GET",headers,body,redirect:"error",
        cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(15000)});
    }catch{throw new Notice("网络请求失败或发生跳转，请先 list 或 get 核实结果，勿重复提交。")}
    check(!response.redirected&&(!response.url||response.url===url)&&!(response.status>=300&&response.status<400),
      "管理站发生跳转，已停止。");
    check(response.status===200,httpErrors[response.status]??"管理站暂时不可用，请先核对稿件状态。");
    let data;
    try{data=await response.json()}catch{throw new Notice(invalid)}
    if(path==="login"){
      const key="__Host-tft_position=";
      const cookies=response.headers.getSetCookie?.()??[response.headers.get("set-cookie")??""];
      const matches=cookies.map(v=>v.split(";")[0]).filter(pair=>pair.startsWith(key));
      check(matches.length===1&&token(matches[0].slice(key.length))&&token(data?.csrf));
      cookie=matches[0];csrf=data.csrf;
    }
    return data;
  }
  let result,failure;
  try{
    const user=await api("login",{code});
    check(uuid(user.authorId)&&text(user.authorName),"只接受作者身份，已停止操作。");
    check(!expectedAuthor||expectedAuthor===user.authorName,"文件中的作者名与登录身份不符，请核对口令文件。");
    const session=await api("session");
    check(session?.signedIn===true&&session.csrf===csrf&&session.authorId===user.authorId&&session.authorName===user.authorName,
      "作者登录核验失败。");
    result=await task(api,user);
    noCredentials(result);
  }catch(e){
    failure=e instanceof Notice?e:new Notice(invalid);
  }finally{
    if(cookie&&csrf){
      try{await api("logout",{})}catch{warning="未能确认退出登录。请联系站主换口令以结束旧会话。"}
    }
  }
  if(failure)throw new Notice(failure.message+(warning??""));
  return warning?{...result,warning}:result;
}

function editable(s){
  check(s.writable===true&&!s.submitted,"旧交稿或只读稿件无法修改。");
  check(!s.draft?.conflict&&!s.current.conflict,conflict);
}
function validateEdit(file){
  check(only(file,["schema","edition","id","revision","publicVersion","build","category","layout"])&&
    file.schema===editSchema&&file.edition===edition&&uuid(file.id)&&version(file.revision)&&
    version(file.publicVersion)&&text(file.build)&&text(file.category),"请使用 get 导出的完整编辑 JSON。");
  return {...file,layout:sheet(file.layout)};
}
async function work(api,user,opt,file){
  const {cmd,arg}=opt, identity={authorName:user.authorName};
  if(cmd==="whoami")return {...identity,role:"author"};
  if(cmd==="list"){
    const rows=await api("boards");
    check(Array.isArray(rows));
    return {...identity,boards:rows.map(({id,title,name,unpublished,draft,submitted})=>{
      check(uuid(id)&&text(title)&&text(name)&&[unpublished,draft,submitted].every(v=>typeof v==="boolean"));
      return {id,title,name,published:!unpublished,hasDraft:draft,submitted};
    })};
  }
  const id=cmd==="create"?randomUUID():cmd==="save"?file.id:arg;
  async function read(){
    const s=await api("state/"+id);
    const b=s?.board;
    check(b?.id===id&&b.edition===edition&&b.team?.id===id&&text(b.team.category)&&text(b.build)&&text(b.baseline)&&
      version(s.revision)&&version(s.current?.version)&&(s.draft?s.draft.version===s.revision:s.current.version>0));
    const expected=s.current.version?[edition,b.section,id,"late"]:[edition,"author",id,user.authorId];
    check(b.scope===expected.join("/")&&b.unpublished===(s.current.version===0));
    const layout=sheet((s.draft??s.current).layout);
    const meta={id,revision:s.revision,publicVersion:s.current.version,build:b.build,category:b.team.category};
    const summary={...identity,...meta,title:layout.copy.p_title,hasDraft:!!s.draft,published:!b.unpublished,
      readOnly:s.writable!==true||!!s.submitted,conflict:!!(s.draft?.conflict||s.current.conflict),publishBlocked:!!s.publishBlocked};
    noCredentials(summary);
    return {s,layout,meta,summary};
  }
  if(cmd==="create"){
    const created=await api("create",{id,draft:file});
    check(created?.id===id&&created.unpublished===true);
    const {summary,layout}=await read();
    check(summary.revision===0&&!summary.published&&summary.hasDraft&&
      isDeepStrictEqual(layout.pieces.map(({instanceId,...p})=>p),file.pieces)&&summary.category===file.category&&
      layout.notes===file.notes&&isDeepStrictEqual(layout.copy,{p_title:file.title,p_board:file.name,p_open:file.opening,
        p_play:file.play,p_alt:file.alternatives})&&layout.conditions.length===0,"创建结果待核对，请先 list 和 get，勿重复创建。");
    return {...summary,action:"created"};
  }
  const {s,layout,meta,summary}=await read();
  if(cmd==="get"){
    const output={schema:editSchema,edition,...meta,layout};
    try{await writeFile(opt.out,JSON.stringify(output,null,2)+"\n",{flag:"wx",mode:0o600})}
    catch{throw new Notice("无法导出，请指定可写目录中尚不存在的 .json 文件。")}
    return {...summary,action:"exported"};
  }
  editable(s);
  const publishing=cmd==="publish";
  let next=layout;
  if(publishing){
    check(Number(opt.revision)===s.revision,conflict);
    check(s.draft&&s.draft.version===s.revision,"没有已保存的私稿，请先保存修改。");
    check(!s.publishBlocked,"站主另有草稿，请待处理后重新核对再发布。");
    check(opt.confirm===layout.copy.p_title,"确认标题与已保存私稿不一致，请重新 get 核对。");
    check(layout.notes&&layout.copy.p_open,"请在攻略文案里补齐「本盘说明」和「开局与转阵」，再保存草稿。");
    check(!summary.published||!isDeepStrictEqual(layout,s.current.layout),"当前草稿与公开版相同，无需再次发布。");
  }else{
    check(Object.entries(meta).every(([k,v])=>file[k]===v),conflict);
    const byId=new Map(file.layout.pieces.map(p=>[p.instanceId,p]));
    check(byId.size===layout.pieces.length&&layout.pieces.every(p=>byId.has(p.instanceId)),badLayout);
    next={...file.layout,pieces:layout.pieces.map(p=>byId.get(p.instanceId))};
  }
  const result=await api("save/"+id,{action:publishing?"publish":"draft",operation:randomUUID(),
    revision:s.revision,scope:s.board.scope,baseline:s.board.baseline,layout:next});
  const after=await read();
  check(result?.version===s.revision+(result?.unchanged?0:1)&&after.s.revision===result.version&&
    after.summary.publicVersion===s.current.version+(publishing&&!result.unchanged?1:0)&&
    (!publishing||(!after.s.draft&&after.summary.published))&&isDeepStrictEqual(after.layout,next),
    "提交后的回读未能一致，请先 get 核对，勿重复提交。");
  return {...after.summary,action:result.unchanged?"unchanged":publishing?"published":"saved"};
}

// Tests can supply a local Fetch implementation. CLI arguments never select a transport or origin.
export async function run(argv,{fetch:transport=globalThis.fetch}={}){
  try{
    const opt=options(argv);
    let file;
    if(opt.cmd==="create")file=draft(await readJSON(opt.arg));
    if(opt.cmd==="save")file=validateEdit(await readJSON(opt.arg));
    if(opt.cmd==="get"){
      opt.out=local(opt.out,".json");
      const parent=await realpath(dirname(opt.out));
      check(!/^[\\/]{2}/.test(parent),"请将编辑文件保存在本地。");
      const exists=await lstat(opt.out).catch(e=>{if(e.code!=="ENOENT")throw e});
      check(!exists,"输出文件已存在，请改用新的 .json 文件。");
    }
    return await authenticated(await codeFrom(opt["code-file"]),transport,(api,user)=>work(api,user,opt,file));
  }catch(e){
    if(e instanceof Notice)throw e;
    throw new Notice("操作中止，请检查本地文件和管理站状态，先核对结果再操作。");
  }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const args=process.argv.slice(2);
  if(!args.length||args.length===1&&["help","--help","-h"].includes(args[0]))console.log(help);
  else run(args).then(value=>console.log(JSON.stringify(value,null,2))).catch(e=>{
    console.error(e instanceof Notice?e.message:"操作失败。");
    process.exitCode=2;
  });
}
