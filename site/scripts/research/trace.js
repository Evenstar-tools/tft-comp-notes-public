// A route search is retrospective. It never changes the panel or its discovery date.
const outsideById=new Map((data.trace?.results||[]).map(row=>[row.id,row]));
const traceNames=id=>outsideById.get(id)?.players.map(p=>p.name)||[];
const repeaters=row=>row.players.filter(p=>p.hits>=2);
function traceExact(row){
  const hits=row.players.flatMap(p=>p.evidence.filter(g=>g.exact));
  return hits.length?"原盘 "+hits.length+" 场 · "+hits.filter(g=>g.place<=4).length+" 次前四":"未见原盘";
}
function traceLink(l){
  const row=outsideById.get(l.id);
  if(!row)return "";
  const n=repeaters(row).length;
  return '<div class="trace-jump between">'+button("trace",l.id,n?"原样本外 · "+n+" 人复玩":"原样本外 · 暂无复玩记录","link trace-link","right")+note(traceExact(row))+"</div>";
}
function traceProof(id){
  const row=outsideById.get(id);
  if(!row)return [];
  const others=repeaters(row);
  const out=["原样本外回查至 "+time(data.trace.asOf)+" · "+others.length+" 人复玩同打法 · "+traceExact(row)];
  for(const p of others.slice(0,3)){
    out.push(p.region+" "+p.name+"　"+p.hits+"/"+p.games+" 局 · 前四 "+p.top+" 次 · 登顶 "+p.wins+" 次");
    for(const g of p.evidence)out.push(time(g.at)+" "+classes[g.tier]+" 第"+g.place+"名 "+g.url);
  }
  return out;
}
const traceGroup=g=>g.level+" 级"+g.shape;
function traceTable(games,selected){
  if(!games.length)return "";
  const groups=new Map([["",games]]);
  for(const g of [...games].sort((a,b)=>a.level-b.level||a.size-b.size||Number(b.exact)-Number(a.exact))){
    const key=traceGroup(g);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(g);
  }
  const rows=[...groups].map(([label,list])=>{
    const on=label===selected;
    return `<tr class="${on?"current":""}"><td><button type="button" ${action("trace-group",label)} aria-pressed="${on}" class="link">${esc(label||"全部")}</button></td>
      <td>${list.length}</td><td>${list.filter(g=>g.place<=4).length}</td><td>${list.filter(g=>g.place===1).length}</td></tr>`;
  });
  return table(["结算棋盘","场数","前四","登顶"],rows,"trace-groups");
}
function selectedTrace(row,tier,separate){
  return row.players.map(p=>{
    const games=p.evidence.filter(g=>(!separate||!g.sameTable)&&(!tier||g.tier===tier));
    return {...p,shown:games};
  }).filter(p=>p.shown.length).sort((a,b)=>b.shown.length-a.shown.length);
}
function tracePlayer(lead,p,narrowed){
  const games=p.shown,top=games.filter(g=>g.place<=4).length,wins=games.filter(g=>g.place===1).length;
  const label=narrowed?"本组 "+games.length+" 局":(p.games===28?"近 28 局":"可核 "+p.games+" 局")+"玩了 "+games.length+" 次";
  const roles=[...new Set(games.map(g=>classes[g.tier]))].join(" / ");
  const results=games.map(g=>{
    const text=time(g.at)+" "+classes[g.tier]+" "+g.level+"级 第"+g.place+"名 · MetaTFT";
    return `<a class="rank place ${g.place===1?"first":g.place<=4?"hit":""}" href="${safeUrl(g.url)}" target="_blank" rel="noopener noreferrer" title="${text}" aria-label="${text}">${g.place}</a>`;
  }).join("");
  return `<article class="trace-player">
    <div class="between"><strong>${esc(p.name)}</strong><small>${esc(p.region)} · ${roles}</small></div>
    <div class="between"><span>${label} · ${top} 前四 · ${wins} 登顶</span><div class="row">${results}</div></div>
    ${p.missing?note("另有 "+p.missing+" 局未核实"):""}
    ${details("查看棋盘、换人和装备",followEvidence(lead,{evidence:games},true))}
  </article>`;
}
let traceState;
function showTrace(id){
  const lead=leads.find(l=>l.id===id),row=outsideById.get(id);
  if(!lead||!row)return;
  traceState={lead,row,tier:"",separate:false,group:""};
  const links=rankOrder.slice(0,3).map(k=>link(row.urls[k],classes[k]+"池 "+row.counts[k]+" 席")).join("");
  const route=esc([names(lead.route.seedIds),...lead.route.traits].join(" · "));
  const total=row.players.reduce((n,p)=>n+p.hits,0);
  const shared=row.shared.length?note("反查的 "+total+" 场也都上了"+names(row.shared)):"";
  const detailsText="各池查最近至多 100 席，按两局起筛，另查 "+row.checked+"/"+row.repeated+" 人。只列本人当局大师及以上、战绩和整桌相符的记录。近 28 局不足时按可核场数。";
  showSheet("原样本外的战绩",`<div><div class="between"><b>${route}</b><time class="small">${time(data.trace.asOf)}</time></div>${shared}</div>
    <div class="trace-filter between">${tabs("trace-tier",[["","全部"],...rankOrder.slice(0,3).map(k=>[k,classes[k]])],"")}
      <label class="row"><input type="checkbox" data-field="separate">排除与原样本同桌</label></div>
    <div class="trace-list" aria-live="polite"></div>
    ${details("反查范围",note(detailsText+" 原盘与换人均要求实际占用人口等于结算等级，其余按人数单列。隐私、非目标段位和资料不符的席位跳过。对局池与个人段位可能不同。")+'<div class="row">'+links+'</div>')}`);
  renderTrace();
}
function renderTrace(){
  const {lead,row,tier,separate,group}=traceState;
  const raw=selectedTrace(row,tier,separate);
  const games=raw.flatMap(p=>p.shown);
  const people=group?raw.map(p=>({...p,shown:p.shown.filter(g=>traceGroup(g)===group)}))
    .filter(p=>p.shown.length).sort((a,b)=>b.shown.length-a.shown.length):raw;
  const multiple=people.filter(p=>p.shown.length>=2),one=people.filter(p=>p.shown.length===1);
  const searched=p=>!!state.filter.trim()&&match(p.name);
  const draw=p=>tracePlayer(lead,p,!!tier||separate||!!group);
  for(const group of [multiple,one])group.sort((a,b)=>Number(searched(b))-Number(searched(a)));
  const first=people.flatMap(p=>p.shown.map(g=>g.at)).sort()[0];
  const count=people.length+" 人 · "+multiple.length+" 人复玩"+(first?" · 最早 "+time(first):"");
  const field=dialog.querySelector(".trace-list");
  field.innerHTML=`${traceTable(games,group)}<div class="between"><b>${count}</b>${note("名次从早到晚 · 点开看战绩")}</div>
    ${multiple.map(draw).join("")}${one.length?details("仅核到一局 · "+one.length+" 人",one.map(draw).join(""),!multiple.length||one.some(searched)):""}
    ${people.length?"":empty("暂无符合条件的公开战绩")}`;
  dialog.querySelectorAll("[data-action=trace-tier]").forEach(b=>{
    const on=b.dataset.value===tier;
    b.classList.toggle("active",on);
    b.setAttribute("aria-pressed",String(on));
  });
}
dialog.addEventListener("change",event=>{
  if(event.target.dataset.field==="separate"){
    traceState.group="";
    traceState.separate=event.target.checked;
    renderTrace();
  }
});
