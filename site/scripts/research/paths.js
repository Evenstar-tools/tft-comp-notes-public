// End-board branches show actual groups of matches. They never describe an in-game transition.
const matchSeats = new Map(people.flatMap(p=>p.matches.map(m=>[m[0]+"/"+m[2],{p,m}])));
const tftTableByKey = new Map(env.tables.map((t,i)=>[t.id,i]));
const signalSeats=new Map();
function findSeats(signal){
  if(!signalSeats.has(signal.id)){
    const hits=[];
    for(const mid of signal.matchIds){
      const index=tftTableByKey.get(mid),t=env.tables[index];
      if(!t)continue;
      for(const s of t.seats)if(signal.coreIds.every(id=>s.units.some(u=>u[0]===id)))hits.push([index,s.placement]);
    }
    signalSeats.set(signal.id,hits);
  }
  return signalSeats.get(signal.id);
}
function visibleSeeds(){
  const scopes=data.signals.filter(x=>!x.inCatalog&&match(names(x.coreIds)));
  const chosen=scopes.map(s=>{
    const picked=findSeats(s).filter(([i,p])=>tierAllowed(env.tables[i].seats[p-1].tier,state.seedTier));
    return {...s,picked,lobbies:new Set(picked.map(a=>a[0])).size,games:picked.length};
  }).filter(s=>s.lobbies>=Number(state.minimum||5)).sort((a,b)=>b.lobbies-a.lobbies||b.games-a.games);
  const seed=chosen.find(x=>x.id===state.seed)||chosen[0];
  if(seed)state.seed=seed.id;
  const tools=search("同桌发现 · 搜棋子")+`<div class="row inputs">${select("minimum",[[5,"至少 5 桌"],[10,"至少 10 桌"],[2,"至少 2 桌"]],state.minimum||5,"整桌复现次数")}${select("seedTier",tierOptions,state.seedTier||"","本人当局段位")}</div>`;
  const items=chosen.map(x=>pick("seed",x.id,names(x.coreIds),plural(x.lobbies,"桌")+" · "+plural(x.games,"席"),faces(x.coreIds),seed===x)).join("");
  if(!seed)return split(tools,items,empty("本次没有符合要求的同桌线索"));
  const picked=seed.picked;
  const publicRows=picked.filter(([index,place])=>matchSeats.has(env.tables[index].id+"/"+place));
  const stats=metrics([["涉及桌数",new Set(picked.map(([k])=>k)).size],["同场",picked.length,"席"],["前四",picked.filter(x=>x[1]<=4).length,"席"],["可查玩家",new Set(publicRows.map(([i,s])=>pid(matchSeats.get(env.tables[i].id+"/"+s).p))).size,"人"]]);
  const active=picked.map(([index,place])=>{
    const t=env.tables[index],s=t.seats[place-1],ids=s.units.map(u=>u[0]);
    return {id:t.id,at:t.at,rank:place,level:s.level,ids,seat:matchSeats.get(t.id+"/"+place),index};
  });
  const earliest=active.reduce((m,x)=>Math.min(m,Date.parse(x.at)),Infinity);
  const panel=`<div class="panel"><div class="titleline"><h2>${esc(names(seed.coreIds))}</h2>${badge("四人组合未同时收录","blue")}</div>
    ${note("本档最早 "+(active.length?time(new Date(earliest).toISOString()):"—"))}
    ${stats}${active.length?branches(active,seed.coreIds):empty("这个段位暂时没有该组合")}</div>`;
  return split(tools,items,panel+tableExamples(picked));
}
function branches(rows,core,baseRoster=[]) {
  const agg=new Map();
  for(const x of rows){
    const sig=signature(x.ids);
    const slots=x.ids.length+Number(x.ids.includes("baron-nashor"));
    if(new Set(x.ids).size!==x.ids.length||x.level!==slots||slots<5||slots>10)continue;
    if(!agg.has(sig))agg.set(sig,[]);
    agg.get(sig).push(x);
  }
  const groups=[...agg.values()].map(g=>g.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)))
    .sort((a,b)=>b.length-a.length||Date.parse(a[0].at)-Date.parse(b[0].at));
  if(!groups.length)return note("未见可单独复核的固定名单");
  const top=groups[0][0].ids;
  const root=baseRoster.length?baseRoster:top;
  const selections=groups.slice(0,8);
  const list=selections.map(g=>{
    const first=g[0],owner=g.find(x=>x.seat),lose=g.find(x=>x.seat&&x.rank>4);
    const adds=first.ids.filter(id=>!root.includes(id)),drops=root.filter(id=>!first.ids.includes(id));
    const changes=[drops.length?"下 "+names(drops):"",adds.length?"上 "+names(adds):""].filter(Boolean).join(" · ");
    const marks=[...new Set(g.map(x=>x.id))];
    const before=baseRoster.length?"样板":"最常见盘";
    const btn=button("queue",first.ids.join(","),"加入复核","link");
    const proof=owner?link(playerGame(owner.seat.p,owner.id),owner.seat.p.name):link("https://matches3.metatft.com/"+first.id+".json","八人记录");
    const detail=`<div class="between"><span class="small">${esc(first.level)} 级 · ${marks.length} 桌 · ${g.length} 席</span>
       <div class="row">${proof}${lose&&lose!==owner?link(playerGame(lose.seat.p,lose.id),"看后四局"):""}${btn}</div></div>`;
    return `<li><time>${time(first.at)}</time><p>${esc(changes||before)}</p>${detail}</li>`;
  });
  const prefix=baseRoster.length?"对比样板":"对比最常见盘";
  const hint="按完整名单出现次数排序，展示前 "+list.length+" 种。同一组棋子在不同结算局的分支。";
  const roster=baseRoster.length?"":lineup(top,[],false);
  return section(prefix+" · "+groups.length+" 个分支",roster+note(hint)+`<ul class="tale">${list.join("")}</ul>`);
}
function byPlayerPath(l){
  const rows=l.route?.players.flatMap(p=>{
    const full=peopleById.get(pid(p)),hits=memberHits(p);
    return (full?.matches||[]).filter(m=>hits.has(m[0])).map(m=>({id:m[0],at:m[1],rank:m[2],level:m[3],ids:m[5],seat:{p:full,m}}));
  })||[];
  if(!rows.length)return "";
  const observed=rows.filter(x=>x.seat.m[8]>0 && Date.parse(x.at)-x.seat.m[8]*1000>Date.parse(l.firstDetected));
  const days=new Map();
  for(const x of [...rows].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))){
    const day=time(x.at,true);
    if(!days.has(day))days.set(day,[]);
    days.get(day).push(x);
  }
  const timeline=table(["日期","同打法","玩家","完整盘","发现后开局"],[...days].map(([day,arr])=>
    `<tr><td>${esc(day)}</td><td>${arr.length}</td><td>${new Set(arr.map(x=>pid(x.seat.p))).size}</td>
    <td>${arr.filter(x=>signature(x.ids)===signature(l.rosterIds)&&x.level===l.level).length}</td><td>${arr.filter(x=>observed.includes(x)).length}</td></tr>`));
  return `<div class="panel"><div class="titleline"><h3>打法变化</h3>${badge("截至 "+time(data.asOf))}</div>
    ${timeline}${branches(rows,l.coreIds,l.rosterIds)}</div>`;
}

