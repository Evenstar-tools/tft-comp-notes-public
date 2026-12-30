import {useEffect, useRef, useState} from "react";
import {ArrowRight, BookOpen, Check, Clipboard, Download, FilePlus2, LogOut, RefreshCw} from "lucide-react";
import {NewGuide,Panel} from "./Authoring";
import type {BoardInfo} from "./BoardPicker";
import {BrandMark} from "@/components/Glyphs";
import {unitMap} from "@/data";

type Request=(path:string,data?:unknown)=>Promise<any>;
export type AuthorSession={authorId:string;authorName:string;csrf:string};
type Person={id:string;name:string;created:number};
type Report={
  id:string;version:number;title:string;name:string;status:keyof typeof labels;
  games:number|null;mean:number|null;top4Rate:number|null;winRate:number|null;
  level:number|null;roster:string[];traits:string[];conditions:string[];
  patch:string|null;build:string|null;sampledAt:number|null;publishedAt:number|null;
};
const labels={
  unpublished:"尚未发布",pending:"正在查数",retry:"后台重试中",empty:"查到 0 场",
  low:"样本偏少",ready:"已查到战绩",stale:"版本或名单有变",unavailable:"暂未取得战绩",
};
const describe=(e:unknown)=>e instanceof Error?e.message:"读取失败，请重试。";
const when=(ms?:number|null)=>ms?new Date(ms).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}):"";
const pct=(rate:number)=>(rate*100).toLocaleString("zh-CN",{maximumFractionDigits:2})+"%";

const byName=new Map([...unitMap.values()].map(u=>[u.name,u]));
function HeroLine({units}:{units:string[]}){
  return <span className="topic-units">{units.map((id,i)=>{
    const u=unitMap.get(id)??byName.get(id);
    return <span key={id+"-"+i}>{u&&<img src={u.image} alt="" loading="lazy"/>}{u?.name??id}</span>;
  })}</span>;
}

export function WriterHome({session,boards,request,reload}:{
  session:AuthorSession;boards:BoardInfo[];request:Request;reload:()=>Promise<BoardInfo[]>
}){
  const [writing,start]=useState(false), [error,fail]=useState(""), [busy,wait]=useState(false);
  const drafts=boards.filter(b=>!b.submitted&&b.unpublished);
  const published=boards.filter(b=>!b.submitted&&!b.unpublished);
  const sent=boards.filter(b=>b.submitted);
  async function action(exit=false){
    wait(true);fail("");
    try{if(exit){await request("logout",{});location.replace("/")}else await reload()}
    catch(e){fail(describe(e))}
    finally{wait(false)}
  }
  return <div className="pilot writer-area">
    {writing&&<NewGuide initial={[]} request={request} close={()=>start(false)} open={b=>location.assign(b.href)}/>}
    <header className="pilot-head"><div><BrandMark size={34}/><strong>云顶笔记</strong><span>作者 · {session.authorName}</span>
      <button onClick={()=>action(true)} disabled={busy}><LogOut/>退出</button></div></header>
    <main className="writer-page">
      <div className="writer-top"><h1>我的稿件</h1>
        <button className="btn secondary" disabled={busy} onClick={()=>action()}><RefreshCw/>刷新</button>
        <button className="btn primary" disabled={busy} onClick={()=>start(true)}><FilePlus2/>新建攻略</button></div>
      {error&&<p role="alert" className="issue">{error} <a href="/">重新登录</a></p>}
      {!boards.length?<section className="writer-welcome"><BookOpen/><h2>写第一篇攻略</h2>
        <p>手写可以先选英雄，再摆棋盘。已有 AI 起稿文件，选「导入 AI 草稿」。</p>
        <p>草稿只有你能看。确认发布后，玩家就能看到这篇攻略。</p></section>:
        [drafts,published,sent].map((rows,i)=>!!rows.length&&<section key={i}>
          <h2>{["草稿","已发布","旧投稿"][i]} · {rows.length}</h2>
          {i===2&&<p>旧投稿由站主接收，这里保留交稿时的版本。</p>}
          {rows.map(b=><a key={b.id} href={b.href} className="writer-row">
            <span><strong>{b.title} · {b.name}</strong>
              {i===1&&b.draft&&<b>有未发布的修改</b>}
              {b.roster?.length?<HeroLine units={b.roster}/>:<small>{b.heroes}</small>}</span>
            <b>{i===2?"看原稿":i===0||b.draft?"继续编辑":"修改攻略"} <ArrowRight/></b></a>)}
        </section>)}
    </main>
  </div>;
}

