import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, X, Check, ExternalLink, FileUp } from "lucide-react";
import { season, unitMap, unitLabel } from "@/data";
import { akaliForms, usedPopulation } from "@/domain/team";
import { guideDraftCategories as categories, type GuideDraft } from "@/domain/guide-draft";
import { GuideDraftPreview, maxDraftBytes, parseGuideDraft } from "./GuideDraftPreview";
import type { BoardInfo } from "./BoardPicker";
import type { SavedTopic } from "@/domain/owner-topics";
import type { HomeFields } from "@/domain/owner-content";
import { tierPlacementLabels, type TierPlacementGroup } from "@/domain/tier-placements";

type Request=(path:string,data?:unknown)=>Promise<any>;
type Common={request:Request;close:()=>void};
const errorText=(e:unknown)=>e instanceof Error?e.message:"连接失败，请重试。";

export function Panel({title,dirty,busy,close,children,footer,leaving,className=""}:{className?:string;leaving?:{current:boolean};title:string;dirty:boolean;busy:boolean;close:()=>void;children:ReactNode;footer:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal()},[]);
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const ask=(e:BeforeUnloadEvent)=>{if(leaving?.current)return;e.preventDefault();e.returnValue=true};
    window.addEventListener("beforeunload",ask);
    return ()=>window.removeEventListener("beforeunload",ask);
  },[dirty,busy,leaving]);
  function dismiss(){
    if(!busy&&(!dirty||confirm("有修改尚未保存，放弃这些修改并关闭？")))close();
  }
  return <dialog className={"author "+className} ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();dismiss()}}>
    <header><h2>{title}</h2><button aria-label="关闭" disabled={busy} onClick={dismiss}><X/></button></header>
    <div className="author-body">{children}</div>
    <footer>{footer}</footer>
  </dialog>;
}
const costs = [0,...new Set(season.units.map(u => u.cost).sort((a,b) => a-b))];
export function NewGuide({request,close,initial,open,topic}:{initial:string[];open:(b:BoardInfo)=>void;topic?:SavedTopic}&Common){
  const roster = topic?.doc.roster ?? [];
  const [title,setTitle] = useState(""), [customName,setName] = useState<string>(), [manualCategory,setCategory] = useState<string>();
  const [term,search] = useState(""), [cost,filter] = useState(0), [selected,choose] = useState<string[]>(roster);
  const [importing,setImporting] = useState(false), [source,setSource] = useState(""), [preview,setPreview] = useState<GuideDraft>();
  const [error,fail] = useState(""), [busy,wait] = useState(false);
  const [id] = useState(() => crypto.randomUUID());
  const leaving = useRef(false), creating = useRef(false), file = useRef<HTMLInputElement>(null);
  const titleInput = useRef<HTMLInputElement>(null), nameInput = useRef<HTMLInputElement>(null);
  const units = season.units.filter(u => (!cost || u.cost === cost) &&
    [u.name,u.nameEn,...u.aliases].some(n => n.toLowerCase().includes(term.trim().toLowerCase())));
  const population = usedPopulation(selected.map(unitId => ({unitId})));
  const category = manualCategory ?? (population >= 9 ? categories[1] : categories[0]);
  const name = customName ?? (population ? population + "级成型" : "成型阵容");
  const manualDirty = !!(title || selected.join() !== roster.join() || customName !== undefined || manualCategory !== undefined);
  const invalid = population > 10 ? "上阵人口不能超过 10。" :
    akaliForms.every(u => selected.includes(u)) ? "请只保留一种阿卡丽形态。" : "";
  const ready = importing ? !!preview : !!(title.trim() && name.trim() && population && !invalid);
  const missing = !importing && population && !invalid && (!title.trim() ? "攻略标题" : !name.trim() ? "棋盘名称" : "");
  function select(next:string[]){ choose(next); fail(""); }
  function remove(u:string){ select(selected.filter(k => k !== u)); }
  function resetRoster(){
    if (!selected.length || confirm("替换已选英雄？已填的标题和分类会保留。")) select(topic ? roster : initial);
  }
  function inspect(text:string){
    fail(""); setPreview(undefined);
    try { setPreview(parseGuideDraft(text)); }
    catch(e){ fail(errorText(e)); }
  }
  async function readFile(input:HTMLInputElement){
    const picked = input.files?.[0];
    input.value = "";
    if (!picked) return;
    setPreview(undefined); wait(true); fail("");
    try {
      if (picked.size > maxDraftBytes) throw Error("文件超过 64 KB，请选择单份攻略 JSON。");
      const text = await picked.text();
      setSource(text); inspect(text);
    } catch(e){ fail(e instanceof DOMException ? "文件读取失败，请重新选择或粘贴 JSON。" : errorText(e)); }
    finally { wait(false); }
  }
  async function submit(){
    if (!ready || busy || creating.current) return;
    if ((importing ? manualDirty : source) &&
      !confirm(importing ? "创建导入草稿后，未保存的手写内容会丢失。继续？" : "创建手写草稿后，未保存的导入内容会丢失。继续？")) return;
    creating.current = true; wait(true); fail("");
    try {
      // The reference sample and player details stay in this tab, including on retries.
      const {review: _private, ...draft} = preview ?? {};
      const created = await request("create", importing ? {id,draft} : {id,title,name,category,units:selected,
        ...(topic && {topic:{uid:topic.uid,revision:topic.revision,field:"notes"}})});
      leaving.current = true;
      open(created);
    } catch(e){ leaving.current = creating.current = false; fail(errorText(e)); wait(false); }
  }
  const hint = importing ? (preview ? "战绩只供核对，发布后按成稿重查。" : "文件和战绩仅在本页预览。") :
    invalid || (population ? population + " 人口 · " + category + "，创建后人数和分类固定。" : "选英雄后可摆盘、写攻略。");
  return <Panel className="new-guide" leaving={leaving} title="新建攻略" close={close}
    dirty={manualDirty || !!source} busy={busy} footer={<>
      <span role="status" className={error || (!importing && invalid) ? "issue" : ""}>{error || hint}</span>
      {importing && !preview ?
        <button className="btn primary" disabled={busy || !source.trim()} onClick={() => inspect(source)}>
          {busy ? "正在读取…" : "预览草稿"} <ArrowRight/></button> :
        missing ? <button className="btn primary" disabled={busy} onClick={() => {
          const field = title.trim() ? nameInput.current : titleInput.current;
          field?.focus(); field?.scrollIntoView({block:"center"});
        }}>填写{missing} <ArrowRight/></button> :
        <button className="btn primary" disabled={busy || !ready} onClick={submit}>
          {busy ? "正在创建…" : importing ? "确认创建私有草稿" : "创建草稿"} <ArrowRight/></button>}
    </>}>
    <fieldset disabled={busy}>
      {!topic && <div className="new-guide-toolbar">
        <div className="new-guide-modes" role="group" aria-label="新建方式">
          {["手写攻略","导入 AI 草稿"].map((label,i) => <button key={label} aria-pressed={importing === !!i}
            onClick={() => {setImporting(!!i); fail("");}}>{label}</button>)}
        </div>
        {importing && <div className="author-row draft-file">
          <strong>{preview ? "私有预览" : "AI CLI 草稿"}</strong>
          <input ref={file} type="file" hidden accept=".json,application/json" aria-label="选择 AI 草稿文件"
            onChange={e => void readFile(e.currentTarget)}/>
          {preview && <button onClick={() => {setPreview(undefined); fail("");}}>修改 JSON</button>}
          <button className="btn secondary" onClick={() => file.current?.click()}><FileUp/>{preview ? "换文件" : "选择 JSON 文件"}</button>
        </div>}
      </div>}
      {importing ? <>
        {preview ? <GuideDraftPreview draft={preview}/> : <label>粘贴草稿 JSON
          <textarea className="draft-source" aria-label="粘贴草稿 JSON" autoComplete="off" spellCheck={false} rows={9} value={source}
            placeholder="粘贴 AI CLI 生成的 tft-guide-draft/v1 文件内容" onChange={e => {setSource(e.target.value); fail("");}}/>
        </label>}
      </> : <>
        {topic && <div className="topic-copy"><strong>本盘说明</strong><p>{topic.doc.text}</p></div>}
        <div className="guide-manual">
          <section className="guide-picker">
            <div className="author-row"><strong aria-live="polite">上阵英雄 · {population}/10 人口</strong>
              {!!(topic ? roster : initial).length &&
                <button onClick={resetRoster}>{topic ? "恢复选题名单" : "带入当前盘英雄"}</button>}</div>
            <div className="chosen">{selected.map(u => <button key={u} onClick={() => remove(u)} aria-label={"移除" + unitMap.get(u)?.name}>
              <img alt="" src={unitMap.get(u)?.image}/><span>{unitMap.get(u)?.name}</span><X/></button>)}
              {!selected.length && <small>点选英雄上阵，再点可移除。</small>}</div>
            <div className="roster-filter"><input type="search" aria-label="搜索上阵英雄" placeholder="搜索英雄" value={term} onChange={e => search(e.target.value)}/>
              {costs.map(n => <button key={n} aria-pressed={cost === n} onClick={() => filter(n)}>{n ? n+"费" : "全部"}</button>)}</div>
            <div className="roster" key={cost+":"+term}>{units.map(u => {
              const on = selected.includes(u.id);
              const conflict = akaliForms.some(id => id === u.id) && akaliForms.some(id => selected.includes(id));
              const blocked = !on && (conflict || population + usedPopulation([{unitId:u.id}]) > 10);
              const {base,form} = unitLabel(u);
              return <button key={u.id} aria-pressed={on} title={blocked ? conflict ? "已上阵另一种阿卡丽形态" : "人口不足" : u.name+" · "+u.cost+"费"}
                disabled={blocked} onClick={() => on ? remove(u.id) : select([...selected,u.id])}>
                <img alt="" src={u.image}/>{base}{form && <small>{form}</small>}{on && <Check/>}</button>;
            })}{!units.length && <div className="roster-empty">没有匹配的英雄<button onClick={() => {filter(0); search("");}}>清空筛选</button></div>}</div>
          </section>
          <div className="guide-settings" onChange={() => fail("")}>
            <label>攻略标题<input ref={titleInput} placeholder="例：爵士金克丝" maxLength={42} value={title} onChange={e => setTitle(e.target.value)}/></label>
            <label>棋盘名称<input ref={nameInput} maxLength={24} value={name} onChange={e => setName(e.target.value)}/></label>
            <label>分类<select value={category} onChange={e => setCategory(e.target.value)}>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
            <small>只新建草稿，原盘保持不变。</small>
          </div>
        </div>
      </>}
    </fieldset>
  </Panel>;
}

