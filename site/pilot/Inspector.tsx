import { useState, type ReactNode } from "react";
import { Check, History, Search, X } from "lucide-react";
import { itemMap, season, unitLabel, unitMap } from "@/data";
import { makeItemSearchTerms } from "@/domain/item-search";
import { ItemIcon } from "@/components/ItemIcon";
import type { Piece, TeamCondition } from "@/domain/types";
import { paragraphs, type Sheet } from "@/domain/pilot-content";

export const hero = (id: string) => {
  const u = unitMap.get(id);
  return u ? unitLabel(u).base : id;
};
const itemName = (id: string) => itemMap.get(id)?.name ?? id;
const groups = { completed: "成装", artifact: "神器", radiant: "光明", emblem: "转职", support: "辅助", component: "散件", "team-size": "人口装" };
const modes = ["装备与星级", "换人", "定阵条件", "攻略文案", "历史"] as const;
type Mode = typeof modes[number];
const rules = { required: "必备", option: "可选", upgrade: "提升" };
const searchTerms = makeItemSearchTerms(season.items, item => [item.name,item.id]);
const cell = (n:number) => "ABCD"[Math.floor(n/7)] + (n%7+1);
function describe(rule: TeamCondition) {
  return "itemId" in rule ? [hero(rule.recipientId ?? ""),itemName(rule.itemId),rules[rule.kind]].join(" ") : rule.augmentId;
}
type Fields=Record<string, readonly [string,string]>;
export function differences(a: Sheet, b: Sheet, fields:Fields=paragraphs): string[] {
  const out: string[] = [];
  for (const p of a.pieces) {
    const q = b.pieces.find(x => x.instanceId === p.instanceId);
    if (!q) continue;
    const title = hero(q.unitId);
    if (q.unitId !== p.unitId) out.push(hero(p.unitId) + " → " + title);
    if (q.position !== p.position) out.push(title + " " + cell(p.position) + " → " + cell(q.position));
    if (q.stars !== p.stars) out.push(title + " " + p.stars + " 星 → " + q.stars + " 星");
    if (JSON.stringify(p.items) !== JSON.stringify(q.items)) {
      const before = p.items.filter((id,i)=>id !== q.items[i]).map(itemName);
      const after = q.items.filter((id,i)=>id !== p.items[i]).map(itemName);
      out.push(title + " " + (before.join("、") || "空位") + " → " + (after.join("、") || "空位"));
    }
  }
  for (const k of Object.keys(fields)) if (a.copy[k] !== b.copy[k]) out.push("修改" + fields[k][1]);
  if (a.notes !== b.notes) out.push("修改本盘说明");
  if (JSON.stringify(a.conditions) !== JSON.stringify(b.conditions))
    out.push((a.conditions.map(describe).join("、") || "无条件") + " → " + (b.conditions.map(describe).join("、") || "无条件"));
  return out;
}

export function CompareText({ from, to, fields=paragraphs }: { from: Sheet; to: Sheet; fields?:Fields }) {
  const lines = [
    ["当前棋盘",from.notes,to.notes],
    ...Object.keys(fields).map(k=>[fields[k][1],from.copy[k],to.copy[k]]),
  ].filter(([,a,b])=>a!==b);
  if (!lines.length) return null;
  return <details className="compare-text"><summary>对照文案修改（{lines.length} 处）</summary>
    {lines.map(([title,a,b])=><section key={title}>
      <strong>{title}</strong><p><b>原文</b>{a}</p><p><b>改后</b>{b || "（留空）"}</p>
    </section>)}
  </details>;
}

