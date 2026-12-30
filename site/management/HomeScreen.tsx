import {useRef,useState,useEffect,useMemo, type ComponentProps} from "react";
import {createRoot} from "react-dom/client";
import {ArrowLeft,Check,Eye,History,Plus,Undo2,LogOut,Pencil} from "lucide-react";
import {GuideList, type HomeWorkspace} from "@/components/GuideList";
import {RecommendationPlacement} from "@/components/RecommendationPlacement";
import {parseGuideFilters} from "@/domain/guide-reading";
import {type HomeFields} from "@/domain/owner-content";
import {tierPlacementLabels,type TierPlacementGroup} from "@/domain/tier-placements";
import {visitorReturn} from "../pilot/visitor-return";
import {Panel} from "../pilot/Authoring";


type Request=(path:string,data?:unknown,csrf?:string)=>Promise<any>;
type Entry={version:number;created?:number;fields:HomeFields};
type State={fields: HomeFields; draft:boolean; revision:number; versions:Entry[];guest:string;csrf:string;writable:boolean};
type Projection=Pick<ComponentProps<typeof GuideList>,"index"|"template"|"patch"> & Pick<HomeWorkspace,"family"|"core">;
type Feed=HomeWorkspace["releases"];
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
      if(action==="draft"){say("草稿已保存 · 游客不可见");return}
      try{
        const check=(await readLive(state.guest)).home;
        if(check?.version!==next.revision||key(check.fields)!==key(next.fields))throw Error();
        say("已发布 · 主站已核对");
      }catch{fail("已提交发布，暂时无法核对主站，请勿重复发布。")}
    }catch(e){fail(message(e))}finally{wait(false);lock.current=false}
  }
  const controls:HomeWorkspace={
    active,editing,busy,working:shown,published:published.fields,unsaved:dirty,conflict:busy,
    family:model.family,core:model.core,releases,
    change,open:(kind,entry)=>open({kind,entry}),persist:()=>save("draft"),bannerAction:!editing?null:<button className="owner-page-flag home-caption" onClick={()=>open({kind:"intro"})}>
      <Pencil size={15}/>改标题</button>,
    renderPanel:({choices,project,tierConditionName,tierMove})=>{
      if(!active)return null;
      const close=()=>open(undefined),id=active.entry?.split(":").at(-1)??"";
      const rows=fields.recommendations??[],condition=fields.tierConditions?.[id];
      const placement=active.kind==="addRecommendation"||active.kind==="recommendations";
      const caption=active.kind==="history"?"首页发布历史":active.kind==="intro"?"首页标题与介绍":placement?"调整推荐":tierConditionName??"梯队设置";
      return <div className="pilot manager-panels"><Panel title={caption} dirty={false} busy={busy} close={close} className="home-adjust"
        footer={<>{placement&&id&&<button className="btn secondary" onClick={()=>{
          change({recommendations:rows.filter(r=>r.teamId!==id)});close();
        }}>恢复自动推荐</button>}
        <button className="btn secondary" onClick={close}>{placement||active.kind==="history"?"关闭":"返回首页"}</button></>}>
        {active.kind==="intro"?<div className="page-caption">
          <label>标题栏<input value={fields.bannerTitle??"阵容笔记"} maxLength={24} onChange={e=>change({bannerTitle:e.target.value})}/></label>
          <label>介绍标题<input value={fields.introTitle} maxLength={120} onChange={e=>change({introTitle:e.target.value})}/></label>
          <label>首页介绍<textarea rows={4} value={fields.intro} maxLength={1800} onChange={e=>change({intro:e.target.value})}/></label>
          <label>介绍位置<select value={fields.blocks?.[0]} onChange={e=>change({blocks:e.target.value==="intro"?["intro","recommendations"]:["recommendations","intro"]})}>
            <option value="intro">推荐之前</option><option value="recommendations">推荐之后</option></select></label>
        </div>:active.kind==="history"?<div className="page-versions">{state.versions.map(v=><button key={v.version} disabled={v.version===published.version} onClick={()=>{show(v);close()}}>
          {v.version?"第 "+v.version+" 版 · "+new Date(v.created!).toLocaleString("zh-CN"):"恢复自动排版"}{v===published?" · 生效中":""}</button>)}</div>:
        placement?<RecommendationPlacement choices={choices} rows={rows} project={project} initialTeam={id||undefined}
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
  const info=error||hint||(history?"历史预览":dirty?"未保存":state.draft?"已存草稿":"与主站一致");
  return <div className="owner-workspace">
    <header className="workspace-strip"><div>
      <a href={back}><ArrowLeft/>回主站</a>
      <strong>{!entered?"站主 · 首页":history?"历史预览":preview?"游客预览":"编辑首页"}</strong>
      <span role="status" className={error?"issue":""}>{info}</span>
      <nav>
        {!entered&&state.writable&&<button className="home-pencil line" onClick={()=>enter(true)}><Pencil/>编辑本页</button>}
        {editing&&<><button disabled={busy} onClick={()=>open({kind:"addRecommendation"})}><Plus/>加推荐</button>
          <button disabled={busy||!undo.length} onClick={()=>{set(undo.at(-1)!);stack(old=>old.slice(0,-1));say("");fail("")}}><Undo2/>撤销</button>
          <button disabled={!dirty||busy} onClick={cancel}>取消</button>
          <button disabled={busy} onClick={()=>open({kind:"history"})}><History/>历史</button></>}
        {entered&&state.writable&&<button disabled={busy} onClick={()=>{show(undefined);view(!reading);open(undefined)}}><Eye/>{reading?"返回编辑":"预览"}</button>}
        {editing&&<button className="line" disabled={!dirty||busy} onClick={()=>save("draft")}>保存草稿</button>}
        {entered&&state.writable&&<button className="fill" disabled={busy||(!history&&!dirty&&!state.draft)} onClick={()=>save(history?"restore":"publish")}>
          <Check/>{history?"确认恢复并发布":"发布首页"}</button>}
        {editing&&<button disabled={busy||dirty} onClick={()=>{enter(false);say("");open(undefined)}}>退出编辑</button>}
        <button aria-label="退出登录" title="退出登录" disabled={busy||dirty} onClick={async()=>{
          try{await api("logout",{},state.csrf);location.reload()}catch(e){fail(message(e))}
        }}><LogOut/></button>
      </nav>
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
  }).catch(e=>{if(!closed)app.render(<p role="alert">{message(e)} <button onClick={()=>location.reload()}>重新打开</button></p>)});
  return ()=>{closed=true;app.unmount();sheet.remove()};
}