// A second window uses the original, fixed panel. It never changes the discovery sample.
const followById = new Map((data.follow?.results||[]).map(r=>[r.id,r]));
const followLabel = row => "同打法 "+row.route+" 席 · 完整盘 "+row.exact+" 席";
function followEvidence(lead, row, outside=false) {
  const records = outside?row.evidence:[...row.evidence].sort((a,b)=>Number(b.exact)-Number(a.exact)||Date.parse(b.at)-Date.parse(a.at));
  return records.map(x=>{
    const gear=x.loadout?sampleItems({units:x.loadout}):"";
    const changes=[lead.rosterIds.filter(id=>!x.units.includes(id)),x.units.filter(id=>!lead.rosterIds.includes(id))];
    const txt=[changes[0].length?"下 "+names(changes[0]):"",changes[1].length?"上 "+names(changes[1]):""].filter(Boolean).join(" · ");
    return `<div class="follow-game">
      <div class="between"><div class="row">${place(x.place)}${link(x.url,x.name)}<small>${esc(classes[x.tier])} · ${esc(x.region)} · ${x.level} 级${x.size&&x.size!==x.level?" · "+x.size+" 人":""}</small></div>
      <time class="small">${time(x.at)}</time></div>
      <div class="row">${outside?(x.pool?badge(classes[x.pool]+"池"):"")+(x.sameTable?badge("与原样本同桌"):""):x.route?badge(x.repeat?"原玩家再用":"本次首见","blue"):""}${x.exact?badge("完整盘","good"):badge("同打法")}${esc(txt?"较样板 · "+txt:!x.route?"羁绊档位另核":"")}</div>${gear}
    </div>`;
  }).join("");
}
function revisit(lead) {
  const row = followById.get(lead.id);
  if(!row)return "";
  const title = "原玩家新局 · "+time(data.follow.asOf)+"　"+(row.evidence.length?followLabel(row):"未见同打法或完整盘");
  return `<div class="follow-anchor">${details(title,note("核心同场 "+row.core+" 席。同打法 "+row.players+" 人，原玩家 "+row.known+" 人，本次首见 "+row.first+" 人。")+followEvidence(lead,row))}</div>`;
}
function followSheet() {
  const f=data.follow;
  if(!f)return;
  const rows=topics.filter(t=>followById.has(t.lead?.id)).map(t=>({t,x:followById.get(t.lead.id)}))
    .sort((a,b)=>b.x.exact-a.x.exact||b.x.route-a.x.route||b.x.core-a.x.core);
  const cards=pairs=>pairs.map(({t,x})=>{
    const title=`<div class="between">${button("selectLead",t.id,t.title,"link","right")}${badge("核心 "+x.core+" 席")}</div>`;
    const summary=followLabel(x)+" · 原玩家 "+x.known+" 人 · 首见 "+x.first+" 人";
    return `<div class="follow-entry">${title}${x.evidence.length?details(summary,followEvidence(t.lead,x)):note("本次未见同打法或同级完整盘")}</div>`;
  }).join("");
  const picks=rows.filter(({t})=>t.kind!=="known"),hits=picks.filter(({x})=>x.evidence.length);
  const missing=picks.filter(({x})=>!x.evidence.length),known=rows.filter(({t})=>t.kind==="known");
  const scope=details("复查范围",note("沿用原批 "+f.requested+" 人，可复核 "+f.public+" 人。只看原截点后新开、已结算且整桌核实的同构建排位。另有 "+f.unverified+" 席未核实。首见仅指在原玩家近 28 局窗口未看到这套打法。同打法与完整盘可重叠。"));
  return `<div class="row"><strong>${time(f.start)} → ${time(f.asOf)}</strong><span class="muted">${f.active} 人 · ${f.games} 席 · ${f.tables} 桌</span></div>
    ${scope}<div><h3>有后续记录　${hits.length} 套</h3>${cards(hits)}</div>
    ${missing.length?details("暂未复现 · "+missing.length+" 套",cards(missing)):""}
    ${known.length?details("已收录 · "+known.length+" 套",cards(known)):""}`;
}
