import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ExternalLink, FileUp, Plus, Search, Send } from "lucide-react";
import { season, unitMap } from "@/data";
import { Board } from "@/components/Board";
import { inboxSources, readInboxFile, type InboxSource } from "@/domain/owner-inbox-sources";
import { addToSheet, cleanTopic, publicSentence, supplementTopic, topicStates, type SavedTopic, type TopicInsight, type TopicLineup, type TopicSummary } from "@/domain/owner-topics";
import { usedPopulation } from "@/domain/team";
import { expandSheet, type Sheet } from "@/domain/pilot-content";
import { NewGuide, Panel } from "./Authoring";
import { findBoard, type BoardInfo } from "./BoardPicker";
import type { Snapshot } from "./app";

type Context = {
  request: (path: string, body?: unknown) => Promise<any>; boards: BoardInfo[];
  open: (board: BoardInfo) => void; close: () => void;
};
type SyncRun = {channel:string;stamp:number;total:number;added:number};
type Config = { edition: string; build: string; names: Record<string,string>; rows: TopicSummary[]; sync:SyncRun[]; brief?:TopicInsight[] };
const batchTime=(stamp:number)=>new Date(stamp).toLocaleString("zh-CN",{
  month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Shanghai",hour12:false
});
const errorText = (e: unknown) => e instanceof Error ? e.message : "连接失败，请重试。";
const localDate = (date: string | number) => new Date(typeof date==="string"&&/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(date)
  ? date.replace(" ","T")+":00+08:00" : date);
const dateLabel = (date: string | number) => localDate(date).toLocaleDateString("zh-CN",{month:"numeric",day:"numeric",timeZone:"Asia/Shanghai"});
const proofTime=(line:string)=>line.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)/g,d=>{
  const time=new Date(d);
  return isNaN(+time)?d:time.toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Shanghai"})+" 北京时间";
});
function statusLabel(value:string) {
  return ({"修正口径":"核对统计条件","搁置":"收起","补战绩":"战绩更新","新发现":"首次发现"} as Record<string,string>)[value]??value;
}

function Lineup({lineup}:{lineup:TopicLineup}){
  const ids=lineup.roster;
  const count=ids?.length ? usedPopulation(ids.map(unitId=>({unitId}))) : 0;
  return <div className="topic-preview">
    <div className="topic-caption">
      <h2>{lineup.title}</h2>
      {count>0&&<small>{count} 人口{lineup.example?" · 分组代表盘":""}</small>}
    </div>
    {ids&&<Roster units={ids}/>}
    {lineup.change&&<b>{lineup.change}</b>}
  </div>;
}

function Insight({entry,choose,detail}:{entry:TopicInsight;detail?:boolean;choose?:(id:string)=>void}){
  const guide=(path?:string)=>path && /^\/guides\/[\w-]+(?:\?team=[\w-]+)?$/.test(path)
    ? "https://tftnotes.com"+path+(path.includes("?")?"&":"?")+"rum_ignore=1" : undefined;
  const link=guide(entry.href), main=guide(entry.mainHref);
  return <section className="topic-insight">
    {entry.lineup&&!detail&&<Lineup lineup={entry.lineup}/>}
    <strong>{entry.headline.replace(/(\d) (?=名|场|个百分点|位)/g,"$1\u00a0")}</strong>
    <div className="topic-statistics">{entry.lines.map((line,i)=><p key={i}>{line}</p>)}</div>
    <div className="topic-at">
      <small>{[entry.version,entry.rank,(entry.previousAt?batchTime(entry.previousAt)+" → ":"")+batchTime(entry.at)].filter(Boolean).join(" · ")}</small>
      {choose&&entry.uid&&<button onClick={()=>choose(entry.uid!)}>看选题<ArrowRight/></button>}
      {link&&<a href={link} target="_blank" rel="noreferrer">{main?"看变阵":entry.lineup?.example?"对照原盘":"看攻略"}<ExternalLink/></a>}
      {main&&<a href={main} target="_blank" rel="noreferrer">看主线<ExternalLink/></a>}
    </div>
  </section>;
}