function AuthorCodes({request,writable}:{request:Request;writable:boolean}){
  const [people,load]=useState<Person[]>(),[problem,fail]=useState(""), [name,change]=useState("");
  const [issued,issue]=useState<{name:string;code:string}>(), [copied,done]=useState(false);
  const [busy,lock]=useState(false), input=useRef<HTMLInputElement>(null);
  const [round,renew]=useState(0);
  useEffect(()=>{
    let active=true;
    request("authors").then(rows=>{if(active)load(rows)}).catch(e=>{if(active)fail(describe(e))});
    return ()=>{active=false};
  },[round]);
  async function setCode(action:"issue"|"revoke"|"rotate",p?:Person){
    if(busy||!writable)return;
    if(p&&!confirm(action==="rotate"?"为「"+p.name+"」换新口令？旧口令和已登录的会话都会失效，私稿保留。":
      "停用「"+p.name+"」？该作者将无法登录和打开未交稿件。换口令请用「换口令」。已发布的攻略会保留。"))return;
    fail("");lock(true);
    try{
      const result=await request("authors",{action,...p?{id:p.id}:{name:name.trim()}});
      issue(result.code?{name:result.name,code:result.code}:undefined);
      done(false);change("");renew(i=>i+1);
    }catch(e){fail(describe(e));renew(i=>i+1)}
    finally{lock(false)}
  }
  return <section className="writer-codes">
    <p>每人一份口令。作者能直接发布和修改自己的攻略，不能改别人的稿件或首页。</p>
    {issued?<div className="issued">
      <strong>{issued.name} 的作者口令仅显示这一次</strong>
      <p>只交给这位作者，登录地址为 {location.origin}/</p>
      <div className="writer-form"><input ref={input} type="password" readOnly autoComplete="off" aria-label="新作者口令" value={issued.code} onClick={e=>e.currentTarget.select()}/>
        <button className="btn primary" onClick={async()=>{
          try{await navigator.clipboard.writeText(issued.code);done(true)}
          catch{if(input.current){input.current.type="text";input.current.focus();input.current.select()}fail("已选中口令，请手动复制。")}
        }}>{copied?<><Check/>已复制</>:<><Clipboard/>复制口令</>}</button>
        <button className="btn secondary" onClick={()=>{issue(undefined);fail("")}}>收起</button></div>
    </div>:writable&&<form className="writer-form" onSubmit={e=>{e.preventDefault();void setCode("issue")}}>
      <input aria-label="作者名" placeholder="填作者名，每人一个" value={name} maxLength={24} disabled={busy} onChange={e=>change(e.target.value)}/>
      <button className="btn primary" disabled={busy||!name.trim()||!people}>生成作者口令</button>
    </form>}
    {problem&&<p className="issue" role="alert">{problem} <button onClick={()=>{fail("");renew(i=>i+1)}}>刷新列表</button></p>}
    {!people&&!problem?<p role="status">正在读取作者…</p>:people?.map(p=><div key={p.id} className="writer-row">
      <span><strong>{p.name}</strong><small>{when(p.created)} 开通</small></span>
      {writable&&<div className="writer-buttons">
        <button className="btn secondary" disabled={busy||!!issued} onClick={()=>setCode("rotate",p)}>换口令</button>
        <button className="btn secondary" disabled={busy||!!issued} onClick={()=>setCode("revoke",p)}>停用</button></div>}
    </div>)}
  </section>
}

