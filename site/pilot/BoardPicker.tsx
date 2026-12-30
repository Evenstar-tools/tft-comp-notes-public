import {useEffect,useRef,useState} from "react";
import {Search, X} from "lucide-react";
export type BoardInfo={id:string;name:string;section:string;title:string;href:string;heroes:string;primary:boolean;created?:boolean;unpublished?:boolean;draft?:boolean};

export function findBoard(boards:BoardInfo[],value:string) {
  try {
    const origin="https://tftnotes.com";
    if(value.startsWith("//")||value.includes("\\")||value.length>1800)return;
    const u=new URL(value,origin);
    if(u.origin!==origin||u.username||u.password||u.searchParams.getAll("team").length>1)return;
    const team=u.searchParams.get("team");
    const options=boards.filter(b=>new URL(b.href,origin).pathname===u.pathname||u.pathname==="/guides/"+b.section);
    return team?options.find(b=>b.id===team||new URL(b.href,origin).searchParams.get("team")===team):
      options.find(b=>b.primary)??options[0];
  }catch{return;}
}

export function BoardPicker({boards,id,disabled,onSwitch}:{boards:BoardInfo[];id:string;disabled:boolean;onSwitch:(b:BoardInfo)=>void}) {
  const [choosing,show]=useState(false);
  const here=boards.find(b=>b.id===id);
  return <div className="board-picker">
    <button className="btn secondary" disabled={disabled} onClick={()=>show(true)}><Search/>切换阵容</button>
    <select aria-label="同篇棋盘" value={id} disabled={disabled} onChange={e=>{
      const board=boards.find(b=>b.id===e.target.value);
      if(board&&board.id!==id)onSwitch(board);
    }}>
      {boards.filter(b=>b.section===here?.section).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
    {choosing&&<BoardDirectory boards={boards} id={id} close={()=>show(false)} onSwitch={onSwitch}/>}
  </div>;
}

export function BoardDirectory({boards,id,close,onSwitch}:{
  boards:BoardInfo[];id?:string;close:()=>void;onSwitch:(b:BoardInfo)=>void
}){
  const [term,setTerm]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  const title=id?"切换阵容":"攻略管理";
  const [drafts,filter]=useState(false);
  const pending=boards.filter(b=>b.draft||b.unpublished);
  const list=boards.filter(b=>term.toLowerCase().trim().split(/\s+/).every(t=>
    ((b.unpublished||b.draft?"草稿 ":"")+b.title+" "+b.name+" "+b.heroes).toLowerCase().includes(t))&&
    (!drafts||b.unpublished||b.draft)).sort((a,b)=>Number(!!(b.draft||b.unpublished))-Number(!!(a.draft||a.unpublished)));
  const open=(b:BoardInfo)=>{dialog.current?.close();close();if(b.id!==id)onSwitch(b)};
  return <dialog ref={dialog} aria-label={title} onCancel={close} onClick={e=>{if(e.target===dialog.current)close()}}>
      <div><header><strong>{title}</strong><button aria-label="关闭选择" onClick={close}><X/></button></header>
        <input autoFocus type="search" aria-label="搜索攻略或英雄" placeholder="搜阵容、英雄或棋盘名" value={term}
          onChange={e=>setTerm(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&list.length)open(list[0])}}/>
        <div className="board-summary"><p>{new Set(list.map(b=>b.section)).size} 篇攻略 · {list.length} 张棋盘</p>
          {!!pending.length&&<button aria-pressed={drafts} onClick={()=>filter(!drafts)}>只看草稿 · {pending.length}</button>}
        </div>
        <div className="board-menu" key={term+drafts}>
          {list.map(b=><button key={b.id} aria-current={b.id===id} onClick={()=>open(b)}>
            <strong>{(b.draft||b.unpublished)&&<em>草稿 </em>}{b.title}</strong><span>{b.name}</span></button>)}
          {!list.length&&<p>没有匹配的棋盘。<button onClick={()=>{setTerm("");filter(false)}}>清除筛选</button></p>}
        </div>
      </div>
    </dialog>;
}
