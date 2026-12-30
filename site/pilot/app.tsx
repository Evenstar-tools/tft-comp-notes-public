import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { HomeEditor,NewGuide } from "./Authoring";
import { ReviewDesk, WriterHome, type AuthorSession } from "./ReviewDesk";
import { FilePlus2, PanelsTopLeft, Check, ExternalLink, History, Link2, LogOut, Move, Save, Send, Undo2, Inbox } from "lucide-react";
import { TopicDesk, ReleasePreview } from "./Topics";
import { Board } from "@/components/Board";
import { BrandMark } from "@/components/Glyphs";
import { BoardPicker, findBoard, type BoardInfo } from "./BoardPicker";
import { visitorReturn } from "./visitor-return";
import { ReadGuide } from "./ReadGuide";
import { Pencil, ArrowLeft, Eye } from "lucide-react";
import { Inspector, differences, CompareText } from "./Inspector";
import { isSheet, expandSheet, sameSheet, needsSample, mergeSheet, type Sheet, type Catalog } from "@/domain/pilot-content";
import { guideTraitCounts, guideBoardName } from "@/domain/guide-reading";
import {season} from "@/data";
import { traitGroup, movePiece } from "@/domain/team";
import { boardLayout, type BoardLayout } from "@/domain/published-board-layout";
import { changesPath, pilot, pilotLink, projectChange, scope } from "@/domain/position-pilot";
import type { Team } from "@/domain/types";

const online=document.documentElement.hasAttribute("data-manager");
type Version = { version: number; created?: number; layout: Sheet; conflict?: boolean };
export type Snapshot = {
  topic?:string; submitted?:boolean; publishBlocked?:boolean;
  job?:{attempt:number;failed:number;due:number}; sample?:{counts:number[];patch:string};
  baseLayout?:Sheet;
  board: { created?:boolean;scope:string;href:string;fields?:Record<string,[string,string]>; title: string; team: Team; baseline: string; base: BoardLayout; sheet: Sheet; catalog: Catalog };
  guest: string; extended?:boolean; revision: number; csrf: string; current: Version; draft: Version | null; versions: Version[]; writable: boolean;
};
type Job = { action: "draft" | "publish" | "resolve" | "restore"; operation: string; baseline: string;
  revision: number; scope: string; layout?: BoardLayout; target?: number };
const label = (v: number) => v ? "第 " + v + " 版" : "部署底稿";
const time = (ts?: number) => ts ? new Date(ts).toLocaleString("zh-CN", { hour12: false }) : "";
const message = (e: unknown) => e instanceof Error ? e.message : "暂时无法连接，请重试。";
class Failure extends Error {
  status: number;
  constructor(status: number, reason: string) { super(reason); this.status = status; }
}
async function api(path: string, data?: unknown, csrf?: string) {
  const res = await fetch("/api/" + path, { cache: "no-store", signal: AbortSignal.timeout(path.startsWith("inbox")||path==="research"?13000:8000),
    ...data ? { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf ?? "" },
      body: JSON.stringify(data) } : {} });
  const result = await res.json();
  if (!res.ok) throw new Failure(res.status, result.error);
  return result;
}

const editingHome=online && location.pathname==="/" && new URLSearchParams(location.search).get("ownerEdit")==="1";
const fromReader=online && location.pathname.startsWith("/guides/") && new URLSearchParams(location.search).get("ownerEdit")==="1";
const illustration=fromReader&&new URLSearchParams(location.search).get("phase")==="preview";
function HomeMount(){
  const root=useRef<HTMLDivElement>(null);
  const [failed,fail]=useState(false);
  useEffect(()=>{
    let closed=false, dispose:(()=>void)|undefined;
    const url="/api/home/view.js";
    import(/* @vite-ignore */ url).then(screen=>{
      if(!closed)dispose=screen.mount(root.current!,api);
    }).catch(()=>fail(true));
    return ()=>{closed=true;dispose?.()};
  },[]);
  return failed?<main className="pilot-login"><p role="alert">首页编辑载入失败。</p>
    <button onClick={()=>location.reload()}>重试</button> <a href="/#topics">选题箱</a> · <a href="/">攻略管理</a></main>:
    <div ref={root}><p role="status">正在打开主站首页…</p></div>;
}