const shelved = (row:TopicSummary) => row.status==="搁置"&&!row.board;
const blank = (): InboxSource => ({id:"manual."+crypto.randomUUID(),title:"",roster:[],target:"",status:"继续观察",
  proof:"",text:"",internal:"",saved:new Date().toISOString()});

function Roster({units}:{units:string[]}){
  return units.length ? <div className="topic-units">{units.map(id=>{
    const unit=unitMap.get(id);
    return <span key={id} title={unit?.name??id}><img src={unit?.image} alt=""/>{unit?.name??id}</span>;
  })}</div> : null;
}

function Evidence({proof,hasRoster,change}:{proof:string;hasRoster?:boolean;change?:string}){
  const lines=proof.split("\n").filter(line=>line&&line!==change&&!(hasRoster&&/^(?:\d+ 级样板|完整盘名单)　/.test(line)));
  return <div className="topic-proof">{lines.map((line,i)=><p key={i}>{line.split(/(https:\/\/[^\s]+)/g).map((part,k)=>{
    if(k%2===0)return proofTime(part);
    if(/^https:\/\/tftnotes\.com\/guides\/[\w-]+(?:\?team=[\w-]+)?(?:&rum_ignore=1)?$/.test(part))
      return <a key={k} href={part} target="_blank" rel="noreferrer">看原盘<ExternalLink/></a>;
    if(!/^https:\/\/www\.metatft\.com\/(?:player\/[a-z0-9]+\/[^/?\\]+\?match=[a-z0-9]+_\d+|(?:explorer\?|comps(?:\?|$))[^\\]*)$/i.test(part))return part;
    const match=part.includes("/player/");
    return <a key={k} href={part} target="_blank" rel="noreferrer">{match?"看战绩":"看数据"}<ExternalLink/></a>;
  })}</p>)}</div>;
}

function AutomaticEvidence({auto}:{auto:NonNullable<SavedTopic["auto"]>}){
  const [latest,...earlier]=auto.samples;
  const label=(channel:string)=>channel==="scout"?"高分复核":channel==="trend"?"阵容趋势":"固定名单";
  return <div className="topic-auto">
    {latest&&<><strong>{label(latest.channel)} · {batchTime(latest.at)}</strong><Evidence proof={latest.proof}/></>}
    {auto.info&&<Evidence proof={auto.info}/>}
    {!!auto.matches.length&&<Evidence proof={auto.matches.slice(0,3).join("\n")}/>}
    {auto.matches.length>3&&<details><summary>其余 {auto.matches.length-3} 条战绩</summary>
      <Evidence proof={auto.matches.slice(3).join("\n")}/></details>}
    {!!earlier.length&&<details><summary>此前 {earlier.length} 批</summary>
      {earlier.map(s=><div key={s.channel+s.at}><strong>{label(s.channel)} · {batchTime(s.at)}</strong><Evidence proof={s.proof}/></div>)}
    </details>}
  </div>;
}

