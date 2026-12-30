import {useRef,useState,useEffect,useMemo, type ComponentProps} from "react";
import {createRoot} from "react-dom/client";
import {ArrowLeft,BookOpen,Check,Eye,FilePlus2,History,Inbox,Plus,Undo2,LogOut,Pencil,Users} from "lucide-react";
import {GuideList, type HomeWorkspace} from "@/components/GuideList";
import {RecommendationPlacement} from "@/components/RecommendationPlacement";
import {parseGuideFilters} from "@/domain/guide-reading";
import {type HomeFields} from "@/domain/owner-content";
import {tierPlacementLabels,type TierPlacementGroup} from "@/domain/tier-placements";
import {visitorReturn} from "../pilot/visitor-return";
import {NewGuide,Panel} from "../pilot/Authoring";
import {BoardDirectory,type BoardInfo} from "../pilot/BoardPicker";
import {TopicDesk} from "../pilot/Topics";
import {ReviewDesk} from "../pilot/ReviewDesk";


type Request=(path:string,data?:unknown,csrf?:string)=>Promise<any>;
type Entry={version:number;created?:number;fields:HomeFields};
type State={fields: HomeFields; draft:boolean; revision:number; versions:Entry[];guest:string;csrf:string;writable:boolean};
type Projection=Pick<ComponentProps<typeof GuideList>,"index"|"template"|"patch"> & Pick<HomeWorkspace,"family"|"core">;
type Feed=HomeWorkspace["releases"];
type Desk="topics"|"guides"|"new"|"review";
const deskNames={review:"作者与战绩",topics:"选题箱",guides:"攻略管理",new:"新建攻略"};
const key=(value:unknown)=>JSON.stringify(value);
const message=(error:unknown)=>error instanceof Error?error.message:"读取失败，请重试。";
const here=()=>new URLSearchParams(location.search);
async function readLive(guest:string):Promise<Feed> {
  const res=await fetch(guest+"/api/public/changes?edition=s19-live",{credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(6500)});
  if(!res.ok)throw Error("读不到主站已发布的改动，请刷新。");
  return res.json();
}
function Workspace({api,state:initial,live,model}:{api:Request;state:State;live:Feed;model:Projection}){
  const [state,load]=useState(initial),[fields,set]=useState(initial.fields),[history,show]=useState<Entry>();
  const [entered,enter]=useState(false);
  const [preview,view]=useState(false),[undo,stack]=useState<HomeFields[]>([]);
  const [busy,wait]=useState(false),[error,fail]=useState(""),[hint,say]=useState("");
  const [active,open]=useState<HomeWorkspace["active"]>();
  const [desk,visit]=useState<Desk>();
  const [boards,list]=useState<BoardInfo[]>();
  const [deskError,report]=useState("");
  const [source]=useState(()=>location.search);
  const [filters]=useState(()=>parseGuideFilters(Object.fromEntries(here())));
  const [clock]=useState(Date.now);
  const operation=useRef<{key:string;value:string}|undefined>(undefined),lock=useRef(false);
  const fieldsRef=useRef(fields);
  fieldsRef.current=fields;
  const dirty=key(fields)!==key(state.fields),reading=preview||!!history,editing=entered&&state.writable&&!reading;
  const published=state.versions[0];
  const shown=!entered?published.fields:history?.fields??fields;
  const releases=useMemo(()=>({...live,home:{version:state.revision,fields:shown}}),[live,state.revision,shown]);
  const back=visitorReturn(source,state.guest,"/");
  const request=(path:string,data?:unknown)=>api(path,data,state.csrf);
  function leaveDesk(){
    if(location.hash==="#"+desk)window.history.replaceState(window.history.state,"",location.pathname+location.search);
    visit(undefined);report("");
  }
  async function goToDesk(next:Desk){
    if(lock.current||desk||(!state.writable&&next==="new"))return;
    if(dirty){
      if(history){fail("请先返回编辑，保存当前修改。");return}
      if(!confirm("首页有未保存的修改。先保存为私有草稿，再打开"+deskNames[next]+"？"))return;
      if(!await save("draft"))return;
    }
    list(undefined);visit(next);report("");open(undefined);
  }
  useEffect(()=>{
    const initial=location.hash.slice(1);
    if(initial==="topics"||initial==="guides"||initial==="review"||initial==="new")void goToDesk(initial);
  },[]);
  useEffect(()=>{
    if(!desk||desk==="new"||desk==="review"||boards||deskError)return;
    let active=true;
    api("boards").then(data=>{if(active)list(data)}).catch(e=>{if(active)report(message(e))});
    return ()=>{active=false};
  },[api,desk,boards,deskError]);
  function openBoard(board:BoardInfo,copy=false){
    const target=new URL(board.href,location.origin);
    if(target.origin!==location.origin||!target.pathname.startsWith("/guides/")){report("找不到这篇攻略，请重新打开。");return}
    if(copy)target.hash="copy";
    location.assign(target.href);
  }
  function change(data:Partial<HomeFields>){
    if(!editing||lock.current)return;
    const previous=fieldsRef.current,next={...previous,...data};
    if(key(next)===key(previous))return;
    fieldsRef.current=next;
    stack(old=>[...old.slice(-49),previous]);
    set(next);fail("");say("");
  }
  useEffect(()=>{
    if(!dirty&&!busy)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty,busy]);
  useEffect(()=>{
    const at=Number(new URLSearchParams(source).get("at"));
    if(at>0)window.scrollTo({top:at,behavior:"instant"});
  },[source]);
  function cancel(){
    if(dirty&&!confirm("放弃这次未保存的调整？已保存的草稿不受影响。"))return;
    set(state.fields);stack([]);open(undefined);show(undefined);view(false);say("");fail("");
  }
  async function save(action:"draft"|"publish"|"restore"){
    if(lock.current||!state.writable)return;
    if(action!=="draft"&&!confirm(action==="restore"?"将这个首页版本恢复并发布？当前草稿将被替换。":"确认发布当前首页的全部调整？游客刷新后即可看到。"))return;
    lock.current=true;wait(true);fail("");say("");
    const input={revision:state.revision,action,fields:history?undefined:fields,target:history?.version};
    if(operation.current?.key!==key(input))operation.current={key:key(input),value:crypto.randomUUID()};
    try{
      const result=await api("home",{...input,operation:operation.current.value},state.csrf);
      const next:State=await api("home");
      if(next.revision!==result.version)throw Error("另一窗口已有更新。当前修改已保留，请核对后再继续。");
      load(next);set(next.fields);stack([]);show(undefined);open(undefined);view(false);
      if(action==="draft"){say("草稿已保存 · 游客不可见");return true}
      try{
        const check=(await readLive(state.guest)).home;
        if(check?.version!==next.revision||key(check.fields)!==key(next.fields))throw Error();
        say("已发布 · 主站已核对");
      }catch{fail("已提交发布，暂时无法核对主站，请勿重复发布。")}
    }catch(e){fail(message(e))}finally{wait(false);lock.current=false}
  }
  const controls:HomeWorkspace={
    active,editing,busy,working:shown,published:published.fields,unsaved:dirty,conflict:busy,
    addFeatured:()=>open({kind:"addRecommendation",featured:true}),
    family:model.family,core:model.core,releases,
    change,open:(kind,entry)=>open({kind,entry}),persist:async()=>{await save("draft")},bannerAction:!editing?null:<button className="owner-page-flag home-caption" onClick={()=>open({kind:"intro"})}>
      <Pencil size={15}/>改标题</button>,
    renderPanel:({choices,project,tierConditionName,tierMove})=>{
      if(!active)return null;
      const close=()=>open(undefined),id=active.entry?.split(":").at(-1)??"";
      const rows=fields.recommendations??[],condition=fields.tierConditions?.[id];
      const placement=active.kind==="addRecommendation"||active.kind==="recommendations";
      const caption=active.kind==="history"?"首页发布历史":active.kind==="intro"?"首页标题与介绍":placement?
        (id?"调整推荐":active.featured?"加入首页「推荐」栏":"添加或调整推荐"):tierConditionName??"梯队设置";
      return <div className="pilot manager-panels"><Panel title={caption} dirty={false} busy={busy} close={close} className="home-adjust"
        footer={placement?null:<button className="btn secondary" onClick={close}>{active.kind==="history"?"关闭":"返回首页"}</button>}>
        {active.kind==="intro"?<div className="page-caption">
          <label>标题栏<input value={fields.bannerTitle??"阵容笔记"} maxLength={24} onChange={e=>change({bannerTitle:e.target.value})}/></label>
          <label>介绍标题<input value={fields.introTitle} maxLength={120} onChange={e=>change({introTitle:e.target.value})}/></label>
          <label>首页介绍<textarea rows={4} value={fields.intro} maxLength={1800} onChange={e=>change({intro:e.target.value})}/></label>
          <label>介绍位置<select value={fields.blocks?.[0]} onChange={e=>change({blocks:e.target.value==="intro"?["intro","recommendations"]:["recommendations","intro"]})}>
            <option value="intro">推荐之前</option><option value="recommendations">推荐之后</option></select></label>
        </div>:active.kind==="history"?<div className="page-versions">{state.versions.map(v=><button key={v.version} disabled={v.version===published.version} onClick={()=>{show(v);close()}}>
          {v.version?"第 "+v.version+" 版 · "+new Date(v.created!).toLocaleString("zh-CN"):"恢复自动排版"}{v===published?" · 生效中":""}</button>)}</div>:
        placement?<RecommendationPlacement manage choices={choices} rows={rows} project={project} initialTeam={id||undefined}
          initialGroup={active.featured?"featured":undefined}
          apply={next=>{change({recommendations:next});close()}} close={close}/>:
        tierMove&&<div className="page-caption"><label>所在梯队<select value={tierMove.group} onChange={e=>{
          const group=e.target.value as TierPlacementGroup;tierMove.move(group,tierMove.sizes[group]);
        }}>{Object.entries(tierPlacementLabels).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label>
        <label>上榜条件<input maxLength={18} value={typeof condition==="string"?condition:""} onChange={e=>change({tierConditions:{...fields.tierConditions,[id]:e.target.value}})}/></label>
        {tierMove.moved&&<button onClick={tierMove.reset}>恢复自动排序</button>}</div>}
      </Panel></div>;
    }
  };
  function follow(e:React.MouseEvent){
    const a=(e.target as HTMLElement).closest("a");
    if(!a||e.defaultPrevented||a.origin!==location.origin)return;
    const target=new URL(a.href);
    if(a.pathname==="/"&&target.searchParams.get("ownerEdit")==="1")return;
    if(a.pathname.startsWith("/guides/")){
      target.searchParams.delete("ownerEdit");
      target.searchParams.delete("back");
      const back=target.pathname+target.search+target.hash;
      target.searchParams.set("ownerEdit","1");
      target.searchParams.set("back",back);
      a.href=target.href;
    }else if(a.pathname!=="/"||a.hash==="")a.href=state.guest+a.pathname+a.search+a.hash;
  }
  const info=error||hint||(history?"历史预览":dirty?"未保存":state.draft?(entered?"已存草稿":"另有草稿"):"与主站一致");
  return <div className="owner-workspace">
    {desk&&<div className="pilot manager-panels">
      {desk==="review"?<ReviewDesk request={request} writable={state.writable} close={leaveDesk} open={b=>openBoard(b)}/>:
        desk==="new"?<NewGuide request={request} initial={[]} close={leaveDesk} open={b=>openBoard(b)}/>:
        !boards||deskError?<Panel title={deskNames[desk]} dirty={false} busy={false} close={leaveDesk} footer={null}>
          {deskError?<p role="alert">{deskError} <button onClick={()=>report("")}>重试</button></p>:<p role="status">正在读取攻略…</p>}
        </Panel>:desk==="topics"?<TopicDesk request={request} boards={boards} writable={state.writable}
          close={leaveDesk} open={b=>openBoard(b,true)}/>:
          <div className="board-picker"><BoardDirectory boards={boards} review={()=>visit("review")} close={leaveDesk} onSwitch={b=>openBoard(b)}/></div>}
    </div>}
    <header className="workspace-strip"><div>
      <a href={back}><ArrowLeft/>回主站</a>
      <strong>{!entered?"站主首页":history?"历史预览":preview?"游客预览":"编辑首页"}</strong>
      <span role="status" className={error?"issue":""}>{info}</span>
      <nav aria-label="站主管理" className="workspace-desk">
        <button disabled={busy} onClick={()=>goToDesk("topics")}><Inbox/>选题箱</button>
        <button disabled={busy} onClick={()=>goToDesk("guides")}><BookOpen/>攻略管理</button>
        <button disabled={busy} onClick={()=>goToDesk("review")}><Users/>作者与战绩</button>
        {state.writable&&<button disabled={busy} onClick={()=>goToDesk("new")}><FilePlus2/>新建攻略</button>}
      </nav>
      <nav aria-label="首页操作" className="workspace-actions">
        {!entered&&state.writable&&<button className="home-pencil fill" onClick={()=>enter(true)}><Pencil/>编辑本页</button>}
        {editing&&<><button disabled={busy} onClick={()=>open({kind:"addRecommendation"})}><Plus/>加推荐</button>
          <button disabled={busy||!undo.length} onClick={()=>{set(undo.at(-1)!);stack(old=>old.slice(0,-1));say("");fail("")}}><Undo2/>撤销</button>
          <button disabled={!dirty||busy} onClick={cancel}>取消</button>
          <button disabled={busy} onClick={()=>open({kind:"history"})}><History/>历史</button></>}
        {entered&&state.writable&&<button disabled={busy} onClick={()=>{show(undefined);view(!reading);open(undefined)}}><Eye/>{reading?"返回编辑":"预览"}</button>}
        {editing&&<button className="line" disabled={!dirty||busy} onClick={()=>save("draft")}>保存草稿</button>}
        {entered&&state.writable&&<button className="fill" disabled={busy||(!history&&!dirty&&!state.draft)} onClick={()=>save(history?"restore":"publish")}>
          <Check/>{history?"确认恢复并发布":"发布首页"}</button>}
        {editing&&<button disabled={busy||dirty} onClick={()=>{enter(false);say("");open(undefined)}}>退出编辑</button>}
      </nav>
      <button className="workspace-logout" aria-label="退出登录" title="退出登录" disabled={busy||dirty} onClick={async()=>{
        try{await api("logout",{},state.csrf);location.reload()}catch(e){fail(message(e))}
      }}><LogOut/></button>
    </div></header>
    <main className="home-library" onClick={follow}>
      <GuideList index={model.index} template={model.template} initial={filters} patch={model.patch} checkedAt={clock} workspace={controls}/>
    </main>
  </div>
}
export function mount(root:HTMLElement,api:Request) {
  const sheet=document.createElement("link");sheet.rel="stylesheet";sheet.href="/api/home/view.css";
  const styles=new Promise<void>((resolve,reject)=>{sheet.onload=()=>resolve();sheet.onerror=()=>reject(Error("首页样式载入失败。"))});
  document.head.append(sheet);
  const app=createRoot(root);
  let closed=false;
  void Promise.all([api("home"),api("home/view"),styles]).then(async([state,model])=>{
    const live=await readLive(state.guest);
    if((live.home?.version??0)!==state.versions[0].version)throw Error("主站刚有更新，请刷新后再编辑。");
    if(!closed)app.render(<Workspace api={api} state={state} model={model} live={live}/>);
  }).catch(e=>{if(!closed)app.render(<main className="pilot-login"><p role="alert">{message(e)}</p>
    <button onClick={()=>location.reload()}>重新打开</button> <a href="/#topics">选题箱</a> · <a href="/">攻略管理</a></main>)});
  return ()=>{closed=true;app.unmount();sheet.remove()};
}