function App() {
  const [panel,show]=useState<"create"|"home"|"topics"|"release"|"review">();
  const [writer,setWriter]=useState<AuthorSession>();
  const [ownList,showOwn]=useState(false);
  const latest=useRef(0);
  async function refreshBoards(){
    const generation=++latest.current;
    const list:BoardInfo[]=await api("boards");
    if(generation===latest.current)setBoards(list);
    return list;
  }
  const [homeReady,setHomeReady]=useState(false);
  const launch=useRef(online?location.hash:"");
  const [state, setState] = useState<Snapshot>();
  const [layout, setLayout] = useState<Sheet>();
  const [selected, select] = useState<string | null>(null);
  const [undo, setUndo] = useState<Sheet[]>([]);
  const [focus, setFocus] = useState("");
  const [tab,setTab] = useState<React.ComponentProps<typeof Inspector>["active"]>(online&&location.hash==="#copy"?"攻略文案":"装备与星级");
  const [readerEditing,edit]=useState(!fromReader);
  const [preview,view]=useState(false);
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState<Version>();
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [login, setLogin] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [retry, setRetry] = useState<Job>();
  const [verify, setVerify] = useState<Version>();
  const [paste, setPaste] = useState(false);
  const lock = useRef(false);
  const [boards,setBoards]=useState<BoardInfo[]>([]);
  const [missing,setMissing]=useState(false);
  const boardId=useRef("");
  const leaving=useRef(false);
  const switchDialog=useRef<HTMLDialogElement>(null);
  const [target,setTarget]=useState<BoardInfo>();
  function navigate(href:string) {
    leaving.current=true;
    // Opening a topic for the current board changes only the fragment. Refresh
    // the saved revision as well, so the editor cannot keep a stale sheet.
    const url=new URL(href,location.href);
    if(url.pathname===location.pathname&&url.search===location.search){
      window.history.replaceState(null,"",href);
      location.reload();return;
    }
    location.assign(href);
  }
  async function readState():Promise<Snapshot>{
    if(!online)return api("state");
    if(!boardId.current){
      const list:BoardInfo[]=await api("boards");
      const team=new URLSearchParams(location.search).get("team");
      const target=findBoard(list,fromReader&&team?location.pathname+"?team="+encodeURIComponent(team):location.pathname+location.search);
      if(!target && location.pathname!=="/"){
        setMissing(true);
        throw new Failure(404,"没有这张棋盘，请重新选择。");
      }
      setBoards(list);
      const current=target??list.find(b=>b.primary)??list[0];
      boardId.current=current.id;
      if(!target)window.history.replaceState(null,"",current.href);
    }
    return api("state/"+boardId.current);
  }
  const source = online ? location.pathname+location.search+location.hash : pilotLink(location.pathname + location.search + location.hash) ?? pilot.href;

  function load(s: Snapshot, keep = false) {
    s.extended = isSheet(s.current.layout) || isSheet(s.draft?.layout);
    for (const v of [s.current, s.draft, ...s.versions]) {
      if (v) v.layout = expandSheet(v.layout,s.board.sheet);
    }
    setState(s);
    if(!("submitted" in s) && launch.current==="#topics")show("topics");
    if(!("submitted" in s) && launch.current==="#review")show("review");
    if(launch.current==="#new"&&s.writable)show("create");
    launch.current="";
    if(s.board.created&&!s.current.version)edit(true);
    if(online)setBoards(list=>list.map(b=>b.id===s.board.team.id?{...b,
      draft:!!s.draft&&!s.submitted,unpublished:!!s.board.created&&!s.current.version,submitted:s.submitted,
      ...(s.board.created&&{title:(s.draft??s.current).layout.copy.p_title,name:(s.draft??s.current).layout.copy.p_board})}:b));
    setLogin(false);
    setHistory(undefined);
    setVerify(undefined);
    setConflict(keep || !!s.current.conflict || !!s.draft?.conflict);
    if (keep) { setEditing(true); return; }
    setLayout(s.draft?.layout ?? s.current.layout);
    setEditing(false);
    let last:string|null=null;
    try{if(online)last=sessionStorage.getItem("tft.focus."+s.board.team.id)}catch{}
    setFocus(old=>old || s.board.sheet.pieces.find(p=>p.instanceId===last)?.instanceId || s.board.sheet.pieces.find(p=>p.unitId==="jinx")?.instanceId || s.board.sheet.pieces[0].instanceId);
    setUndo([]);
    select(null);
  }
  async function begin(session:Partial<AuthorSession>){
    // A fresh session with a different role must never reuse the previous editor state.
    if(state && session.authorId!==writer?.authorId){leaving.current=true;location.replace("/");return}
    if(online&&session.authorId&&session.authorName&&session.csrf){
      const list=await refreshBoards();
      setWriter(session as AuthorSession);
      setLogin(false);
      const chosen=findBoard(list,location.pathname+location.search);
      if(!chosen||fromReader||editingHome){
        window.history.replaceState(null,"","/");
        showOwn(true);
        return;
      }
      boardId.current=chosen.id;
    }else if(editingHome){setHomeReady(true);return}
    load(await readState(), !!layout && (dirty || !!retry));
    if(!online&&!location.pathname.startsWith("/guides/"))window.history.replaceState(null,"",pilot.href);
  }
  useEffect(() => {
    api("session").then(s => !s.signedIn ? setLogin(true) : begin(s)).catch(e => {
      setLogin(true);
      if (e.status !== 401) setError(message(e));
    }).finally(() => setBusy(false));
  }, []);
  useEffect(()=>{
    if(online&&focus&&boardId.current){
      try{sessionStorage.setItem("tft.focus."+boardId.current,focus)}catch{}
    }
  },[focus]);
  const previous = state?.draft?.layout ?? state?.current.layout;
  const dirty = !!(layout && previous && !sameSheet(layout, previous));
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (!leaving.current && (dirty || retry)) { e.preventDefault(); e.returnValue = true; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, retry]);

  async function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setError(""); setBusy(true);
    try { await operation(); }
    catch (e) {
      if (e instanceof Failure && e.status === 401) setLogin(true);
      setError(e instanceof Failure ? e.message : "暂时无法连接，当前修改已保留。");
    } finally { lock.current = false; setBusy(false); }
  }
  async function check(s: Snapshot, expected: Version) {
    setHint("已保存，正在核对…");
    setVerify(expected);
    try {
      if(online){
        const res=await fetch(s.guest+"/api/public/changes?edition=s19-live",{credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(5500)});
        if(!res.ok)throw Error();
        const data=await res.json();
        const change=data.boards[s.board.team.id];
        const info=boards.find(b=>b.id===s.board.team.id);
        if(!info||change?.scope!==s.board.scope||change.version!==expected.version)throw Error();
        const story=data.stories[info.section];
        const copy=Object.fromEntries(Object.entries(expected.layout.copy).map(([k])=>[k,story?.changes[k]?.[1]??s.board.sheet.copy[k]]));
        const actual=change.created?{...change.layout,copy:change.created.copy}:mergeSheet({...change.base,copy},{...change.layout,copy},{...s.board.sheet,copy},s.board.catalog);
        if(!actual||!sameSheet(actual,expected.layout))throw Error();
        setVerify(undefined);setHint("已生效 · 游客数据已核对");return;
      }
      const r = await fetch(s.guest + changesPath, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(3200) });
      const { change } = await r.json();
      const actual = change && change.scope === scope && (isSheet(change.base)
        ? mergeSheet(change.base, change.layout, s.board.sheet, s.board.catalog)
        : projectChange(change, s.board.team));
      if (!r.ok || !actual || change.version < expected.version) throw Error();
      if (change.version > expected.version) {
        const next = await readState();
        load(next);
        setVerify(undefined);
        setHint("已有更新的发布，已载入最新版本。");
        return;
      }
      if (!sameSheet(expandSheet(actual,s.board.sheet), expected.layout)) throw Error();
      if (isSheet(change.layout)) {
        const checked = await fetch(s.guest + pilot.href, {credentials:"omit", cache:"no-store",signal:AbortSignal.timeout(5500)});
        const html = await checked.text();
        if (!checked.ok || !html.includes('data-pilot-version="' + change.version + '"') || !html.includes("data-read-board-cell=")) throw Error();
      }
      setVerify(undefined);
      setHint("已生效 · 游客版已核对");
    } catch { setHint("已保存，待核对。无需重复发布。"); }
  }
  function submit(action: Job["action"], again?: Job, destination?: string | (() => void)) {
    if (!state || !layout) return;
    const positions = boardLayout(layout);
    const simple = !online && !state.extended && positions.pieces.every(p=>state.board.sheet.pieces.some(x=>x.instanceId===p.instanceId && x.unitId===p.unitId)) &&
      sameSheet(expandSheet(positions, state.board.sheet), layout);
    const job = again ?? { action, revision: state.revision, scope:online ? state.board.scope : scope, baseline: state.board.baseline,
      operation: crypto.randomUUID(), ...(action === "restore" ? { target: history?.version } : { layout: simple ? positions : layout }) };
    void run(async () => {
      setHint("正在保存…");
      setVerify(undefined);
      setRetry(job);
      try {
        const result = await api(online?"save/"+boardId.current:"save", job, state.csrf);
        if (action !== "draft") setHint("已保存，正在核对…");
        const s: Snapshot = await readState();
        setRetry(undefined);
        load(s);
        if (s.revision > result.version) { setHint("这次操作已保存，当前显示更新的版本。"); return; }
        if (action === "draft" && typeof destination === "string") { navigate(destination);return; }
        if (action === "draft" && typeof destination === "function") { setHint("草稿已保存");destination();return; }
        if (action === "draft") { setHint(result.unchanged ? "内容未变" : "草稿已保存"); return; }
        await check(s, s.current);
      } catch (e) {
        setHint("");
        if (e instanceof Failure && e.status < 500 && e.status !== 401) {
          setRetry(undefined);
          if (e.status === 409) load(await readState(), true);
        }
        throw e;
      }
    });
  }

  function undoLast() {
    const last = undo.at(-1);
    if (!last) return;
    setLayout(last);
    setUndo(undo.slice(0,-1));
    select(null);
    setError(""); setHint(""); setVerify(undefined);
  }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Leave the browser's native undo history intact inside text and search fields.
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z" ||
          event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement ||
          !!target || !!panel || !readerEditing || preview || !state?.writable || !undo.length || login || busy || history || conflict || retry) return;
      event.preventDefault();
      undoLast();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(()=>{
    if(!online||!state?.job||panel||dirty||busy||retry||history||conflict)return;
    let active=true;
    const timer=setTimeout(async()=>{
      try{
        const next=await readState();
        if(!active)return;
        if(next.revision!==state.revision||next.board.baseline!==state.board.baseline){
          load(next);setHint("已载入最新版本，请核对修改。");return;
        }
        setState({...state,job:next.job,sample:next.sample});
      }catch(e){
        if(!active)return;
        if(e instanceof Failure&&e.status===401)setLogin(true);
        else setError("暂时无法核对战绩，稍后刷新即可，无需重复发布。");
      }
    },state.job.failed?60000:5500);
    return ()=>{active=false;clearTimeout(timer)};
  },[state,dirty,busy,retry,history,conflict,panel]);
  if (missing&&!state) return <main className="pilot-login"><p role="alert">未找到这个棋盘，请核对链接或重新选择。</p><a className="btn secondary" href="/">回到攻略管理</a></main>;
  if (homeReady) return <HomeMount/>;
  if (login) return <main className="pilot-login">
    <form onSubmit={e => {
      e.preventDefault();
      const code = new FormData(e.currentTarget).get("code");
      void run(async () => {
        await begin(await api("login", { code }));
      });
    }}>
      <BrandMark size={48} /><h1>云顶笔记 · {editingHome?"编辑首页":new URLSearchParams(location.search).has("ownerEdit")?"编辑当前盘":"站主管理"}</h1>
      <p>{online?"作者可直接发布自己的攻略。管理首页和选题请用站主口令。":"编辑仅修改测试副本，正式站保持原样。"}</p>
      <label>{online?"站主或作者口令":"本次试用口令"}<input type="password" name="code" autoFocus required autoComplete="current-password" /></label>
      {error && <p className="issue" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>登录管理站</button>
    </form>
  </main>;
  if(writer&&ownList)return <WriterHome session={writer} boards={boards} reload={refreshBoards}
    request={(path,data)=>api(path,data,writer.csrf)}/>;
  if (!state || !layout) return <p role="status">正在读取棋盘…</p>;
  const { board, current, draft } = state;
  const base: Version = { version: 0, layout: state.baseLayout??board.sheet };
  const fresh=board.created&&!current.version;
  const received=boards.find(b=>b.id===board.team.id)?.author;
  const reading=fromReader&&(!readerEditing||preview);
  const shown = history?.layout ?? (readerEditing?layout:current.layout);
  const returnTo=fromReader?visitorReturn(location.search,state.guest,board.href):state.guest+(writer?board.href:source);
  const activeTraits=fromReader?guideTraitCounts({...board.team,pieces:shown.pieces},season)
    .filter(t=>traitGroup(t)==="已开常规"):[];
  const variant=fromReader&&!boards.find(b=>b.id===board.team.id)?.primary
    ? guideBoardName(board.team).replace(/^[一二三四五六七八九十\d]+(?:级|人口)\s*·\s*/,"") : "";
  const previewRequired=online&&!!(state.topic||fromReader||board.created);
  const incomplete=board.created&&(!shown.notes.trim()||!shown.copy.p_open.trim());
  const staleDraft=!!writer&&!!draft?.conflict;
  const comparison=staleDraft?current.layout:previous!;
  const pending = board.created||needsSample(board.sheet, shown, board.catalog);
  // The auto-placed starting grid is private scaffolding, not a previous publication.
  const changes = fresh ? [] : differences(current.layout, shown,board.fields);
  const canEdit = !reading && state.writable && !busy && !history && !conflict && !retry;
  const canPublish = state.writable && !busy && !conflict && !retry;
  const record = (value: Sheet) => {
    if (!canEdit || sameSheet(layout,value)) return;
    setUndo(old => [...old.slice(-39),layout]);setLayout(value);
    setHint("");setError("");setVerify(undefined);select(null);
  };
  const move = (id:string,n:number) => {
    if (!canEdit) return;
    if(board.catalog.blocked?.includes(n)){setError("该格已留给乐器或自由位。");return;}
    setFocus(id);
    record({...layout,pieces:movePiece(layout.pieces,id,n)});
  };
  const choose = (id:string) => { setFocus(id);select(null);setEditing(false); };
  const frozen = busy || !!retry;
  const unsaved = dirty || !!retry;
  function switchTo(b:BoardInfo){
    if(b.id===boardId.current){setPaste(false);setError("");if(!fromReader)window.history.replaceState(null,"",b.href);return;}
    if(fromReader&&!b.unpublished){
      const dest=new URL(b.href,location.origin);
      dest.searchParams.set("ownerEdit","1");
      dest.searchParams.set("back",b.href);
      b={...b,href:dest.pathname+dest.search};
    }
    if(!dirty){navigate(b.href);return;}
    setTarget(b);switchDialog.current?.showModal();
  }
  const request=(path:string,data?:unknown)=>api(path,data,state.csrf);
  function enter(mode:"create"|"home"|"topics"|"review"){
    if(frozen)return;
    const open=()=>{setError("");setPaste(false);show(mode)};
    if(!dirty){open();return}
    if(!canPublish||current.conflict||history){setError("请先返回编辑、核对当前版本，再保存草稿。");return}
    const name={create:"新建攻略",home:"首页排版",topics:"选题箱",review:"作者与战绩"}[mode];
    if(confirm("先把当前棋盘保存为私有草稿，再打开「"+name+"」？"))submit("draft",undefined,open);
  }
  function rebaseDraft(next:Sheet){
    if(!state||!staleDraft||!state.writable||busy||retry)return;
    // Save a private revision against the latest public board. A second, explicit
    // preview/confirmation is always required before that draft can be published.
    submit("draft",{action:"draft",operation:crypto.randomUUID(),scope:state.board.scope,
      baseline:state.board.baseline,revision:state.revision,layout:next});
  }
  function leaveEdit(){
    if(frozen || (dirty&&!confirm("放弃本次未保存的修改？已存草稿仍保留。")))return;
    setLayout(previous);setUndo([]);setEditing(false);select(null);edit(false);view(false);setTab("装备与星级");
    setHint("");setError("");
  }
  return <div className={fromReader?"pilot on-page":"pilot"}>
    {panel==="review"&&!writer&&<ReviewDesk request={request} writable={state.writable} close={()=>show(undefined)} open={b=>{if(b.id===boardId.current){show(undefined);return}navigate(b.href)}}/>}
    {panel==="topics"&&!writer&&<TopicDesk request={request} boards={boards} initial={state.topic} writable={state.writable}
      open={b=>navigate(b.href+"#copy")} close={()=>show(undefined)}/>}
    {panel==="release"&&<ReleasePreview writer={!!writer} state={state} sheet={shown} changes={changes} close={()=>show(undefined)}
      publish={()=>{show(undefined);submit(!writer&&current.conflict?"resolve":"publish")}}/>}
    {panel==="create"&&<NewGuide request={request} initial={layout.pieces.map(p=>p.unitId)}
      open={b=>navigate(b.href)} close={()=>show(undefined)}/>}
    {panel==="home"&&!writer&&<HomeEditor request={request} current={board.team.id} guest={state.guest} boards={boards} close={()=>show(undefined)}/>}

    <dialog className="switch-confirm" ref={switchDialog} aria-labelledby="switch-heading" onClose={e=>{if(!e.currentTarget.open)setTarget(undefined)}}>
      <h2 id="switch-heading">当前修改还没保存</h2>
      <p>当前　{board.title} · {board.team.name}<br/>切至　{target?.title} · {target?.name}</p>
      <p>草稿仅自己可见，不会更新游客页。</p>
      <footer>
        <button onClick={()=>{if(target)navigate(target.href)}}>放弃修改并切换</button>
        <button className="btn secondary" autoFocus onClick={()=>switchDialog.current?.close()}>继续编辑</button>
        <button className="btn primary" disabled={!canPublish||current.conflict||!target} onClick={()=>{
          switchDialog.current?.close();submit("draft",undefined,target?.href);
        }}>保存草稿并切换</button>
      </footer>
    </dialog>
    <header className="pilot-head"><div>
      {fromReader&&!fresh?<a className="read-back" href={returnTo}><ArrowLeft/>回主站</a>:<BrandMark size={34} />}<strong>云顶笔记</strong><span>{writer?"作者写稿":fromReader?(preview?"游客预览":readerEditing?"编辑当前盘":"站主 · 攻略"):"攻略管理"}</span>
      {writer?<><button className="open-my-drafts" disabled={frozen} onClick={()=>{
        if(!dirty){navigate("/");return}
        if(canPublish&&confirm("先保存当前草稿，再回到我的稿件？"))submit("draft",undefined,"/");
      }}><Inbox/>稿件首页</button>
      <button disabled={frozen||!!conflict} onClick={()=>enter("create")}><FilePlus2/>新建攻略</button></>:online&&<>
        <button className="open-home" disabled={frozen} onClick={()=>{
          const path="/?ownerEdit=1";
          if(!dirty){navigate(path);return}
          if(canPublish&&!current.conflict&&!history&&confirm("保存当前草稿，再打开站主首页？"))submit("draft",undefined,path);
          else if(!canPublish||current.conflict||history)setError("请先返回编辑、核对版本并保存草稿。");
        }}><PanelsTopLeft/>站主首页</button>
        <button className="topic-trigger" disabled={frozen} onClick={()=>enter("topics")}><Inbox/>选题箱</button>
        <button disabled={frozen} onClick={()=>enter("review")}>作者与战绩</button>
        <button className="start-guide" disabled={fromReader?!canPublish:!canEdit} onClick={()=>enter("create")}><FilePlus2/>新建攻略</button>
        <button disabled={fromReader?!canPublish:!canEdit} onClick={()=>enter("home")}>首页排版</button>
      </>}
      {!writer&&!fromReader&&<button disabled={frozen} onClick={() => setPaste(!paste)}><Link2 />粘贴链接</button>}
      <button disabled={busy} onClick={() => {
        if (unsaved && !confirm("当前修改尚未保存，仍要退出吗？")) return;
        void run(async () => { await api("logout", {}, state.csrf); leaving.current=true;location.replace("/"); });
      }}><LogOut />退出</button>
    </div></header>
    <main>
      {paste && <form className="paste" onSubmit={e => {
        e.preventDefault();
        if(online){
          const raw=String(new FormData(e.currentTarget).get("href")).trim();
          const selected=findBoard(boards,raw);
          if(!selected){setError("未找到对应棋盘，请粘贴本站的攻略直链。");return;}
          const from=new URL(raw,"https://tftnotes.com").searchParams.get("from");
          switchTo({...selected,href:selected.href+(from&&/^\/(?:[?#]|$)/.test(from)?"&from="+encodeURIComponent(from):"")});return;
        }
        const url = pilotLink(String(new FormData(e.currentTarget).get("href")).trim());
        if (!url) { setError("请粘贴本站爵士金克丝八级盘的链接。"); return; }
        window.history.replaceState(null, "", url); setPaste(false); setError("");
      }}><input type="text" name="href" aria-label="攻略地址" placeholder="粘贴 tftnotes.com 的攻略链接" required />
        <button className="btn secondary">打开</button></form>}
      <div className="pilot-title">
        <div><p>{fromReader?board.title:"云顶之弈 · S19 正式服"} <b>{writer?"作者 · "+writer.authorName:online?received?"作者 · "+received:"站主管理":"测试副本"}</b></p>
        <h1>{board.created?shown.copy.p_title:variant||board.title}{!online&&<span>{board.team.name}</span>}</h1></div>
        {online&&<BoardPicker writer={!!writer} review={()=>enter("review")} refresh={refreshBoards} onSwitch={switchTo} boards={boards} id={board.team.id} disabled={frozen}/>}
        <nav>{fromReader&&state.writable&&!history&&(!readerEditing?
          <button className="btn primary" disabled={frozen} onClick={()=>edit(true)}><Pencil/>编辑本页</button>:
          <><button className="btn secondary" disabled={frozen} onClick={()=>{view(!preview);setEditing(false);select(null)}}><Eye/>{preview?"返回编辑":"预览"}</button>
          {!preview&&!fresh&&<button className="btn secondary" disabled={frozen} onClick={leaveEdit}>{dirty?"取消":"退出编辑"}</button>}</>)}
          {!fresh&&!fromReader&&<a href={returnTo} target="_blank" rel="noreferrer">查看已发布版 <ExternalLink /></a>}
          {!online&&<a href={"https://tftnotes.com" + pilot.href + "&rum_ignore=1"} target="_blank" rel="noreferrer">查看正式页 <ExternalLink /></a>}</nav>
      </div>
      {illustration&&<p className="pending">刚才查看的是临时变化，以下为对应的原盘。只有原盘可以保存。</p>}
      <div className="pilot-grid">
        <section className="workspace">
          <div className="tools"><h2>{fromReader&&<>{board.team.name} <small>{shown.pieces.length} 人口</small></>}{reading ? (preview?"预览":draft?"已发布 · 另有草稿":"") : history ? label(history.version) + " · 预览" : state.submitted ? "已交稿 · 只读" : dirty ? "未保存" : writer&&draft&&!fresh ? "已发布 · 另有草稿" : draft||fresh ? "未发布草稿" : online ? "已发布版" : "试点公开版"}</h2>
            {reading||state.submitted?null:history ? <button onClick={() => {setHistory(undefined);setTab("装备与星级")}}>返回编辑</button> :
              <div className="board-tools"><button aria-pressed={editing} disabled={!canEdit} onClick={()=>{setEditing(!editing);select(null)}}><Move/>{editing?"结束换位":"改站位"}</button>
              <button title="撤销上一步 (Ctrl+Z)" disabled={!undo.length || !canEdit} onClick={undoLast}><Undo2/>撤销</button></div>}
          </div>
          {fromReader&&(reading||history||!canEdit?<p className="reader-note">{shown.notes}</p>:tab!=="攻略文案"&&<label className="reader-note">本盘说明
            <textarea aria-label="本盘说明" rows={2} maxLength={300} value={shown.notes} onChange={e=>record({...layout,notes:e.target.value})}/></label>)}
          <div className="read-board">
            <Board pieces={shown.pieces} flexSlots={board.team.flexSlots} instrumentPositions={board.team.instrumentPositions} readOnly={!canEdit} selectedId={reading ? null : editing ? selected : focus} targeting={editing && selected ? "move" : null} verifyReadback
              onCell={(n,piece)=>{
                if (!canEdit) return;
                if (editing && selected && selected!==piece?.instanceId) move(selected,n);
                else if (piece) {
                  setFocus(piece.instanceId);
                  if (editing) select(selected?null:piece.instanceId);
                  else if(tab==="历史"||tab==="攻略文案") setTab("装备与星级");
                } else if (!editing && selected) move(selected,n);
              }} onMove={move}/>
          </div>
          {activeTraits.length>0&&<ul className="read-traits" aria-label="已激活常规羁绊">{activeTraits.map(t=><li key={t.id}>
            <b>{t.level}{t.countMode==="stars"?"星":""}</b> {t.name}</li>)}</ul>}
          {!reading&&<p className="help">{state.submitted ? "这是你交给站主时的版本，后续改动以站主审核为准。" : !state.writable ? "当前仅可查看" : history ? "确认恢复会新增一条发布记录，替换现有草稿。" :
            editing ? "点选棋子，再点目标格移动或交换。A 至 D 从前排到后排。" : "点英雄改装备或星级，拖动棋子换位。"}</p>}
          {!reading&&!state.submitted&&!!changes.length && <div className="deltas">{changes.map(x => <span key={x}>{x}</span>)}</div>}
          {board.created&&!state.submitted&&!reading&&state.writable&&(incomplete?<button className="complete-copy" onClick={()=>{setTab("攻略文案");setEditing(false);select(null)}}>
            发布前补齐{[!shown.notes.trim()&&"「本盘说明」",!shown.copy.p_open.trim()&&"「开局与转阵」"].filter(Boolean).join("和")} · 编辑文案</button>:
            fresh&&<p className="pending">发布后系统会按这张棋盘查战绩。</p>)}
          {writer&&state.publishBlocked&&!conflict&&<div className="conflict" role="status">
            <strong>站主有未发布的修改</strong>
            <p>你可以先保存自己的草稿。等站主处理后，再核对公开版。</p>
            <button className="btn secondary" disabled={frozen} onClick={()=>{
              if(dirty)submit("draft");
              else void run(async()=>{setHint("");load(await readState())});
            }}>{dirty?"先保存草稿":"重新检查"}</button>
          </div>}
          {pending && !fresh && <p className="pending" role="status">{online ? dirty||draft||history ? "换人或必备条件改变后，发布时自动重采。" :
            state.sample ? state.sample.counts.every(n=>n===0)?"本次查询没有匹配的对局。":state.sample.patch+" · 新名单已采集 "+state.sample.counts.reduce((a,b)=>a+b,0)+" 场" :
            state.job?.failed?"战绩暂未返回，后台将自动重试，无需重复发布。":state.job?"已发布，正在重新采集战绩。离开页面后采集会继续。":"暂未取得当前版本的战绩，请核对采集条件。" : "战绩待更新 · 名单或必备条件已变化，暂停展示旧样本。"}</p>}
          {!reading&&conflict && <div role="alert" className="conflict">
            <strong>{staleDraft?"公开版已更新，请核对自己的草稿":"请核对两个版本"}</strong>
            <p>{staleDraft?"以下操作只改你的私稿。":"棋盘上保留了你的操作。"}{!staleDraft&&draft&&" 另有已保存的草稿。"}</p>
            <p>{staleDraft?"最新公开版":"最新保存版"} → 你的修改</p>
            <p>{differences(comparison,layout,board.fields).join("、") || "内容一致"}</p>
            <CompareText fields={board.fields} from={comparison} to={layout} />
            {staleDraft?<><button className="btn secondary" disabled={frozen||!state.writable} onClick={()=>{
              if(confirm("用最新公开版替换你的草稿？现有草稿中的修改会丢失。"))rebaseDraft(current.layout);
            }}>用公开版替换草稿</button>
            <button className="btn primary" disabled={frozen||!state.writable}
              onClick={()=>rebaseDraft(layout)}>保留我的修改并存草稿</button></>:<>
            <button className="btn secondary" disabled={frozen} onClick={() => {
              setLayout(previous); setEditing(true); setConflict(false); setError(""); setUndo([]);
              if (current.conflict || draft?.conflict) setLayout(board.sheet);
            }}>{current.conflict || draft?.conflict ? "采用新底稿" : "载入最新保存版"}</button>
            <button className="btn secondary" disabled={frozen} onClick={() => {
              setConflict(false); setEditing(true); setError("");
            }}>保留我的修改</button></>}
          </div>}
          <div aria-live="polite">
            {hint && <p className="result" role="status"><Check />{hint}</p>}
            {error && <p className="issue" role="alert">{error}</p>}
          </div>
          {!reading&&!state.submitted&&<div className="actions">
            {retry && !busy ? <button className="btn primary" onClick={() => submit(retry.action, retry)}>重试上次操作</button>
              : verify ? <button disabled={busy} className="btn primary" onClick={() => void run(() => check(state, verify))}>重新核对</button>
              : history ? <button className="btn primary" disabled={!canPublish || history.conflict || history.version === current.version}
                onClick={() => { if (confirm("恢复到" + label(history.version) + "并发布？"+(online?"\n将恢复本盘及同篇共享文案，替换本盘现有草稿。":""))) submit("restore"); }}>确认恢复并发布</button>
              : !conflict && <>
                <button className="btn secondary" disabled={!canPublish || !dirty || current.conflict} onClick={() => submit("draft")}><Save />保存草稿</button>
                <button className="btn primary" disabled={!canPublish || state.publishBlocked || !!incomplete || !changes.length && !draft && !fresh && !current.conflict}
                  onClick={() => previewRequired ? show("release") : submit(current.conflict ? "resolve" : "publish")}><Send/>{previewRequired?"预览与发布":"保存并发布"}</button>
              </>}
          </div>}
        </section>
        {reading?<ReadGuide sheet={shown} fields={board.fields} />:<Inspector writer={!!writer} fields={board.fields} key={focus} active={tab} choice={focus} sheet={shown} onSelect={choose} onChange={record} blocked={!canEdit}
          preview={!!(history||state.submitted)} onMode={next=>{setTab(next);setHistory(undefined);select(null);setEditing(false)}} history={<aside>
          <h2><History />发布历史</h2>
          {fresh&&<p>首次发布后，这里可以预览和恢复旧版本。</p>}
          {draft?.created && <p>草稿保存于 {time(draft.created)}</p>}
          {history && <><p className="history-text">{history.layout.notes}</p>
            <CompareText fields={board.fields} from={current.layout} to={history.layout} /></>}
          {(board.created?state.versions:[...state.versions, base]).map(v => <button key={v.version} disabled={frozen || conflict}
            className={history?.version === v.version ? "viewing" : ""} onClick={() => { setHistory(v); select(null); setHint(""); }}>
            <span>{label(v.version)} {v.version === current.version && <em>生效中</em>}</span>
            <small>{v.conflict ? "底稿已变更，需核对" : time(v.created) || board.title+" · 初始版本"}</small>
          </button>)}
        </aside>}/>}
      </div>
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<App />);
