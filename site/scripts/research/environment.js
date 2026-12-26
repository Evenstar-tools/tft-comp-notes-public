const resultNames = r=>r.result==="A"?[r.a.name,r.b.name]:r.result==="B"?[r.b.name,r.a.name]:[];
const roundLabel = r=>resultNames(r).length?resultNames(r).join(" 胜 "):r.a.name+" 对 "+r.b.name;
const roundNumber = r=>r.round.split("-").reduce((a,n)=>a*10+Number(n),0);
const battlePair = r=>[r.matchId,...[r.a.name,r.b.name].sort()].join("|");
const battlePower = seat=>{
  const complete=seat.units.every(u=>u.stars&&assets[u.id]?.cost);
  const icons=seat.units.reduce((s,u)=>s+u.items.length,0);
  const delivered=seat.loadout;
  return {complete,three:seat.units.filter(u=>u.stars>2).length,
    value:seat.units.reduce((s,u)=>s+(assets[u.id]?.cost||0)*3**((u.stars||1)-1),0),
    items:delivered,icons};
};
function similarPower(r) {
  const a=battlePower(r.a),b=battlePower(r.b);
  return r.paired&&a.complete&&b.complete&&a.value&&b.value&&r.a.level!=null&&r.a.level===r.b.level&&a.three===b.three&&Math.abs(a.items-b.items)<=2&&Math.min(a.value,b.value)>=.8*Math.max(a.value,b.value);
}
const indexedRounds=rounds.map((r,i)=>({...r,i})).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||roundNumber(a)-roundNumber(b));
function roundsPage(){
  const chosen=indexedRounds.filter(r=>match(r.matchId+r.a.name+r.b.name+r.round+names([...r.a.units,...r.b.units].map(u=>u.id))) &&
    (state.evidence==="paired"?r.paired:state.evidence==="similar"?similarPower(r):true));
  const r=chosen.find(m=>m.i===state.round)||chosen[0];
  const n=rounds.filter(x=>x.paired).length;
  const head=heading("逐波交手",rounds.length+" 个回合 · "+n+" 次双向核对 · "+rounds.filter(similarPower).length+" 次成型接近",button("roundScope","","比较条件"));
  if(!rounds.length)return head+empty("这批没有公开回合记录。可在同桌环境查看结算盘。");
  const tools=search("回合、玩家或棋子")+tabs("evidence",[["all","全部"],["paired","双方核对"],["similar","成型接近"]],state.evidence||"all","tabs");
  let group="";
  const choices=chosen.map(q=>{
    const divider=group!==q.matchId?`<div class="section-label">${esc(q.matchId)} · ${time(q.at)}</div>`:"";
    group=q.matchId;
    const summary=q.paired?badge("双方核对","good"):badge("单视角");
    const tags=[q.a,q.b].map(s=>s.level?s.level+" 级":"可见 "+s.units.length+" 人");
    return divider+pick("round",q.i,roundLabel(q),summary+esc(tags.join(" / ")),`<b class="round-no">${esc(q.round)}</b>`,q===r);
  }).join("");
  return head+split(tools,choices,r?roundPanel(r):empty("没有满足这些条件的回合"));
}
function roundPanel(r){
  const repeated=indexedRounds.filter(x=>battlePair(x)===battlePair(r));
  const cycle=data.cycles?.find(c=>c.includes(r.i))||data.cycles?.find(c=>rounds[c[0]].matchId===r.matchId);
  const field=new Array(56).fill(null);
  for(const side of ["a","b"]){
    for(const u of [...r[side].units,...(r[side].summons||[])]){
      const slot=side==="a"?28+u.position:27-u.position;
      field[slot]={...u,slot,source:r[side].name};
    }
  }
  const active=field[state.unit]||field.find(u=>u?.items?.length)||field.find(u=>u?.id);
  const cells=field.map((u,i)=>{
    if(!u)return '<span class="hex"></span>';
    const stars=u.stars?"★".repeat(u.stars):"";
    const visual=u.id&&assets[u.id]?.icon?`<img src="${assets[u.id].icon}" alt="">`:`<span class="summon">${esc(u.name)}</span>`;
    const label=u.source+" · "+u.name+" "+stars;
    return `<button ${action("unit",i)} class="hex ${active===u?"on":""}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${active===u}">${visual}<i>${stars}</i></button>`;
  }).join("");
  const cap=k=>`<div class="cap"><span class="${r.result===k.toUpperCase()?"winner":""}">${esc(r[k].name)} ${r.result===k.toUpperCase()?"· 胜":""}</span>
      <small>${r[k].level?r[k].level+" 级":r[k].units.length+" 名可见"}</small></div>`;
  const related=repeated.map(m=>button("round",m.i,m.round+" "+(resultNames(m)[0]===r.a.name?"胜":resultNames(m).length?"负":"—"),m===r?"active":"")).join("");
  const proof=(field,label)=>r[field]?`<a class="external" target="_blank" rel="noopener" href="./逐波原图/${encodeURIComponent(r[field])}">${esc(label)}</a>`:"";
  const evidence=[["a","image","url"],["b","reverseImage","reverseUrl"]].filter(([k,img,url])=>r[url]).map(([k,img,url])=>
    `<div class="between">${link(r[url],r[k].name)}${proof(img,"原图")}</div>`).join("");
  const loop=cycle?.map(i=>button("round",i,rounds[i].round+"　"+roundLabel(rounds[i]),i===r.i?"active":"")).join("");
  const panel=`<div class="panel"><div class="titleline"><h2>${r.round} · ${esc(roundLabel(r))}</h2>${badge(r.paired?"双方核对":"单视角",r.paired?"good":"warn")}</div>
    <div class="duo"><div><div class="arena">${cap("b")}<div class="hexes">${cells}</div>${cap("a")}</div>
    <div class="keyline"><b>${esc(active?.name)}</b>　${esc(active?.source)} ${active?.stars?esc(active.stars)+" 星":""}
    ${note(active?.items?.join(" · ")||(!active?.id?"召唤物":!active?.stars?"未核对星级与装备":"未见装备"))}</div></div>
    <div><h3>${esc(r.a.name)} 视角</h3><div class="round-links inputs">${related}</div>
      ${r.damage!=null?note(r.round+(r.damage>0?" · 打掉对方 ":" · 扣血 ")+Math.abs(r.damage)):r.hpLoss?note(r.round+" · 扣血 "+r.hpLoss):""}
      ${section("这一波的差距",powerTable(r))}
      ${section("对局证据",evidence+note(r.evidence))}
      ${loop?section("同桌三人交手",`<div class="round-links loop">${loop}</div>`+note("不同回合的实战片段，单视角未排除镜像。")):""}
    </div></div>${roundChanges(r,repeated)}</div>`;
  return panel;
}
function powerTable(r){
  const fields=[battlePower(r.a),battlePower(r.b)];
  const items=["等级","可见棋子","可见三星以上","装备图标","扣除散件、人口装和随机装","棋子折价下限"];
  return table(["","下方","上方"],items.map((s,i)=>{
    const cells=[r.a,r.b].map((side,k)=>fmt([side.level,side.units.length,fields[k].three,fields[k].icons,fields[k].items,fields[k].value][i]));
    if(i===4&&fields.every(f=>f.items===f.icons))return "";
    if(!r.paired&&i>1)return "";
    return `<tr><td>${s}</td><td>${cells[0]}</td><td>${cells[1]}</td></tr>`;
  }))+note(similarPower(r)?"这一波符合成型接近条件":r.paired?(!fields.every(f=>f.complete)?"未标星按一星计下限，未列入同等成型。":"等级、三星数、装备或棋子折价不满足比较条件。"):"只展示可见棋子，不比较成型。");
}
function roundChanges(current,same) {
  if(!current.paired)return "";
  const previous=same.filter(x=>x.paired&&roundNumber(x)<roundNumber(current)).at(-1);
  if(!previous)return "";
  const rows=[current.a,current.b].map(side=>{
    const prior=[previous.a,previous.b].find(x=>x.name===side.name);
    const mapById=new Map(prior.units.map(x=>[x.id,x]));
    const added=side.units.filter(u=>!mapById.has(u.id)), left=prior.units.filter(u=>!side.units.some(x=>u.id===x.id));
    const upgrades=side.units.filter(u=>mapById.has(u.id)&&u.stars&&mapById.get(u.id).stars&&mapById.get(u.id).stars<u.stars)
      .map(u=>u.name+" "+mapById.get(u.id).stars+" → "+u.stars+"★");
    const cell=n=>(1+Math.floor(n/7))+"排"+(1+n%7)+"格";
    const moved=side.units.filter(u=>mapById.has(u.id)&&u.position!==mapById.get(u.id).position&&
      side.units.filter(x=>x.id===u.id).length===1&&prior.units.filter(x=>x.id===u.id).length===1)
      .map(u=>u.name+" "+cell(mapById.get(u.id).position)+" → "+cell(u.position));
    const equip=side.units.filter(u=>mapById.has(u.id)&&mapById.get(u.id).items.length!==u.items.length)
      .map(u=>u.name+" "+mapById.get(u.id).items.length+" → "+u.items.length+" 件");
    const parts=[added.length?"上 "+names(added.map(u=>u.id)):"",left.length?"下 "+names(left.map(u=>u.id)) :"",...upgrades,...equip].filter(Boolean);
    return `<p>${esc(side.name)}　${esc(parts.join(" · ")||"未见明确上下场、升星或装备数变化")}</p>`+
      (moved.length?details(side.name+" · "+moved.length+" 人换位",moved.map(m=>`<p>${esc(m)}</p>`).join("")+note("按各自视角从前排往后、从左到右数格。")):"");
  });
  return section("对比上次相遇 · "+previous.round,rows.join(""),button("round",previous.i,"回看上一波","link","back"));
}