function MergeTopic({topic,boards,open,request,close}:Context&{topic:SavedTopic}){
  const [term,search]=useState("");
  const [chosen,pick]=useState(()=>findBoard(boards,topic.doc.target));
  const [view,display]=useState<Snapshot>();
  const [field,select]=useState("notes"),[error,fail]=useState(""),[busy,wait]=useState(false);
  const [attempt]=useState(()=>crypto.randomUUID());
  const leaving=useRef(false);
  const loading=!!chosen&&!view&&!error;
  const options=boards.filter(b=>!term||term.trim().toLowerCase().split(/\s+/).every(t=>
    (b.title+" "+b.name+" "+b.heroes+" "+b.href).toLowerCase().includes(t))||findBoard([b],term)===b);
  useEffect(()=>{
    if(!chosen){display(undefined);fail("");return}
    let active=true;
    display(undefined);fail("");select("notes");
    request("state/"+chosen.id).then((s:Snapshot)=>{
      if (!active)return;
      if(s.board.team.id!==chosen.id || s.current.conflict || s.draft?.conflict)fail("目标有版本冲突，请先在原盘核对。");
      else display(s);
    }).catch(e=>{if(active)fail(errorText(e))});
    return ()=>{active=false};
  },[chosen]);
  let after:Sheet|undefined, issue="";
  const base=view&&expandSheet((view.draft??view.current).layout,view.board.sheet);
  if(base)try{after=addToSheet(base,field,topic.doc)}catch(e){issue=errorText(e)}
  const before=base&&(field==="notes"?base.notes:base.copy[field]);
  const ready=!!(chosen&&view&&after&&view.board.team.id===chosen.id);
  async function stage(){
    if(!chosen||!view||!ready||busy)return;
    fail("");wait(true);
    try {
      await request("save/"+chosen.id,{action:"draft",scope:view.board.scope,operation:attempt,
        revision:view.revision,baseline:view.board.baseline,layout:after,
        topic:{uid:topic.uid,revision:topic.revision,field}});
      leaving.current=true;open(chosen);
    } catch(e){fail(errorText(e));wait(false)}
  }
  return <Panel title="补入已有攻略" dirty={false} busy={busy} leaving={leaving} close={close} footer={<>
    <span role="status" className={error||issue?"issue":""}>{error||issue||(loading?"正在核对原盘…":field==="notes"?"只改这张盘的说明":"这段文案在同篇棋盘间共享")}</span>
    <button className="btn secondary" onClick={close} disabled={busy}>返回选题</button>
    <button className="btn primary" disabled={busy||!ready} onClick={stage}>保存到攻略草稿 <ArrowRight/></button>
  </>}>
    <fieldset disabled={busy}>
      <label>目标棋盘<input type="search" placeholder="搜攻略、英雄或粘贴攻略链接" value={term} onChange={e=>{
        const value=e.target.value;search(value);pick(findBoard(boards,value));
      }}/></label>
      <select aria-label="选择目标棋盘" value={chosen?.id??""} onChange={e=>pick(boards.find(b=>b.id===e.target.value))}>
        <option value="">{options.length?"选择攻略和棋盘":"没有匹配的棋盘"}</option>
        {options.map(b=><option value={b.id} key={b.id}>{b.title} · {b.name}{b.draft?" （已有草稿）":""}</option>)}
      </select>
      {view&&<label>写入位置<select value={field} onChange={e=>select(e.target.value)}>
        <option value="notes">本盘说明</option>
        {Object.entries(view.board.fields??{}).filter(([k])=>!["p_title","p_board"].includes(k)).map(([k,[,label]])=>
          <option key={k} value={k}>{label} · 整篇</option>)}
      </select></label>}
      <div className="topic-copy">
        <strong>{view?.draft?"合并预览 · 沿用已有草稿":view?"合并预览":"新增文案"}</strong>
        <p>{before?.trimEnd()}<mark>{after?(field==="notes"?after.notes:after.copy[field]).slice(before?.trimEnd().length??0):topic.doc.text}</mark></p>
      </div>
    </fieldset>
  </Panel>;
}

export function ReleasePreview({state,sheet,changes,close,publish,writer}:{
  writer?:boolean;
  state:Snapshot;sheet:Sheet;changes:string[];close:()=>void;publish:()=>void;
}){
  const {board}=state;
  return <Panel title={writer?"交稿预览":"发布预览"} busy={false} dirty={false} close={close} footer={<>
    <span>{writer?"只交站主审核，提交后只读":"只发布棋盘和攻略文案"}</span>
    <button className="btn secondary" onClick={close}>返回编辑</button>
    <button className="btn primary" onClick={publish}><Send/>{writer?"确认交稿":"确认发布"}</button>
  </>}>
    <div className={"release-copy"+(board.created?" release-new":"")}>
      <h2>{sheet.copy.p_title||board.title} · {sheet.copy.p_board||board.team.name}</h2>
      {board.created?<div className="draft-formation"><div className="read-board">
        <Board pieces={sheet.pieces} data={season} readOnly selectedId={null} targeting={null} onCell={()=>{}}/>
      </div></div>:<Roster units={sheet.pieces.map(p=>p.unitId)}/>}
      {!!changes.length&&<small>{changes.join("、")}</small>}
      <div><strong>本盘说明</strong><p>{sheet.notes||"未填写"}</p></div>
      {Object.entries(board.fields??{}).map(([k,[,name]])=>!["p_title","p_board"].includes(k)&&sheet.copy[k]?
        <div key={k}><strong>{name}</strong><p>{sheet.copy[k]}</p></div>:null)}
    </div>
  </Panel>;
}

