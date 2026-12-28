const tierOptions=[["","大师以上"],["GRANDMASTER","宗师以上"],["CHALLENGER","王者"]];
const tierAllowed = (tier,filter) => rankOrder.slice(0,rankOrder.indexOf(filter||"MASTER")+1).includes(tier);
function placeSeries(rows,active,focus) {
  if(!rows.length)return empty("没有符合条件的对局");
  return `<div class="series">${rows.map(m=>{
    const [id,at,rank]=m,title=time(at)+" · "+m[3]+" 级 · 第 "+rank+" 名";
    return `<button ${action("game",id)} class="rank ${rank===1?"first":rank<=4?"hit":""} ${active===id?"active":""} ${focus&&!focus(m)?"dim":""}" title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${active===id}">${rank}</button>`;
  }).join("")}</div>`;
}
function gameLine(p,m,roster,large=false) {
  const [id,at,rank,level,tier,ids,version,items]=m;
  const diff=roster?.length?[roster.filter(k=>!ids.includes(k)),ids.filter(k=>!roster.includes(k))]:null;
  const text=diff?[diff[0].length?"少 "+names(diff[0]):"",diff[1].length?"多 "+names(diff[1]):""].filter(Boolean).join(" · "):null;
  return `<div class="game">${place(rank)}<span>${time(at)} · ${classes[tier]||"—"} · ${level} 级</span>${link(playerGame(p,id),"MetaTFT 战绩")}</div>
    ${large?lineup(ids):`<div class="row">${ids.map(i=>avatar(i,35)).join("")}</div>`}
    ${diff?note(large?(diff[0].length?"缺少核心 · "+names(diff[0]):"核心同场 · "+names(roster)):(text?"对比样板 · "+text:"与样板名单相同")):""}
    ${items?details("当局星级与配装",table(["棋子","星级","装备"],items.map(([stars,...gear],i)=>
      `<tr><td>${esc(nameOf(ids[i]))}</td><td>${stars}</td><td>${esc(gear.map(k=>data.gear[k]).join(" · ")||"—")}</td></tr>`),"loadout")
      +note(version==="match"?"已核对局构建号":"按该服实装时间归入补丁")):""}`;
}
function frequent(person){
  const rows=person.matches.filter(m=>tierAllowed(m[4],state.tier));
  const choices=person.specialties.map(spec=>{
    const subset=rows.filter(m=>spec.coreIds.every(id=>m[5].includes(id)));
    return {...spec,games:subset.length,subset};
  }).filter(x=>x.games>0).sort((a,b)=>b.games-a.games);
  return {p:person,rows,choices,best:choices[0]?.games||0};
}
function peoplePage() {
  const allRows=people.map(frequent).filter(q=>q.rows.length&&(state.popular!=="often"||q.best>=7))
    .sort((a,b)=>b.best-a.best||b.rows.length-a.rows.length);
  const filtered=allRows.filter(({p,choices})=>match([p.name,p.region,...choices.map(c=>names(c.coreIds))].join(" ")));
  const chosen=filtered.find(x=>pid(x.p)===state.player)||filtered[0];
  state.player=chosen?pid(chosen.p):"";
  const tools=search("玩家、区服或常用棋子")+`<div class="row inputs">${select("tier",tierOptions,state.tier,"当局段位")}${select("popular",[["any","全部频次"],["often","同核心 ≥ 7 局"]],state.popular,"同核心频次")}</div>`;
  const rows=filtered.map(({p,choices,rows,best})=>pick("person",pid(p),p.name,
    badge(p.region)+" "+(best?esc(names(choices[0].coreIds))+" · "+best+"/":"")+rows.length+" 局",faces(choices[0]?.coreIds||p.matches.at(-1)[5]),chosen?.p===p)).join("");
  const count=filtered.reduce((v,p)=>v+p.rows.length,0);
  const head=heading("高分玩家",plural(filtered.length,"人")+" · "+plural(count,"份段位内战绩"),button("scope","","采样范围")+button("early","","早于收录的对局"));
  return head+split(tools,rows,chosen?playerPanel(chosen):empty("没有找到玩家"));
}
function ownResults(rows,main) {
  const rest=rows.filter(m=>!main.includes(m));
  const count=list=>list.filter(m=>m[2]<=4).length+" / "+list.length;
  const levels=rows=>Array.from(new Set(rows.map(m=>m[3]))).sort((a,b)=>a-b);
  const byLevel=levels(rows).map(level=>{
    const yes=main.filter(m=>m[3]===level), other=rest.filter(m=>m[3]===level);
    return `<tr><td>${level} 级</td><td>${yes.length?count(yes):"—"}</td><td>${other.length?count(other):"—"}</td></tr>`;
  });
  const diff="入选前四 "+count(main)+(rest.length?" · 其余前四 "+count(rest):"");
  return details(diff,table(["结算等级","命中 · 前四/局数","其余 · 前四/局数"],byLevel)+note("其余局只代表未满足当前条件。转阵和未成型的局也可能在里面。"));
}
function playerPanel({p,choices,rows}){
  const pin=state.pin?.player===pid(p)?state.pin:null;
  if(pin){
    const subset=rows.filter(m=>pin.hits.has(m[0]));
    if(subset.length)choices=[{...pin,subset,games:subset.length},...choices.filter(c=>c.id!==pin.id)];
  }
  const current=choices.find(f=>f.id===state.route)||choices[0];
  const main=current?.subset||rows;
  const game=rows.find(m=>m[0]===state.game)||main.at(-1);
  const head=`<div class="titleline"><div class="hero"><h2>${esc(p.name)}</h2>${badge(p.region)}</div>${link(p.url,"MetaTFT 主页")}</div>`;
  const options=choices.length?select("route",choices.map(c=>[c.id,(c.label||names(c.coreIds))+" · "+c.games+" 局"]),current.id,"常用核心"):badge("没有重复核心");
  const summary=metrics([[current?"同场 / 本档":"本档",current?main.length+" / "+rows.length:rows.length],["前四",main.filter(m=>m[2]<5).length,"局"],
    ["登顶",main.filter(m=>m[2]===1).length,"局"],["最早见于",time(main[0][1],true)]]);
  const record=`<div class="between"><h3>近 ${rows.length} 局</h3><span class="small">从早到晚 · 淡色为未命中</span></div>
    ${placeSeries(rows,game[0],current?(m=>main.includes(m)):null)}
    ${gameLine(p,game,current?.coreIds,true)}`;
  const topic=topicById.get(current?.source)||topics.find(t=>t.lead?.id===current?.id);
  const linked=topic?button("openTopic",topic.id,"研究这套","","arrow"):"";
  const agg=choices.map(c=>`<tr class="${current===c?"mark":""}"><td>${button("route",c.id,c.label||names(c.coreIds),"link")}</td>
      <td>${c.games}</td><td>${c.subset.filter(m=>m[2]<=4).length}</td><td>${c.subset.filter(m=>m[2]===1).length}</td></tr>`);
  return `<div class="panel">${head}<div class="between">${options}${linked}</div>${summary}
    ${note("按当局段位筛选。本人本补丁可查 "+p.games+" / 28 局。")}
    ${current?ownResults(rows,main):""}<div class="section">${record}</div></div>`+(choices.length?
    `<div class="panel"><div class="titleline"><h3>${pin?"选题与常用核心":"常用核心"}</h3>${note("同一局可命中多组")}</div>${table(["棋子同场","局数","前四局","登顶局"],agg)}</div>`:"");
}
function scopeText(){
  return metrics([["完整 28 局",coverage.completePlayers,"人"],["同桌补入",coverage.lobbyPlayers,"人"],["去重对局",fmt(coverage.lobbies)]])+
    `<p class="intro">${esc(data.patch)} · 排位 · 北京时间 ${time(coverage.firstSeen)} 至 ${time(coverage.latestSeen)}。仅用公开可查对局和当局段位。不同玩家同一桌各记一席。</p>
    ${table(["区服","玩家","满 28 局","战绩","整桌"],coverage.regions.map(r=>`<tr><td>${esc(r.region)}</td><td>${r.players}</td><td>${r.completePlayers}</td><td>${r.records}</td><td>${r.tables}</td></tr>`))}
    ${note("逐局核对构建号 "+fmt(coverage.versionSource?.match)+" 席，按各服实装时间归入 "+fmt(coverage.versionSource?.rollout)+" 席。")}
    ${note(coverage.sampling.method)}${note("仅公开记录。未核齐的对局不参与同桌比较。")}`;
}
function earliest(){
  const ahead=data.leaders.filter(x=>x.shortlistedAt).length;
  return data.leaders.length?metrics([["提前入选",ahead,"盘"],["事后回查",data.leaders.length-ahead,"盘"]])+
    data.leaders.map(x=>section(x.guide,lineup(x.rosterIds,[],false)+
      `<p class="intro">${x.firstSeen?"可查对局 "+time(x.firstSeen)+" · ":""}${x.shortlistedAt?"入选 "+time(x.shortlistedAt)+" · ":""}收录 ${time(x.recordedAt)}</p>
      <div class="game">${x.placement?place(x.placement)+link(x.url,x.name):""}${link(x.guideUrl,x.board)}</div>`,
      x.shortlistedAt?badge("早 "+x.hoursEarly+" 小时","good"):badge("事后回查"))).join("")+
    note("只比结算等级和棋子名单。提前入选须有当时的选题记录，专属强化需另核。"):empty("当前没有早于收录的样板战绩");
}
