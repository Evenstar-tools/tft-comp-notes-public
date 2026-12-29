import {itemMap,unitMap} from "@/data";
import {ItemIcon} from "@/components/ItemIcon";
import type {Sheet} from "@/domain/pilot-content";
import {hero} from "./Inspector";

export function ReadGuide({sheet,fields}:{sheet:Sheet;fields?:Record<string,[string,string]>}){
  return <aside className="reader-loadout">
    <h2>核心配装</h2>
    {sheet.pieces.filter(p=>p.items.length).map(p=><div className="reader-unit" key={p.instanceId}>
      <img src={unitMap.get(p.unitId)?.image} alt="" width="40" height="40"/>
      <p><b>{hero(p.unitId)}</b><small>{p.stars} 星</small></p>
      {p.items.map((id,i)=>{
        const item=itemMap.get(id);
        return item&&<span key={i} title={item.name}><ItemIcon item={item} size={32}/></span>;
      })}
    </div>)}
    {!sheet.pieces.some(p=>p.items.length)&&<p>这套棋盘还没配装。</p>}
    <h2>节奏与解锁要点</h2>
    {Object.entries(fields??{}).map(([k,[,name]])=>!["p_title","p_board"].includes(k)&&sheet.copy[k]?
      <p key={k}><strong>{name}</strong>{sheet.copy[k]}</p>:null)}
  </aside>;
}