function reportText(rows:Report[]){
  // This is the published roster and its checked measures, never an editor export.
  const doc=JSON.stringify({task:"逐盘检查当前版本的主 C、名单、必备条件和战绩来源。给出可核对的体系绑定建议，缺证据就留空，等站主确认。",boards:rows},null,2);
  const url=URL.createObjectURL(new Blob([doc],{type:"application/json"}));
  const a=document.createElement("a");
  a.href=url;a.download="云顶笔记-已发布新稿巡查.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function ReviewDesk({request,writable,close,open}:{
  request:Request;writable:boolean;close:()=>void;open:(b:BoardInfo)=>void;
}){
  const [mode,show]=useState<"稿件"|"战绩"|"作者">("稿件");
  const [boards,list]=useState<BoardInfo[]>(),[rows,loaded]=useState<Report[]>(),[error,fail]=useState("");
  const [round,refresh]=useState(0);
  useEffect(()=>{
    let active=true;
    fail("");list(undefined);loaded(undefined);
    if(mode!=="作者")Promise.all([request("boards"),mode==="战绩"?request("research"):undefined]).then(([all,reports])=>{
      if(active){list(all);loaded(reports)}
    }).catch(e=>{if(active)fail(describe(e))});
    return ()=>{active=false};
  },[mode,round]);
  const articles=(boards??[]).filter(b=>b.author).sort((a,b)=>Number(!!b.unpublished)-Number(!!a.unpublished)||(b.received??0)-(a.received??0));
  const reports=rows?.filter(r=>r.status!=="unpublished");
  const verified=reports?.filter(r=>r.roster.length&&r.patch)||[];
  return <Panel title="作者与战绩" className="review-desk" busy={false} dirty={false} close={close} footer={
    mode==="战绩"&&verified.length?<><span>只导出已核对版本的公开名单与战绩</span>
      <button className="btn secondary" onClick={()=>reportText(verified)}><Download/>导出给 AI 巡查</button></>:null
  }>
    <nav aria-label="作者与战绩" className="writer-tabs">
      {(["稿件","战绩","作者"] as const).map((m,i)=><button key={m} aria-pressed={mode===m} onClick={()=>show(m)}>
        {["作者攻略","新稿战绩","作者口令"][i]}</button>)}
      {mode!=="作者"&&<button className="writer-refresh" onClick={()=>refresh(i=>i+1)} aria-label="刷新列表"><RefreshCw/></button>}
    </nav>
    {mode==="作者"?<AuthorCodes request={request} writable={writable}/>:
      error?<p role="alert" className="issue">{error} <button onClick={()=>refresh(i=>i+1)}>重试</button></p>:
      !boards?<p role="status">读取中…</p>:mode==="稿件"?
      <section>{articles.length?<>{articles.map(b=><button key={b.id} className="writer-row" onClick={()=>open(b)}>
          <span><strong>{b.title} · {b.name}</strong>
            <small>{b.author} · {b.unpublished?"待审核":b.draft?"已发布 · 另有站主草稿":"已发布"}{b.received?" · "+when(b.received):""}</small>
            {b.roster?.length?<HeroLine units={b.roster}/>:<small>{b.heroes}</small>}</span>
          <b>{b.unpublished?"审核旧稿":"查看攻略"} <ArrowRight/></b></button>)}</>:<div className="writer-empty">
          <BookOpen/><h2>还没有作者发布攻略</h2>
          <p>给作者一份独立口令，发布后就能在这里看棋盘。私稿仅作者可见。</p>
          <button className="btn secondary" onClick={()=>show("作者")}>管理作者口令</button>
        </div>}</section>:
      <section>{reports?.length?<><p>按已发布的棋盘查战绩。每个变阵分开统计。</p>
        {reports.map(r=>{
          const b=boards.find(b=>b.id===r.id);
          return <div className="writer-row" key={r.id}><span>
            <strong>{r.title} · {r.name}</strong>
            {!!r.roster.length&&<HeroLine units={r.roster}/>}
            <b>{labels[r.status]}{r.games!==null&&r.games>0?" · "+r.games+" 场":""}
              {r.mean!==null&&" · 均名 "+r.mean.toFixed(2)}
              {r.top4Rate!==null&&" · 前四 "+pct(r.top4Rate)}
              {r.winRate!==null&&" · 登顶 "+pct(r.winRate)}</b>
            <small>{[r.patch,r.level&&r.level+" 人口",r.sampledAt&&when(r.sampledAt)+" 采集（北京时间）"].filter(Boolean).join(" · ")}</small>
            {r.status==="empty"&&<small>核对名单和必备装。这个条件下还没有匹配对局。</small>}
            {r.status==="retry"&&<small>无需重复发布，稍后刷新查看。</small>}
            {r.status==="low"&&<small>{r.mean===null?"不足 50 场，只列场次。":"样本不足 100 场，暂不据此调整推荐。"}</small>}
          </span>{b&&<button className="btn secondary" onClick={()=>open(b)}>核对棋盘</button>}</div>
        })}</>:<p>暂无已发布的新攻略。新稿第一次发布后，这里会显示查数进度。</p>}</section>}
  </Panel>;
}