function envPage(){
  const filters=tabs("group",[["pool","同行与同费"],["pairs","同级成型"],["seeds","新组合"]],state.group);
  return heading("同桌环境",plural(env.tables.length,"桌")+" · 大师以上 "+plural(env.eligible,"席"),filters)+
    (state.group==="pairs"?pairPage():state.group==="seeds"?visibleSeeds():exposurePage());
}
const envKey=x=>x.id+"."+x.level;
function exposurePage(){
  const list=env.exposures.filter(x=>x.cost===state.cost&&match(nameOf(x.id)+x.level+"级"))
    .map(x=>({...x,seats:x.seats.filter(q=>tierAllowed(q.tier,state.poolTier))})).filter(x=>x.seats.length)
    .sort((a,b)=>b.seats.length-a.seats.length);
  const choice=list.find(x=>envKey(x)===state.exposure)||list[0];
  state.exposure=choice?envKey(choice):"";
  const tiers=select("poolTier",tierOptions,state.poolTier||"","本人当局段位");
  const tools=search("棋子或结算等级")+tabs("cost",[1,2,3,4,5].map(i=>[i,i+"费"]),state.cost,"tabs")+tiers;
  const choices=list.map(x=>pick("exposure",envKey(x),nameOf(x.id)+" · "+x.level+" 级",plural(x.seats.length,"席")+" · "+new Set(x.seats.map(y=>y.table)).size+" 桌",avatar(x.id),x===choice)).join("");
  if(!choice)return split(tools,choices,empty("这批没有符合条件的持装棋子"));
  const {seats,id,level}=choice;
  const alone=seats.filter(s=>s.copies===0);
  const slots=alone.map(s=>s.peers).sort((a,b)=>a-b);
  const cut=slots[Math.floor((slots.length-1)/2)];
  const panel=`<div class="panel"><div class="titleline"><div class="hero">${avatar(id,44)}<h2>${esc(nameOf(id))} · ${level} 级</h2></div></div>
    ${note("本人带至少两件。按结算盘对比同桌其余七人。")}
    ${section("几个人在抢",observationTable([["无其他带装",seats.filter(s=>!s.other)],["另 1 人带装",seats.filter(s=>s.other===1)],["另 2 人以上",seats.filter(s=>s.other>=2)]]))}
    ${section("全桌独家时，其他同费卡拿得多吗",cut==null?empty("其余七人都没上这张卡的样本不足"):
      observationTable([["同费 ≤ "+cut+" 张",alone.filter(s=>s.peers<=cut)],["同费 > "+cut+" 张",alone.filter(s=>s.peers>cut)]],3)+note("仅看另七人都没上"+nameOf(id)+"的 "+alone.length+" 席，以同费张数中位数分组。"))}
    ${details("计算条件",`<p>不计散件和人口装。窃贼手套和光明手套各算一件。</p><p>一至四星按 1、3、9、27 张折算。无其他带装仍可能有人挂单卡。成型率与名次只在满 100 席时列出。</p>
      <p>只见结算时的场上棋子，看不到备战席、走盘过程和实际卡池。不能由此推算下一抽或断定同行拖累了名次。</p>${note(env.sampling?.method||"")}`)}
    </div>`;
  const options=[seats.filter(s=>!s.other),seats.filter(s=>s.other===1),seats.filter(s=>s.other>1),alone.filter(s=>s.peers<=cut),alone.filter(s=>s.peers>cut)];
  const look=state.examples!==null?options[state.examples]:seats;
  return split(tools,choices,panel+tableExamples((look||[]).map(s=>[s.table,s.place]),id));
}
function observationTable(groups,offset=0){
  return table(["同桌其他人","席数","≥ 2 星","≥ 3 星","均名","前四"],groups.map(([name,rows],i)=>{
    const n=rows.length;
    const count=f=>rows.filter(f).length;
    const qty=k=>n>=100?pct(count(x=>x.stars>=k)/n):count(x=>x.stars>=k)+" 席";
    const view=n?button("examples",offset+i,fmt(n),"link"):"0";
    return `<tr class="${state.examples===offset+i?"mark":""}"><td>${esc(name)}</td><td>${view}</td>${n?
      `<td>${qty(2)}</td><td>${qty(3)}</td><td>${n>=100?mean(rows.reduce((v,r)=>v+r.place,0)/n):"—"}</td><td>${n>=100?pct(count(x=>x.place<=4)/n):"—"}</td>`:
      '<td colspan="4">—</td>'}</tr>`;
  }));
}
function pairPage(){
  const entries=env.pairs.map((p,i)=>({...p,i})).filter(p=>match(p.a+p.b));
  const cur=entries.find(e=>e.i===state.pair)||entries[0];
  if(cur)state.pair=cur.i;
  const rows=entries.map(p=>pick("pair",p.i,p.a+" / "+p.b,plural(p.pairs.length,"组")+" · "+plural(new Set(p.pairs.map(s=>s[0])).size,"桌"),"",p===cur)).join("");
  const filters=search("两个阵容中的任意一个");
  if(!cur)return split(filters,rows,empty("没有符合要求的同桌组合"));
  const left=cur.pairs.filter(([,a,b])=>a<b).length;
  const intro=`<div class="panel"><div class="titleline"><h2>同桌谁先出局</h2>${badge("结算名次","blue")}</div>
    ${metrics([[cur.a+" 靠前",left,"次"],[cur.b+" 靠前",cur.pairs.length-left,"次"],["独立桌",new Set(cur.pairs.map(s=>s[0])).size]])}
    <p class="intro">这两套在同一桌结算，未必直接交手。</p>
    ${details("成型与识别条件",`<p>双方大师以上、同级，三星以上棋子数相等，装备差至多 2 件，较低棋子折价不低于另一方的 80%。仅匹配双方主 C 带装、名单重合至少四分之三且相似度领先的攻略。跳过过渡盘、英雄强化。散件和人口装不计，窃贼手套含光明版算一件。相同桌可能有多组。</p>
      ${note("识别 "+env.identified+" 席，其中 "+env.partial+" 席主 C 装备未齐，未列入比较。英雄强化不从终盘推断。")}`)}
    </div>`;
  return split(filters,rows,intro+tableExamples(cur.pairs));
}
function tableExamples(groups,key){
  if(!groups.length)return "";
  const i=state.table<0||state.table>=groups.length?0:state.table;
  const [index,...focal]=groups[i],match=env.tables[index];
  const url=match.seats.find(s=>s.url)?.url;
  const options=groups.map(([k,a,b],j)=>[j,(j+1)+" · "+time(env.tables[k].at)+" · 第 "+a+(b?" / "+b:"")+" 名"]);
  const menu=select("table",options,i,"选择同桌样本");
  const rows=match.seats.map(s=>{
    const title=s.guide?s.guide+(s.carriesGeared?"":" · 装备未齐"):"";
    const details=s.units.map(([id,stars,n])=>`<span class="worn ${id===key?"on":""}" title="${esc(nameOf(id)+" · "+stars+" 星 · "+n+" 件")}">${avatar(id,32)}<i>${stars}</i></span>`).join("");
    const cap=s.url?link(s.url,"战绩"):esc(classes[s.tier]||s.tier||"—");
    return `<div class="seat ${focal.includes(s.placement)?"focus":""}">${place(s.placement)}
      <div><div class="between"><span>${s.level} 级　${esc(title)}</span><span class="small">${s.items} 件 · 折价 ${s.value}　${cap}</span></div>
      <div class="ribbon">${details}</div></div></div>`;
  }).join("");
  const clear=state.examples===null?"":button("examples","all","全部样本","link");
  return `<div class="panel" id="wholeTable"><div class="titleline"><h3>八人结算</h3><div class="row">${clear}${menu}</div></div>
    <div class="between"><span class="muted">${esc(match.id)}</span>${url?link(url,"查看 MetaTFT"):link("https://matches3.metatft.com/"+match.id+".json","八人记录")}</div>
    ${rows}</div>`;
}
