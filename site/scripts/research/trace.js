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
const playerSplit = lead => lead && outsideById.get(lead.id)?.ranked;
const splitPool = split => split?.tiers.find(t=>t.key===state.pool);
function rankedIntro(lead){
  const tier=splitPool(playerSplit(lead));
  if(!tier?.aligned||tier.total.games<100)return "";
  const wins=tier.total.counts[0];
  const main=tier.parts.find(p=>p.games>=100&&p.counts[0]>wins/2);
  if(!main||wins<10)return "";
  return tier.label+"同打法有 "+fmt(wins)+" 次登顶，"+fmt(main.counts[0])+" 次在 "+main.label+"结算。";
}
function rankedLevels(lead){
  const split=playerSplit(lead),tier=splitPool(split);
  if(!tier)return "";
  const level=split.level+" 级";
  const parts=tier.parts.filter(s=>s.games||s.label===level);
  const selector=select("pool",split.tiers.map(t=>[t.key,t.label]),state.pool,"同打法段位");
  const rows=parts.map(s=>statRow(s.label,s,s.label===level));
  if(tier.aligned)rows.unshift(statRow("全部",tier.total));
  const list=statTable(rows,"levels");
  const more=tier.aligned?"":details("总体单查 · 各级合计不同步",statTable([statRow("全部",tier.total)]));
  const stars=tier.stars.map(s=>link(s.url,s.label+"　"+(s.mean==null?"":mean(s.mean)+" · ")+fmt(s.games)+" 席")).join("");
  const compare=stars?'<div class="level-stars"><b>'+avatar(split.probe,26)+esc(level+" "+nameOf(split.probe))+'</b>'+stars+'</div>':"";
  const scope=[names(lead.route.seedIds),...lead.route.traits,time(tier.total.asOf)].join(" · ");
  const rules=data.patch+" · 近 "+data.days+" 天。上列棋子同场，羁绊档位一致，无重复弈子。其余位置、装备、纹章和星级不限。各段位含更高段位，能升到高等级的局往往更顺。";
  const how=stars?" 分星级时固定样板等级和这张牌的星级。原样本外各有至少两位玩家给它两件及以上装备，查数时放开装备。":"";
  return section("同打法 · 结算等级",note(scope)+list+compare+more+
    details("筛选条件",note(rules+how)),selector);
}
function traceProof(id){
  const row=outsideById.get(id);
  if(!row)return [];
  const others=repeaters(row);
  const out=["原样本外回查至 "+time(data.trace.asOf)+" · "+others.length+" 人复玩同打法 · "+traceExact(row)];
  const split=row.ranked;
  const pool=splitPool(split);
  if(pool){
    const lead=leads.find(l=>l.id===id);
    out.push(pool.label+" · 同打法结算等级 · "+time(pool.total.asOf),
      [names(lead.route.seedIds),...lead.route.traits,"无重复棋子"].join(" · "));
    const desc=s=>s.label+" "+fmt(s.games)+" 席"+(s.mean==null?"":" · 均名 "+mean(s.mean))+" "+s.url;
    out.push(...[pool.total,...pool.parts.filter(s=>s.games)].map(desc));
    if(!pool.aligned)out.push("各等级合计与总体不同步，单独看各组。");
    if(pool.stars.length)out.push(split.level+" 级 "+nameOf(split.probe),...pool.stars.map(desc));
  }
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