type Version={version:number;created?:number;fields:HomeFields};
type Home={revision:number;fields:HomeFields;draft:boolean;versions:Version[];tiers:[string,string,string][]};
type Rule=NonNullable<HomeFields["recommendations"]>[number];
const tabs=["首页介绍","站主推荐","全部攻略","梯队速览"] as const;
const links=["/","/?rec=auto","/?sort=category","/?view=tier-wall"];
const groups={featured:"推荐",fast8:"84",fast9:"95",reroll:"低费慢搜",heroAugment:"英雄强化"};
const keyOf=(o:object)=>JSON.stringify(o);
function change<T>(rows:Record<string,T>|undefined,id:string,value?:T){
  const next={...rows};
  if(value===undefined||value==="")delete next[id];else next[id]=value;
  return next;
}
export function HomeEditor({boards,request,close,guest,current}:{boards:BoardInfo[];guest:string;current:string}&Common){
  const [state,load]=useState<Home>(),[edit,set]=useState<HomeFields>(),[history,preview]=useState<Version>();
  const [index,tab]=useState(0),[term,search]=useState(""),[id,select]=useState(current);
  const [busy,wait]=useState(false),[error,fail]=useState(""),[hint,say]=useState("");
  const operation=useRef<{key:string;value:string}|undefined>(undefined);
  function accept(home:Home){load(home);set(home.fields);preview(undefined)}
  useEffect(()=>{request("home").then(accept).catch(e=>fail(errorText(e)))},[]);
  const dirty=!!edit&&keyOf(edit)!==keyOf(state!.fields);
  const fields=history?.fields??edit;
  function patch(data:Partial<HomeFields>){set({...edit!,...data});say("");fail("")}
  const available=boards.filter(b=>!b.unpublished&&(index!==3||state?.tiers.some(([k])=>k===b.id)));
  const list=available.filter(b=>(b.title+b.name+b.heroes).toLowerCase().includes(term.trim().toLowerCase()));
  const selected=list.find(b=>b.id===id)??list[0];
  const team=selected?.id;
  const tier=state?.tiers.find(([k])=>k===team);
  const slot=tier?.[1]??team;
  const place=fields?.tierPlacements?.[slot];
  const rule=fields?.recommendations?.find(r=>r.teamId===team);
  const condition=fields?.tierConditions?.[team];
  function setRule(next?:Partial<Rule>){
    const rows=(fields?.recommendations??[]).filter(r=>r.teamId!==team);
    if(next)rows.unshift({sectionId:selected.section,teamId:team,...rule,...next});
    patch({recommendations:rows});
  }
  async function save(action:"draft"|"publish"|"restore"){
    if(!state||busy)return;
    if(action!=="draft"&&!confirm(action==="restore"?"恢复这个首页版本并发布？现有首页草稿将被替换。":"确认发布全部首页修改？游客刷新后即可看到。"))return;
    wait(true);fail("");say("");
    const input={revision:state.revision,action,fields:history?undefined:edit,target:history?.version};
    if(operation.current?.key!==keyOf(input))operation.current={key:keyOf(input),value:crypto.randomUUID()};
    try{
      const result=await request("home",{...input,operation:operation.current.value});
      const home:Home=await request("home");
      accept(home);
      if(home.revision!==result.version){say("有更新的版本，已重新载入。");return}
      if(action==="draft"){say("首页草稿已保存，游客看不到。");return}
      say("已保存，正在核对游客版…");
      try{
        const r=await fetch(guest+"/api/public/changes?edition=s19-live",{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(5000)});
        const live=(await r.json()).home;
        if(!r.ok||live?.version!==result.version||keyOf(live.fields)!==keyOf(home.fields))throw Error();
        say("已生效 · 游客数据已核对");
      }catch{say("已保存，请打开游客页核对，无需重复发布。")}
    }catch(e){fail(errorText(e))}finally{wait(false)}
  }
  return <Panel title="首页排版" close={close} dirty={dirty} busy={busy} footer={<>
    <span role="status" className={error?"issue":""}>{error||hint||(history?"正在预览历史记录":dirty?"有未保存的首页修改":state?.draft?"未发布的首页草稿":"修改只影响首页")}</span>
    {history?<button className="btn primary" onClick={()=>save("restore")} disabled={busy}>恢复并发布</button>:<>
      <button className="btn secondary" disabled={!dirty||busy} onClick={()=>save("draft")}>保存草稿</button>
      <button className="btn primary" disabled={busy||(!dirty&&!state?.draft)} onClick={()=>save("publish")}>保存并发布</button></>}</>}>
    {!fields||!state?<p>{error?"请关闭后重新打开。":"正在读取首页…"}</p>:<>
    <div className="author-row home-history"><select aria-label="首页发布历史" value={history?.version??"edit"} disabled={busy}
      onChange={e=>preview(state.versions.slice(1).find(v=>String(v.version)===e.target.value))}>
      <option value="edit">{state.draft?"编辑草稿":"当前排版"} · 发布历史</option>
      {state.versions.slice(1).map(v=><option key={v.version} value={v.version}>{v.version?"第 "+v.version+" 版 · "+new Date(v.created!).toLocaleString("zh-CN"):"初始排版"}</option>)}</select>
      <a href={guest+links[index]} target="_blank" rel="noreferrer">查看已发布版 <ExternalLink/></a></div>
    <div className="home-tabs">{tabs.map((t,i)=><button key={t} aria-pressed={index===i} onClick={()=>{tab(i);search("")}}>{t}</button>)}</div>
    <fieldset disabled={busy||!!history}>
      {index===0?<div className="home-fields">
        <label>介绍位置<select value={fields.blocks?.[0]} onChange={e=>patch({blocks:e.target.value==="intro"?["intro","recommendations"]:["recommendations","intro"]})}>
          <option value="intro">推荐之前</option><option value="recommendations">推荐之后</option></select></label>
        <label>介绍标题<input value={fields.introTitle} maxLength={120} placeholder="例如，本周上分思路" onChange={e=>patch({introTitle:e.target.value})}/></label>
        <label>首页介绍<textarea rows={4} maxLength={1800} placeholder="标题和介绍都留空时隐藏" value={fields.intro} onChange={e=>patch({intro:e.target.value})}/></label>
      </div>:<>
        <div className="home-pick"><input type="search" aria-label="搜索首页棋盘" value={term} placeholder="搜阵容或英雄" onChange={e=>search(e.target.value)}/>
          <select aria-label="选择首页棋盘" value={team??""} onChange={e=>select(e.target.value)}>
            {list.map(b=><option key={b.id} value={b.id}>{b.title} · {b.name}</option>)}</select></div>
        {!team?<p>没有匹配的已发布棋盘。{index===3&&"此处只列出梯队速览已有的代表盘。"}</p>:
        index===1?<div className="home-fields">
          <label>推荐方式<select value={rule?.override??""} onChange={e=>{
            const override=e.target.value as Rule["override"];
            if(!override)setRule();
            else if(override==="exclude")patch({recommendations:[...(fields.recommendations??[]).filter(r=>r.teamId!==team),{sectionId:selected.section,teamId:team,override}]});
            else setRule({override,group:rule?.group??"featured",position:rule?.position??1});
          }}><option value="">自动推荐</option><option value="pin">固定位置</option><option value="include">加入推荐</option><option value="exclude">移出推荐</option></select></label>
          {rule&&rule.override!=="exclude"&&<>
          <div className="guide-meta">
            <label>分组<select value={rule.group} onChange={e=>setRule({group:e.target.value as Rule["group"],position:1})}>{Object.entries(groups).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
            <label>组内顺序<select value={rule.position} onChange={e=>setRule({position:Number(e.target.value)})}>{Array.from({length:rule.group==="featured"?9:rule.group==="heroAugment"?2:8},(_,i)=><option key={i} value={i+1}>第 {i+1} 位</option>)}</select></label>
            <label>评级<select value={rule.tier??""} onChange={e=>setRule({tier:(e.target.value||undefined) as Rule["tier"]})}><option value="">自动</option>{["OP","S+","S","S-","A+","A","A-","B","C"].map(t=><option key={t}>{t}</option>)}</select></label>
          </div>
          <div className="home-pick">{(["timing","upgrade"] as const).map(k=><label key={k}>{k==="timing"?"何时玩":"如何提升"}<textarea rows={2} maxLength={240} value={rule[k]??""} onChange={e=>setRule({[k]:e.target.value||undefined})}/></label>)}</div></>}
          <small>发布后在「本版推荐 → 综合推荐」查看。「稳前四」和「冲第一」仍按战绩排序。</small>
        </div>:index===2?<div className="home-fields">
          <label>卡片说明<textarea rows={3} maxLength={240} value={fields.cardNotes?.[team]??""}
            onChange={e=>patch({cardNotes:change(fields.cardNotes,team,e.target.value)})}/></label><small>选中棋盘作为封面时显示。清空恢复默认说明。</small>
        </div>:<div className="home-fields">
          <div className="home-pick"><label>梯队<select value={place?.tier??""} onChange={e=>patch({tierPlacements:change(fields.tierPlacements,slot,e.target.value?{tier:e.target.value as TierPlacementGroup,position:1}:undefined)})}>
            <option value="">自动分档</option>{Object.entries(tierPlacementLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          {place&&place.tier!=="unranked"&&<label>组内顺序<input type="number" min={1} max={500} value={place.position||""} onChange={e=>patch({tierPlacements:change(fields.tierPlacements,slot,{...place,position:Number(e.target.value)})})}/></label>}</div>
          <label>条件标签<input maxLength={18} placeholder="例如，开局有转职" value={typeof condition==="string"?condition:""} onChange={e=>patch({tierConditions:change(fields.tierConditions,team,e.target.value)})}/></label>
          <small>只列出已有代表盘。自动分档为 {tierPlacementLabels[tier?.[2] as TierPlacementGroup]}，按费用查看时仍按均名排序。</small>
        </div>}
      </>}
    </fieldset></>}
  </Panel>;
}