export function Inspector({ writer, fields=paragraphs, sheet, choice, active, onSelect, onChange, onMode, history, blocked, preview }: {
  writer?:boolean; fields?:Fields; sheet: Sheet; choice: string; active: Mode; onSelect: (id:string) => void; onChange: (s:Sheet) => void;
  onMode: (tab:Mode) => void; history: ReactNode; blocked:boolean; preview:boolean;
}) {
  const noteLabel=fields===paragraphs?"八级盘说明":"本盘说明";
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState<string>(active === "定阵条件" ? "artifact" : "completed");
  const [cost, setCost] = useState(0);
  const [slot, setSlot] = useState<number>();
  const [rule, setRule] = useState<TeamCondition["kind"]>("required");
  const p = sheet.pieces.find(piece => piece.instanceId === choice) ?? sheet.pieces[0];
  const current = unitMap.get(p.unitId)!;
  const replace = (patch: Partial<Piece>, conditions = sheet.conditions) => {
    onChange({ ...sheet, pieces:sheet.pieces.map(x=>x===p?{...x,...patch}:x), conditions });
  };
  const selected = slot ?? (p.items.length < 3 ? p.items.length : 0);
  const normalized = term.trim().toLowerCase();
  const isGear = active === "装备与星级";
  const isSwap = active === "换人";
  const isRule = active === "定阵条件";
  const allowed = Object.entries(groups).filter(([name])=>!isRule || ["artifact","radiant","emblem","team-size"].includes(name));
  const items = season.items.filter(i=>allowed.some(([k])=>k===i.category) && (normalized
    ? searchTerms(i).some(n=>n?.toLowerCase().includes(normalized)) : i.category===kind));
  const units = season.units.filter(u=>(u.id==="baron-nashor")===(p.unitId==="baron-nashor") && (!cost || u.cost===cost) && [u.name,u.nameEn,...u.aliases].some(n=>n.toLowerCase().includes(normalized)));
  const worn = new Set(sheet.pieces.flatMap(x=>[x.unitId,x.alternate?.unitId]));
  function focus(id: string) { setSlot(undefined); setTerm(""); onSelect(id); }
  const tabs = <div className="edit-tabs" aria-label="编辑项目">{modes.filter(tab=>!writer||tab!=="历史").map(tab=>
    <button type="button" key={tab} aria-pressed={tab===active} disabled={blocked && !preview && active!==tab} onClick={()=>{
      setTerm(""); setCost(0);setSlot(undefined);setKind(tab==="定阵条件"?"artifact":"completed");onMode(tab);
    }}>{tab==="历史"&&<History/>}{tab}</button>)}</div>;
  return <div className="inspect">{tabs}
    {active==="历史" ? history : <fieldset disabled={blocked}>
      {active==="攻略文案" ? <div className={fields.p_title?"guide-fields guide-new":"guide-fields"}>
        <label>{noteLabel} <small>{fields.p_title?"发布必填":"当前棋盘"}</small>
          <textarea aria-label={noteLabel} maxLength={300} rows={2} value={sheet.notes} onChange={e=>onChange({...sheet,notes:e.target.value})}/>
        </label>
        {!fields.p_title&&<p>下方段落由本篇攻略的各变阵共用</p>}
        {Object.keys(fields).map(k=><label key={k}>{fields[k][1]}{k==="p_open"&&<small>发布必填</small>}
          <textarea aria-label={fields[k][1]} maxLength={k==="p_title"?42:k==="p_board"?24:300} rows={k==="p_title"||k==="p_board"?1:k==="step3"?4:3} value={sheet.copy[k]}
            onChange={e=>onChange({...sheet,copy:{...sheet.copy,[k]:e.target.value}})} />
        </label>)}
      </div> : <>
        <div className="pick-line" aria-label="选择上阵英雄">{sheet.pieces.map(x=>
          <button key={x.instanceId} aria-label={"选择"+hero(x.unitId)} title={hero(x.unitId)+" · "+cell(x.position)} aria-pressed={p===x} onClick={()=>focus(x.instanceId)}>
          <img src={unitMap.get(x.unitId)?.image} alt=""/></button>)}</div>
        <div className="inspect-top">
          <h2>{hero(p.unitId)}<small>{cell(p.position)}</small></h2>
          {isGear ? <div className="chip-group">{([1,2,3] as const).map(n=>
            <button key={n} aria-pressed={p.stars===n} onClick={()=>replace({stars:n})}>{n} 星</button>)}</div>
            : isRule ? <div className="chip-group">{(Object.keys(rules) as (keyof typeof rules)[]).map(k=>
               <button key={k} aria-pressed={rule===k} onClick={()=>setRule(k)}>{rules[k]}</button>)}</div>
            : <small>换人保留原格、星级和装备</small>}
        </div>
        {isGear && <div className="gear-slots">{[0,1,2].map(n=>{
          const item = itemMap.get(p.items[n]);
          return <div key={n} data-active={selected===n}>
            <button aria-pressed={selected===n} aria-label={"装备槽"+(n+1)} title={item?.name??"空位"} onClick={()=>setSlot(n)}>
              {item&&<ItemIcon item={item} size={24}/>}<span>{item?.name??"+ 空位"}</span>
            </button>
            {item&&<button aria-label={"移除"+item.name} onClick={()=>{replace({items:p.items.filter((_,i)=>i!==n)});setSlot(undefined)}}><X/></button>}
          </div>;
        })}</div>}
        {isRule && <div className="rules-list">{sheet.conditions.map((r,i)=>
          <button key={describe(r)} title="移除条件" onClick={()=>onChange({...sheet,conditions:sheet.conditions.filter((_,n)=>n!==i)})}>{describe(r)}<X/></button>)}
          {!sheet.conditions.length&&<small>尚无本盘条件。选择特殊装备后添加给{hero(p.unitId)}。</small>}</div>}
        <label className="library-search"><Search/><input aria-label={isSwap?"搜索英雄":"搜索装备"} placeholder={isSwap?"搜索英雄名或别名":"搜索装备，如羊刀、无尽"} value={term}
          onChange={e=>{ setTerm(e.target.value);setCost(0);}}/>{term&&<button aria-label="清空搜索" onClick={()=>setTerm("")}><X/></button>}</label>
        <div className="filter-picks">{isSwap ? [0,...new Set(season.units.filter(u=>(u.id==="baron-nashor")===(p.unitId==="baron-nashor")).map(u=>u.cost).sort((a,b)=>a-b))].map(n=>
          <button key={n} aria-pressed={n===cost} onClick={()=>setCost(n)}>{n?n+"费":"全部"}</button>)
          : allowed.map(([k,label])=><button key={k} aria-pressed={!term&&kind===k} onClick={()=>{setKind(k);setTerm("")}}>{label}</button>)}</div>
        <p className="choice-help">{isGear ? (p.items[selected]?"点下方装备替换「"+itemName(p.items[selected])+"」":"点击装备填入空位") :
          isSwap ? "选择替换"+current.name+"的英雄，已上阵与同格替补不可选" : "必备条件会改变本盘战绩的取样范围"}<small>共 {isSwap?units.length:items.length} {isSwap?"位":"件"}</small></p>
        {isSwap ? <div className="library heroes">{units.map(u=><button key={u.id} title={u.name+" · "+u.cost+"费"}
          disabled={worn.has(u.id)} aria-label={"换上"+u.name} onClick={()=>{
            replace({unitId:u.id},sheet.conditions.map(c=>"recipientId" in c && c.recipientId===p.unitId ? {...c,recipientId:u.id}:c));
            setTerm(""); onMode("装备与星级");setKind("completed");
          }}><img src={u.image} className={"cost-"+u.cost} alt=""/><span>{unitLabel(u).base}</span></button>)}
          {!units.length&&<p>未找到英雄，试试其他名字或费用。</p>}</div> :
          <div className="library">{items.map(i=>{
            const picked=isGear && p.items[selected]===i.id;
            const duplicate=sheet.conditions.some(c=>"itemId" in c&&c.itemId===i.id&&c.recipientId===p.unitId);
            return <button key={i.id} title={i.name} aria-label={(isGear?"装备":"添加条件")+i.name} aria-pressed={picked}
              disabled={isRule&&(duplicate||sheet.conditions.length>=8)} onClick={()=>{
                if(isRule) { onChange({...sheet,conditions:[...sheet.conditions,{kind:rule,itemId:i.id,recipientId:p.unitId}]});return; }
                const next=[...p.items];next[Math.min(selected,next.length)]=i.id;
                replace({items:next});setSlot(next.length<3?next.length:selected);
              }}>
              <ItemIcon item={i} size={34}/><span>{i.name}</span>{picked&&<Check/>}
            </button>})}
            {!items.length&&<p>未找到装备，试试其他名称。</p>}
          </div>}
      </>}
    </fieldset>}
  </div>;
}