export function TopicDesk(props:Context&{initial?:string;writable:boolean}){
  const {request,open,boards,initial,writable,close}=props;
  const [config,configure]=useState<Config>(), [item,pick]=useState<SavedTopic>();
  const [doc,edit]=useState<InboxSource>(), [batch,preview]=useState<InboxSource[]>();
  const [step,setStep]=useState<"new"|"merge">();
  const [term,search]=useState(""),[hint,say]=useState(""),[error,fail]=useState("");
  const [detail,showDetail]=useState(false), [busy,wait]=useState(true);
  const [writeProof,note]=useState(false);
  const [showShelved,setShelved]=useState(false);
  const [summary,showSummary]=useState(false);
  const file=useRef<HTMLInputElement>(null),pane=useRef<HTMLDivElement>(null),evidence=useRef<HTMLDivElement>(null);
  const lock=useRef(false),leaving=useRef(false);
  const dirty=!!doc&&!batch&&(item ? JSON.stringify(doc)!==JSON.stringify(item.doc) :
    !!(doc.title||doc.internal||doc.text||doc.proof));
  const leave=()=>!dirty||confirm("放弃这份选题尚未保存的修改？");
  const archived=item&&item.build!==config?.build;
  const frozen=busy||!writable||!!batch||!!archived;
  const ready=doc?.status==="补充变阵"||doc?.status==="试写新阵";
  const update=(value:Partial<InboxSource>)=>{edit(d=>d&&({...d,...value}));fail("");say("")};
  const bound=boards.find(b=>b.id===item?.board);
  const matched=doc?.target?findBoard(boards,doc.target):undefined;
  function select(source?:InboxSource,saved?:SavedTopic,focus=true){
    showSummary(false);pick(saved);edit(source);note(false);showDetail(focus);
    setShelved(!!saved&&shelved(saved));
    if(pane.current)pane.current.scrollTop=0;
  }
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;wait(true);fail("");say("");
    try{await action()}catch(e){fail(errorText(e))}finally{wait(false);lock.current=false}
  }
  function openBrief(focus:boolean){
    if(!leave())return;
    select(undefined,undefined,focus);
    showSummary(true);say("");fail("");
  }
  async function read(uid?:string,focus=false,opening=false){
    const data:Config=await request("inbox");
    if(opening&&!uid&&data.brief?.length){
      configure(data);openBrief(true);return;
    }
    const direct=data.rows.find(r=>r.uid===uid);
    const chosen=direct??data.rows.find(r=>!shelved(r));
    const saved:SavedTopic|undefined=chosen?await request("inbox/"+chosen.uid):undefined;
    configure(data);preview(undefined);search("");select(saved?.doc,saved,focus&&!!direct);
    return saved;
  }
  useEffect(()=>{void run(async()=>{await read(initial,!!initial,true)})},[]);
  async function save(proceed=false){
    if(!config||!doc)return;
    let current=item;
    const checked=cleanTopic(doc,config.names);
    if(proceed)publicSentence(checked);
    if(!item||dirty){
      const r=await request("inbox",{build:config.build,doc:checked,uid:item?.uid,revision:item?.revision,
        closeByOwner:checked.status==="搁置"&&item?.status!=="搁置"});
      if(checked.status==="搁置"&&!item?.board&&item?.status!=="搁置"){
        await read();say("已收起，可在「已收起」中恢复");return;
      }
      current=await read(r.uid,true);
      say("已存入选题箱");
    }
    if(proceed&&current&&!current.board)setStep(current.doc.status==="试写新阵"?"new":"merge");
  }
  function present(items:InboxSource[],partial=false){
    if(!items.length){say("本批暂无线索");return}
    preview(items);search("");select(items[0],undefined,false);
    if(partial)say("仅部分来源可用");
  }
  async function collect(){
    if(!config||!leave())return;
    const data=await request("inbox/collect");
    if(config.build!==data.build)throw Error("版本已更新，请刷新后收集。");
    present(data.items,data.partial);
  }
  async function review(input:File){
    if(!config||!leave())return;
    if(input.size>32*1024*1024)throw Error("文件超过 32 MB，请导出选题备份。");
    const docs=inboxSources(readInboxFile(await input.text()),config);
    if(docs.length>500)throw Error("单次最多导入 500 条选题。");
    present(docs);
  }
  const taken=new Map(config?.rows.filter(r=>r.build===config.build).map(r=>[r.source,r]));
  const pending=batch?.filter(r=>!taken.has(r.id))??[];
  async function importItems(inputs:InboxSource[]){
    if(!config||!inputs.length)return;
    let uid="",count=0;
    try{
      const encoder=new TextEncoder();
      for(let i=0;i<inputs.length;){
        const entries:InboxSource[]=[];
        let bytes=0;
        while(i<inputs.length&&entries.length<25){
          bytes+=encoder.encode(JSON.stringify(inputs[i])).length;
          if(bytes>380000){
            if(!entries.length)throw Error("单条选题过长。");
            break;
          }
          entries.push(inputs[i++]);
        }
        say("正在收录 "+i+" / "+inputs.length);
        const result=await request("inbox",{build:config.build,entries});
        uid ||= result.uid;
        count+=result.count;
      }
      await read(uid,true);
      say("新收录 "+count+" 条"+(count<inputs.length||batch&&inputs.length===pending.length&&batch.length>inputs.length?" · 已有选题保留原稿":""));
    }catch(e){say("");throw Error("已收录 "+count+" 条，重试会跳过已有稿件。"+errorText(e))}
  }
  function back(){
    void run(async()=>{if(leave())await read(item?.uid)});
  }
  const previewFor=(r:TopicSummary)=>config?.brief?.find(b=>b.uid===r.uid)?.lineup??r.lineup;
  const brief=config?.brief;
  const sourceRow=config?.rows.find(r=>r.uid===item?.uid);
  const current=item&&sourceRow&&sourceRow.revision===item.revision&&sourceRow.observed===item.observed?sourceRow:undefined;
  if(step&&item){
    const previous=()=>{setStep(undefined);void run(async()=>{await read(item.uid,true)})};
    // Starting a guide is explicit. Prefill the displayed example only in this
    // draft, without turning a trend observation into a fixed-board query.
    const sample=current&&previewFor(current);
    const seed=!item.doc.roster.length&&sample?.example&&sample.roster
      ? {...item,doc:{...item.doc,roster:sample.roster}} : item;
    return step==="new"?<NewGuide {...props} initial={[]} topic={seed} close={previous}/>:
      <MergeTopic {...props} topic={item} close={previous}/>;
  }
  const shelvedCount=config?.rows.filter(shelved).length??0;
  const query=term.trim().toLowerCase();
  const namesFor=(ids?:string[])=>ids?.map(id=>config?.names[id]).join(" ")??"";
  const groupNames={new:"今天首次发现",updated:"今天战绩更新",older:"此前及其他"};
  const menu=batch?.map(d=>({key:d.id,title:d.title,status:taken.has(d.id)?"已收录":statusLabel(d.status),
    sub:d.saved,active:d.id===doc?.id,signal:"",keywords:namesFor(d.roster.length?d.roster:d.representativeIds),group:""}))??
    config?.rows.filter(r=>query||shelved(r)===showShelved).map(r=>{
      const lineup=previewFor(r);
      const group=query||showShelved?"":groupNames[r.activity??"older"];
      return {key:r.uid,title:lineup?.title??r.title,status:r.progress??(shelved(r)?"已收起":statusLabel(r.status)),
        sub:shelved(r)?r.updated:r.observed??r.firstAt??r.updated,active:r.uid===item?.uid,group,
        signal:r.build===config.build&&!shelved(r)?(r.insight?.high?"前四 ≥ 60%":r.status==="继续观察"?r.insight?.tag:""):"",
        keywords:[r.title,r.status,r.signal,r.insight?.tag,namesFor(lineup?.roster)].join(" ")};
    }).sort((a,b)=>Object.values(groupNames).indexOf(a.group)-Object.values(groupNames).indexOf(b.group))??[];
  const options=menu.filter(m=>!query||[m.title,m.status,m.signal,m.keywords].join(" ").toLowerCase().includes(query));
  const choose=(id:string,focus=true)=>{
    if(dirty&&item?.uid===id){setShelved(shelved(item));showDetail(focus);return}
    if(!leave())return;
    void run(async()=>{
      if(batch)select(batch.find(d=>d.id===id));
      else {const saved:SavedTopic=await request("inbox/"+id); select(saved.doc,saved,focus)}
    });
  };
  function switchList(next:boolean){
    if(showShelved===next)return;
    // Browsing the other list must not replace an unsaved note in the editor.
    if(dirty){setShelved(next);return}
    const first=config?.rows.find(r=>shelved(r)===next);
    if(first)choose(first.uid,false);
    else select(undefined,undefined,false);
  }
  const known=doc&&batch&&taken.get(doc.id);
  async function supplement(){
    if(!known||!doc)return;
    const saved=await read(known.uid,true);
    if(!saved||saved.uid!==known.uid)throw Error("选题已更新，请重新打开。");
    const combined=supplementTopic(saved,doc);
    if(JSON.stringify(combined)===JSON.stringify(saved.doc)){say("原稿已有这些资料");return}
    edit(combined);say("已补到原稿，核对后保存");
  }
  const auto=item?.auto;
  const discovery=brief?.find(e=>e.uid===current?.uid&&!!e.uid);
  const insight=current&&doc?.status===item?.status&&doc?.text===item?.doc.text
    ? discovery??current.insight : undefined;
  const sample=current?previewFor(current):undefined;
  const units=doc?.roster.length?doc.roster:sample?.roster??doc?.representativeIds;
  const example=!!units?.length&&!doc?.roster.length;
  const label=example&&sample&&doc?.title===current?.title?sample.title:doc?.title;
  const lineup=label?{title:label,roster:units,example}:undefined;
  const timing=current&&[
    current.firstAt&&"首次发现 "+dateLabel(current.firstAt),
    current.observed&&current.observed!==insight?.at&&"最近战绩 "+batchTime(current.observed)
  ].filter(Boolean).join(" · ");
  const editProof=doc&&!frozen&&<button onClick={()=>note(!writeProof)}>{writeProof?"收起编辑":doc.proof?"编辑依据":"添加依据"}</button>;
  const matches=new Set(doc?.proof.match(/https:\/\/www\.metatft\.com\/player\/[a-z0-9]+\/[^/?\\\s]+\?match=[a-z0-9]+_\d+/gi)).size+(auto?.matches.length??0);
  const change=doc?.proof.match(/^下[^\n]{1,45}[，,]上[^\n]{1,45}$/m)?.[0]||auto?.change;
  const total=batch?.length??config?.rows.length??0;
  const title=batch?"收录预览":"选题箱";
  // An initial read can be dismissed. Keep protecting edits, imports and saves once loaded.
  return <Panel title={title} dirty={dirty} busy={busy&&!!config} leaving={leaving} close={close} className={"owner-topics"+(detail?" topic-reading":"")} footer={<>
    <span className={error?"issue":""} role={error?"alert":"status"}>{error||hint||(busy?"正在读取…":!writable?"当前只读":batch?
      pending.length+" 条新选题 · 已有 "+(batch.length-pending.length)+" 条":dirty?"选题尚未保存":archived?"旧版本选题 · 只读":item?.progress?
        "攻略"+item.progress:"仅站主可见")}</span>
    {error&&!busy&&<button className="btn secondary" onClick={back}>重新读取</button>}
    {batch?<><button className="btn secondary" disabled={busy} onClick={back}>返回</button>
      {known?<><button className="btn secondary only-topic" disabled={busy} onClick={()=>void run(async()=>{await read(known.uid,true)})}>看原稿</button>
        <button className="btn secondary only-topic" disabled={busy||!writable} onClick={()=>void run(supplement)}>补资料</button></>:
      doc&&pending.length>1&&<button className="btn secondary only-topic" disabled={busy||!writable} onClick={()=>void run(()=>importItems([doc]))}>只收这条</button>}
      {pending.length>0&&<button className="btn primary" disabled={busy||!writable} onClick={()=>void run(()=>importItems(pending))}>收录全部 {pending.length}</button>}</>:
      doc&&<>
        {!archived&&writable&&<button className={"btn only-topic "+(ready&&!bound?"secondary":"primary")} disabled={busy||(!dirty&&!!item)||!doc.title.trim()}
          onClick={()=>void run(()=>save())}>保存选题</button>}
        {bound?<button className="btn primary only-topic" disabled={busy} onClick={()=>{if(leave()){leaving.current=true;open(bound)}}}>打开攻略 <ArrowRight/></button>:
          ready&&!item?.board&&!archived&&writable&&<button className="btn primary only-topic" disabled={busy||!doc.title.trim()||!doc.text.trim()}
            onClick={()=>void run(()=>save(true))}>{doc.status==="试写新阵"?"起草新攻略":"补入攻略"} <ArrowRight/></button>}
      </>}
  </>}>
    <div className="topic-rail">
      <div className="topic-search"><Search/><input type="search" aria-label="搜索选题" disabled={!config}
        placeholder={config?"搜索全部 "+total+" 条选题":busy?"正在读取选题…":"选题未加载"} value={term} onChange={e=>search(e.target.value)}/></div>
      {!batch&&config&&writable&&<div className="topic-sources">
        <button onClick={()=>void run(collect)} disabled={busy}><Search/>阵容发现</button>
        <button onClick={()=>file.current?.click()} disabled={busy}><FileUp/>导入早报</button>
        <button onClick={()=>{if(leave()){select(blank());say("");fail("")}}} disabled={busy}><Plus/>手记</button>
        <input hidden ref={file} type="file" aria-label="选题资料" accept=".html,.json,text/html,application/json" onChange={e=>{
          const input=e.target.files?.[0]; e.target.value=""; if(input)void run(()=>review(input));
        }}/>
      </div>}
      {!batch&&!!config?.sync?.length&&<details className="topic-receipts">
        <summary>采集记录 · {batchTime(Math.max(...config.sync.map(run=>run.stamp)))}</summary>
        {config.sync.map(run=><div className="topic-sync" key={run.channel}>
        <span>{run.channel==="scout"?"高分复核":run.channel==="exact"?"完整盘":"趋势"} {batchTime(run.stamp)}</span>
        <span>{[run.added&&"新增 "+run.added,run.total>run.added&&"补充 "+(run.total-run.added)].filter(Boolean).join(" · ")||"无新增"}</span>
        </div>)}
      </details>}
      {!batch&&!!shelvedCount&&!query&&<div className="topic-lists" role="group" aria-label="选题列表">
        <button type="button" aria-pressed={!showShelved} disabled={busy} onClick={()=>switchList(false)}>选题 {total-shelvedCount}</button>
        <button type="button" aria-pressed={showShelved} disabled={busy} onClick={()=>switchList(true)}>已收起 {shelvedCount}</button>
      </div>}
      <div className="topic-menu">
        {!batch&&!showShelved&&!query&&!!brief?.length&&<button className="topic-first" aria-current={summary}
          onClick={()=>openBrief(true)} disabled={busy}><strong>本期发现 · {brief.length}</strong>
          <span>{brief[0].headline}</span></button>}
        {showShelved&&!query&&!batch&&<p className="topic-restore">打开选题，改为「继续观察」并保存即可恢复。</p>}
        {options.map((m,i)=><Fragment key={m.key}>
          {m.group&&m.group!==options[i-1]?.group&&<h3>{m.group} · {options.filter(x=>x.group===m.group).length}</h3>}
          <button aria-current={m.active} onClick={()=>choose(m.key)} disabled={busy}>
          <strong>{m.title}</strong><span><em>{m.status}{m.signal&&<b>{m.signal}</b>}</em>{dateLabel(m.sub)}</span>
        </button></Fragment>)}
        {!busy&&!options.length&&<small>{!total?"暂无选题":query?"没有匹配的选题":"暂无选题"}</small>}
      </div>
    </div>
    <div className="topic-pane" ref={pane}>
      {summary&&brief?.length?<div className="topic-brief">
        <button className="topic-back" type="button" disabled={busy} onClick={()=>showDetail(false)}><ArrowLeft/>选题列表</button>
        {brief.map((entry,i)=><Insight key={i} entry={entry} choose={busy?undefined:choose}/>)}
      </div>:!doc?<div className="topic-empty"><h2>{busy?"正在读取…":total?"选择一条选题":"还没有选题"}</h2>
        {!busy&&!total&&writable&&<p>日更后自动收录，也可新建手记。</p>}</div>:
      <>
        <button className="topic-back" type="button" disabled={busy} onClick={()=>{if(dirty)back();else showDetail(false)}}><ArrowLeft/>选题列表</button>
        {lineup&&<Lineup lineup={lineup}/>}
        {timing&&<small className="topic-time">{timing}{!insight&&" · 北京时间"}</small>}
        {item&&shelved(item)&&<p className="topic-restore">{item.doc.shelvedByOwner?"站主手动收起":"已收起"}
          {item.doc.reason&&" · "+item.doc.reason}。{!archived&&writable&&"改为「继续观察」并保存即可恢复。"}</p>}
        {doc.id.startsWith("trend.")&&!units?.length&&<p className="topic-restore">这批只有分组战绩，没有完整名单。</p>}
        {insight&&<Insight entry={insight} detail/>}
        {(change||bound||matched||doc.proof||auto)&&<div className="topic-origin">
          <div>{change?<strong>{change}</strong>:!bound&&!matched&&!timing&&(doc.proof||auto)&&<small>{dateLabel(doc.saved)} · {statusLabel(doc.status)}</small>}
            {(bound||matched)&&<small>{bound?"关联攻略":"原攻略"}　{(bound||matched)?.title} · {(bound||matched)?.name}</small>}</div>
          {(doc.proof||auto)&&<button type="button" onClick={()=>{evidence.current?.focus({preventScroll:true});evidence.current?.scrollIntoView({block:"start"})}}>
            {matches?matches+" 条战绩":"战绩与依据"}<ArrowDown/></button>}
        </div>}
        {!batch&&!archived&&
        <div className="topic-meta">
          <input aria-label="选题名称" placeholder="填写选题名称" maxLength={96} value={doc.title} disabled={frozen} onChange={e=>update({title:e.target.value})}/>
          <select aria-label="处理方式" value={doc.status} disabled={frozen||!!item?.board} onChange={e=>update({status:e.target.value})}>
            {topicStates.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </div>}
        {doc.status==="搁置"&&!frozen&&!item?.board&&<label>收起原因（可选）<input aria-label="收起原因" maxLength={160}
          value={doc.reason??""} onChange={e=>update({reason:e.target.value})}/></label>}
        {(doc.text||!frozen)&&<label>玩家文案<textarea rows={2} aria-label="玩家文案" disabled={frozen||!!item?.board} value={doc.text} maxLength={4000}
          placeholder="写进攻略的进场、搜牌或换人建议" onChange={e=>update({text:e.target.value})}/></label>}
        {(doc.internal||!frozen)&&<label>站主备注<textarea rows={3} aria-label="站主备注" disabled={frozen} value={doc.internal} maxLength={4000}
          placeholder="记录判断和待核实的问题" onChange={e=>update({internal:e.target.value})}/></label>}
        <div className="topic-evidence" tabIndex={-1} ref={evidence} key={doc.id}>
          <div><strong>战绩与依据</strong>{!auto&&editProof}</div>
          {auto&&<AutomaticEvidence auto={auto}/>}
          {auto&&<div className="topic-manual">
            {!!doc.proof&&<strong>原有依据{Number.isFinite(+localDate(doc.saved))?" · "+batchTime(+localDate(doc.saved))+" 录入":""}</strong>}
            {editProof}
          </div>}
          {writeProof?<textarea autoFocus rows={6} aria-label="战绩与依据" disabled={frozen} value={doc.proof} maxLength={12000}
            placeholder="记录来源、场数，或粘贴 MetaTFT 战绩链接" onChange={e=>update({proof:e.target.value})}/>:<Evidence proof={doc.proof} hasRoster={!!doc.roster.length} change={change}/>}
        </div>
      </>}
    </div>
  </Panel>;
}
