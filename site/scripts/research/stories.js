// A discovery row, a same-level study and a published guide have separate identities.
const signature = ids => [...ids].sort().join(".");
const linkedStudies = new Set();
const integrated = leads.map(lead=>{
  const study=studies.find(s=>s.sourceIds.includes(lead.id)&&signature(s.rosterIds)===signature(lead.rosterIds))
    || studies.find(s=>signature(s.rosterIds)===signature(lead.rosterIds)&&s.level===lead.level&&s.guide===lead.guide);
  if(study)linkedStudies.add(study.id);
  return {lead,study};
});
const topics = integrated.concat(studies.filter(s=>!linkedStudies.has(s.id)).map(study=>({study}))).map(({lead,study})=>{
  const r=study||lead, id=study?.id||"track."+lead.id;
  const kind=lead?.kind||study.kind;
  const title = r.guide && kind==="variant" && r.into.length ? r.guide+" · "+r.level+"级换"+r.into.map(n=>n.split(" · ")[0]).join("、") : kind==="known"?r.guide||r.name:r.name;
  const verdict = study?.verdict??lead.verdict;
  const weight = kind==="known"?0:kind==="new"&&lead?.players[0]?.games>=7?50:verdict==="值得复核"?40:verdict==="有转复核"?37:verdict==="核对羁绊"?35:kind==="new"?30:study?20:10;
  return {id,title,kind,verdict,weight,r,lead,study};
}).sort((a,b)=>b.weight-a.weight||(b.lead?.exactRepeatPlayers??-1)-(a.lead?.exactRepeatPlayers??-1));
const topicById = new Map(topics.map(t=>[t.id,t]));
const names = ids => ids.map(id=>nameOf(id).split(" · ")[0]).join("、");
function storyPage(){
  const list=topics.filter(t=>{
    const allowed=state.kind==="all"?t.kind!=="known":state.kind==="watch"?!!decisions[t.id]:state.kind===t.kind;
    return allowed && match([t.title,t.r.guide,t.r.name,...t.r.roster,...(t.lead?.players.map(p=>p.name)||[]),...traceNames(t.lead?.id)].join(" "));
  });
  const active=list.find(t=>t.id===state.topic)||list[0];
  state.topic=active?.id||"";
  const tools=search("阵容、棋子或玩家")+tabs("kind",[["all","选题"],["new","新阵"],["variant","换人"],["known","已收录"],["watch","已标记"]],state.kind,"tabs");
  const choices=list.map(t=>{
    const it=t.lead;
    const decision=decisions[t.id]?.status;
    const traced=outsideById.get(it?.id);
    const hint=decision||(traced&&repeaters(traced).length?"另有 "+repeaters(traced).length+" 人复玩":it?.verdict==="单人线索"?"首轮单人":t.verdict);
    const sub=it ? (traced?"首轮 ":"")+it.exactPlayers+" 人 · "+it.exact.games+" 局完整盘" : t.study.level+" 级 · 四档段位";
    return pick("topic",t.id,t.title,badge(hint,decision?"blue":hint==="值得复核"?"good":["核对羁绊","有转复核"].includes(hint)?"warn":"")+esc(sub),faces(t.r.coreIds),t===active);
  }).join("");
  const intro=heading("今日选题",plural(coverage.players,"位玩家")+" · "+plural(coverage.records,"份战绩")+" · "+plural(studies.length,"项复核"),
    (data.follow?button("revisit","","发现后复查"):"")+button("tab","review","复查攻略","","right"));
  return intro+split(tools,choices,active?story(active):empty("换个关键词或筛选条件"));
}
function swapDetails(item) {
  if(!item?.original?.length)return "";
  const swap=(label,names,cls)=>names?.length?`<b class="${cls}">${label} ${esc(names.join("、"))}</b>`:"";
  const traits=item.naturalChanges;
  return `<div class="delta">${swap("下",item.out,"bad-text")}${swap("上",item.into,"good-text")}${traits?"<span>天然羁绊 · "+esc(traits)+"</span>":""}</div>`
    +details("原盘 · "+(item.board||item.guide),lineup(item.originalIds||item.original.map(idOf)));
}
// A thin sample can lack star splits. Keep it in the full-board comparison.
// Never mix different controls within a column, even for the same roster.
function sameSlot(study, candidates, key) {
  const tier=s=>s.tiers.find(t=>t.key===key);
  const control=s=>s?.url&&Array.isArray(s.counts)?JSON.stringify([s.url,s.counts]):null;
  const base=tier(study)?.original;
  const fixed=control(base);
  if(!fixed)return null;
  const rows=candidates.filter(s=>s.batchAt===study.batchAt&&s.teamId===study.teamId&&s.level===study.level
    &&s.outIds.length===1&&s.outIds[0]===study.outIds[0]&&s.intoIds.length===1
    &&s.swapStars&&signature(s.swapStars)===signature(study.swapStars)&&control(tier(s)?.original)===fixed);
  if(rows.length<2)return null;
  const columns=[{label:"整盘",original:base,variant:s=>tier(s).variant}];
  for(const [code,label] of [["slot1","一星"],["slot2","两星"]]){
    const split=s=>tier(s).comparisons.find(t=>t.key===code);
    const available=rows.map(split).filter(Boolean);
    const original=available[0]?.original;
    const ref=control(original);
    if(ref&&available.every(t=>control(t.original)===ref)){
      columns.push({label,original,variant:s=>split(s)?.variant});
    }
  }
  return {rows,columns};
}
function swapPanel(study) {
  if(study?.outIds.length!==1||study.intoIds.length!==1||!study.swapStars)return "";
  const key=state.pool;
  const comparison=sameSlot(study,studies,key);
  if(!comparison)return "";
  const {rows,columns}=comparison;
  const cell=stat=>{
    if(!stat)return "<td>—</td>";
    const value=stat.games>=100&&Number.isFinite(stat.mean)?"<b>"+mean(stat.mean)+"</b>":"";
    return `<td>${value}${link(stat.url,fmt(stat.games)+" 席","count")}</td>`;
  };
  const line=(unit,stats,other)=>{
    const card=nameOf(unit),active=other?.id===study.id;
    const title=other&&!active?button("swapTopic",other.id,card,"link"):esc(card);
    return `<tr class="${active?"mark":""}"><th scope="row"><span class="swap-hero">${avatar(unit,28)}${title}</span></th>${stats.map(cell).join("")}</tr>`;
  };
  const lines=[line(study.outIds[0],columns.map(c=>c.original)),
    ...rows.map(s=>line(s.intoIds[0],columns.map(c=>c.variant(s)),s))];
  const selectTier=select("pool",study.tiers.map(x=>[x.key,x.label]),key,"补位对照段位");
  const controls=columns.length>1&&study.swapStars.length?(columns.length===3?"后两列":"末列")+"固定"+names(study.swapStars)+"两星。":"";
  return section(study.level+" 级补位对照",table(["补位",...columns.map(c=>c.label)],lines,"swaps")+
    (controls?note(controls):""),selectTier);
}

function story(t){
  const {r,lead:l,study:s}=t;
  const head=`<div class="titleline"><div class="hero"><h2>${esc(t.title)}</h2>${badge(t.kind==="new"?"库外候选":t.kind==="known"?"已收录":"变阵",t.kind==="new"?"blue":"")}</div>
    ${button("draft",t.id,decisions[t.id]?"编辑草稿":proposals.has(t.id)?"看建议稿":"写入草稿","primary","edit")}</div>`;
  const labels = `<div class="between"><span class="muted">${r.level} 级样板</span><div class="actions">${r.guideUrl?link(r.guideUrl,"原攻略"):""}${button("copyBoard",t.id,"复制名单","link","copy")}${button("queue",r.rosterIds.join(","),"复核条件","link")}${editLink(r.rosterIds,t.title)}</div></div>`;
  const times = l?`<div class="history-time"><span>${outsideById.has(l.id)?"首轮 · ":""}核心最早 ${time(l.firstSeen)}</span><span>${outsideById.has(l.id)?"首轮 · ":""}完整盘最早 ${time(l.earliestExact||l.exactFirstSeen)}</span><span>完整盘入选 ${time(l.shortlistedAt||l.firstDetected)}</span></div>`
    :`<div class="history-time"><span>${s.id.startsWith("follow.")?"复查窗口首见":"库内最早"} ${time(s.firstSeen)}</span><span>发现 ${time(s.firstDetected)}</span></div>`;
  const observation=s?.note||l?.change||"";
  const advice=s?.originalIds.length&&state.pool!=="diamond"&&!observation.includes("钻石以上")?
    "钻石以上复核 · "+observation:observation;
  const scan=s&&t.kind==="new"?s.tiers.map(v=>[v.label,v.core]).filter(([,stat])=>stat):[];
  const splitRanks=scan.length?details("各段位 · "+names(s.coreIds)+"同场",statTable(scan.map(([label,stat])=>statRow(label,stat)))+
    note("不限等级和其他补位。段位池逐级包含，席数可点开查筛选。")):"";
  const contrast=scan.filter(([,v])=>v.games>=100&&Number.isFinite(v.mean));
  const firstTier=contrast[0],upper=contrast.at(-1);
  const rankLine=contrast.length>=2&&firstTier[0]===scan[0][0]?
    `<div class="row"><b>${esc(names(s.coreIds))}同场</b>${[firstTier,upper].map(([label,v])=>link(v.url,label+" "+mean(v.mean)+" · "+fmt(v.games)+" 席")).join("")}</div>`:"";
  const visibility=l?.inFrequencyGroups===false && l?.exactEvidence?.gm72Games>0?badge("未进同级高频组","warn"):"";
  const hasSplit=playerSplit(l),intro=hasSplit?rankedIntro(l):advice;
  const broad=hasSplit&&scan.length?details("放宽到"+names(s.coreIds)+"同场",note(time(s.batchAt||data.studyAt)+" · 不限人口和补位")+
    statTable(scan.map(([label,stat])=>statRow(label,stat)))+note(advice)):rankLine+splitRanks;
  const first=`<div class="panel">${head}${storyHeadline(t)}${intro?'<p class="intro">'+esc(intro)+'</p>':""}${labels}${lineup(r.rosterIds,t.kind==="variant"?(r.intoIds||r.into.map(idOf)):[])}
    ${swapDetails(r)}${swapPanel(s)}${times}${l?traceLink(l)+revisit(l):""}${hasSplit?rankedLevels(l):""}${broad}${l?frequencyBox(l,visibility):""}</div>`;
  return first+(l?memberPanel(l):"")+(s?studyPanel(s):"")+(l?leadContext(l)+byPlayerPath(l):"")+evidencePanel(s,l);
}
function frequencyBox(l,visibility){
  const r=l.route,ev=l.exactEvidence;
  const pl=group=>group?group.games+" 席 · "+group.playerCount+" 人":"—";
  const row=(k,t,group)=>`<tr class="${state.stage===k?"mark":""}"><td>${button("stage",k,t,"link")}</td><td>${esc(pl(group))}</td><td>${fmt(group.repeatPlayers)}</td><td>${time(group.firstSeen,true)}</td></tr>`;
  const exact={games:l.exact.games,playerCount:l.exactPlayers,repeatPlayers:l.exactRepeatPlayers,firstSeen:l.exactFirstSeen};
  const plus=(r?.seedIds||[]).filter(id=>!l.coreIds.includes(id));
  const route=[plus.length?"加"+names(plus):"",...(r?.traits||[])].filter(Boolean).join(" · ");
  return section(outsideById.has(l.id)?"首轮高分玩家":"高分玩家复现",table(["筛选","公开战绩","复用人数","最早"],[
    row("broad",names(l.coreIds),l),r?row("route",route||names(r.seedIds),r):"",row("exact",l.level+" 级完整名单",exact)
  ])+details("采样范围",`<p>复用按本人至少两局计。最早时间限本地库。核心要求同场，打法再对齐名单和羁绊档，完整名单仅按等级与棋子核对。三行可能重叠。</p>
    ${r?"<p>打法组 · "+esc([names(r.seedIds),...r.traits].join(" · "))+"</p>":""}
    ${ev?"<p>近 72 小时宗师以上个人样本中，完整盘 "+fmt(ev.gm72Games)+" 席。对照同级高频分组前 250 条，未命中仍可能有其他人使用。</p>":""}`),visibility);
}

const memberGroups = l => ({broad:l.players,route:l.route?.players??[],exact:l.exactExamples??[]});
const memberHits = p => new Set(p?.ids||p?.matches.map(m=>m.matchId)||[]);
function repeatEvidence(entries,who){
  const rows=entries.flatMap(p=>{
    const person=peopleById.get(pid(p)),hits=memberHits(p);
    return (person?.matches||[]).filter(m=>hits.has(m[0])).map(m=>({person,m}));
  }).sort((a,b)=>Date.parse(a.m[1])-Date.parse(b.m[1]));
  if(!rows.length)return "";
  const proof=row=>link(playerGame(row.person,row.m[0]),row.person.name+" · "+time(row.m[1]));
  const own=new Set(peopleById.get(pid(who)).matches.map(m=>m[0]));
  const others=rows.filter(x=>!own.has(x.m[0]));
  const otherPeople=new Set(others.map(x=>pid(x.person))).size;
  const tableRows=tierOptions.map(([k,label])=>{
    const selected=rows.filter(x=>tierAllowed(x.m[4],k));
    const people=new Map();
    for(const row of selected)people.set(pid(row.person),(people.get(pid(row.person))||0)+1);
    const repeated=[...people.values()].filter(v=>v>=2).length;
    return `<tr><td>${label}</td><td>${people.size}</td><td>${repeated}</td><td>${selected.length}</td><td>${selected.filter(x=>x.m[2]<=4).length}</td><td>${selected.filter(x=>x.m[2]===1).length}</td></tr>`;
  });
  const text=others.length?"其余 "+otherPeople+" 人 · "+others.length+" 席，"+others.filter(x=>x.m[2]<=4).length+" 席前四":"还没有其他人独立复现";
  return details("剔除该玩家及其同桌后 · "+text,
    `<div class="between"><b>本组最早</b>${proof(rows[0])}</div>`+
    (others.length?`<div class="between"><b>其他人最早</b>${proof(others[0])}</div>`:"")+
    section("本组全部玩家",table(["当局段位","人数","复用","席数","前四","登顶"],tableRows)+note("按本人当局段位。各档包含更高段位，复用按该档至少两局计。")));
}
function memberPanel(l){
  const group=memberGroups(l),entries=group[state.stage]||[];
  const tabsBar=tabs("stage",[["broad","核心同场"],["route","同打法"],["exact","完整名单"]],state.stage);
  const member = entries.find(p=>pid(p)===state.member)||entries[0];
  state.member=member?pid(member):"";
  const person=member&&peopleById.get(pid(member));
  if(!person)return `<div class="panel">${tabsBar}${empty("这组没有可回查的玩家")}</div>`;
  const hits=memberHits(member), subset=person.matches.filter(m=>hits.has(m[0]));
  const game=subset.find(m=>m[0]===state.game)||subset.at(-1);
  const options=entries.map(p=>[pid(p),p.name+" · "+p.games+"/"+p.total]);
  const top=`<div class="titleline"><h3>高频使用者</h3>${tabsBar}</div>
    <div class="between">${select("member",options,pid(member),"选择玩家")}${button("person",pid(member),"看近 28 局","link","right")}</div>`;
  const comparison = ["broad","route","exact"].map((stage,i)=>{
    const count=group[stage].find(m=>pid(m)===pid(member))?.games??0;
    return ["核心同场","同打法","完整名单"][i]+" "+count;
  }).join(" · ");
  const summary=metrics([["本组 / 可查",subset.length+" / "+person.games],["前四",subset.filter(m=>m[2]<=4).length,"局"],
    ["登顶",subset.filter(m=>m[2]===1).length,"局"],["最早",time(subset[0]?.[1],true)]]);
  const rows=placeSeries(subset,game?.[0]);
  const proof=game?gameLine(person,game,l.rosterIds):"";
  const context=l.players.find(m=>pid(m)===pid(member))?.context;
  return `<div class="panel">${top}${note(member.region+" · "+comparison)}${summary}${rows}${proof}${repeatEvidence(entries,member)}${context?loadout(context,l):""}</div>`;
}
function loadout(c,l){
  const near=(c.near?.matches||[]).map(m=>`<div class="game">${place(m.placement)}${m.level} 级 · 少 ${esc(m.missing)}${link(m.url,time(m.at)+" 战绩")}</div>`).join("");
  const high=(c.highCost||[]).slice(0,5).map(u=>u.name+" "+u.games+" 局").join("、");
  const levels=Object.entries(c.levels||{}).filter(([,v])=>v.games).map(([k,v])=>(k==="under9"?"9 级以下":k+" 级")+" "+v.games+" 局");
  const rows=(c.gear||[]).map(u=>`<tr><td>${esc(u.name)}</td><td>${u.games}</td><td>${esc(u.items.map(i=>i.name+" "+i.games).join(" · "))}</td></tr>`);
  return details(names(l.coreIds)+" 同场时的配装与补位",`<p>${esc(levels.join(" · "))}</p>${note(high)}
    ${rows.length?table(["持有者","带两件以上","常见装备 · 出现局数"],rows,"loadout"):""}
    ${near?"<h4>少一张核心的相近棋盘</h4>"+near+note("另列相近战绩，不计入同打法。"):""}`);
}
function statRow(label,stat,mark=false) {
  if(!stat)return "";
  const n=stat.games,has=n>=100&&Number.isFinite(stat.mean);
  return `<tr class="${mark?"mark":""}"><td>${esc(label)}</td><td>${link(stat.url,fmt(n))}</td>${has?
    `<td><b>${mean(stat.mean)}</b></td><td>${pct(stat.top4)}</td><td>${pct(stat.win)}</td>`:
    `<td colspan="3" class="muted">${n?"仅计数":"未命中"}</td>`}</tr>`;
}
const statTable=(rows,cls="")=>table(["条件","席数","均名","前四","登顶"],rows,cls);
function difLabel(row){
  if(!Number.isFinite(row?.delta)||!row.variant||!row.original||Math.min(row.variant.games,row.original.games)<100)return "仅计数";
  return row.delta===0?"持平":(row.delta>0?"前移 ":"后移 ")+mean(Math.abs(row.delta));
}
function compareRow(name,row){
  const unit=s=>s?link(s.url,s.games>=100&&s.mean!=null?mean(s.mean)+" · "+fmt(s.games):fmt(s.games)+" 席"):"—";
  const sameSide=row.interval&&(row.interval[0]>0||row.interval[1]<0);
  return `<tr><td>${esc(name)}</td><td>${unit(row.original)}</td><td>${unit(row.variant)}</td><td class="${sameSide?(row.delta>0?"good-text":"bad-text"):""}">${difLabel(row)}</td></tr>`;
}
function studyPanel(s){
  const t=s.tiers.find(x=>x.key===state.pool)||s.tiers[0];
  if(!t)return "";
  const cap=`<div class="titleline"><h3>分段复核</h3>${tabs("pool",s.tiers.map(x=>[x.key,x.label]),t.key)}</div>`;
  const replace=s.original?.length>0;
  const intro=note(["MetaTFT 段位池",data.patch+" 版本内 · 近 "+data.days+" 天",time(t.variant?.asOf||s.batchAt||data.studyAt),"低于 100 席仅计数"].join(" · "));
  const main=statTable([statRow(names(s.coreIds)+" 同场",t.core),statRow(t.system?.label||"原体系",t.system),
    statRow(s.level+" 级原盘",t.original),statRow(s.level+" 级样板",t.variant,true)]);
  const breadth=t.coreBreakdown||[];
  const flex=t.comparisons||[];
  const tierTable=table(["段位池","原盘均名 · 席","样板均名 · 席","变动"],s.tiers.map(g=>compareRow(g.label,g)));
  const compTable=table(["条件","原盘均名 · 席","样板均名 · 席","变动"],flex.map(c=>compareRow(c.label,c)));
  const method=details("筛选与误差",`<ul class="tale">${[...s.risks,...new Set(flex.map(c=>c.note))].map(text=>`<li>${esc(text)}</li>`).join("")}</ul>
    ${t.interval?note("同级均名差的近似 95% 区间 "+t.interval.map(mean).join(" 至 ")+"。未按玩家聚类，不解释为换人收益。"):""}`);
  return `<div class="panel">${cap}${intro}${main}
    ${breadth.length?section("放宽补位后",statTable(breadth.map(b=>statRow(b.label,b)))):""}
    ${replace?section("同级换人",tierTable+note("席数可点开查筛选。各段位池逐级包含，不能相加。")):""}
    ${flex.length?section("换个条件还能保持吗",compTable):""}${method}</div>`;
}

function leadContext(l){
  const ev=l.exactEvidence;
  if(!ev)return "";
  const traits=ev.emblems.slice(0,5).map(e=>e.name+" "+e.games+"/"+l.exact.games);
  const mark=ev.emblems.find(e=>e.games===l.exact.games);
  const bonus=l.rosterIds.includes("smeech")?"样板有史密奇，结算纹章无法反推开局条件。":mark?"每盘都出现"+mark.name+"，需要另查无转组。":"";
  return `<div class="panel"><div class="titleline"><h3>完整盘的装备</h3>${badge("无纹章 "+ev.plainGames+" / "+l.exact.games)}</div>
    <div class="row">${ev.gear.slice(0,5).map(u=>`<span class="hero">${avatar(u.id,32)}${esc(u.name)} <b>${u.games}</b></span>`).join("")}</div>
    ${note("弈子至少带两件的局数。"+traits.join(" · "))}${bonus?`<p class="intro">${esc(bonus)}</p>`:""}</div>`;
}
function sampleItems(m){
  const detail=`<div class="lineup">${m.units.map(u=>`<span class="unit">${avatar(u.id,42)}<small>${esc(shortName(u.id))} ${esc(u.stars)}★</small></span>`).join("")}</div>
      ${m.units.filter(u=>u.items.length).map(u=>`<p class="small"><b>${esc(u.name||nameOf(u.id))}</b>　${esc(u.items.join(" · "))}</p>`).join("")}
      ${m.rawUrl?link(m.rawUrl,"对局原始记录"):""}`;
  return details("星级与装备",detail);
}
function evidencePanel(s,l){
  const samples=s?.examples||[];
  const exceptions=s?.traitExceptions||[];
  const games=samples.map(m=>{
    const title=`<div class="game">${place(m.placement)}<b>${esc(m.name)}</b>${badge((classes[m.rank]||m.rank)+" · "+m.region)} <time>${time(m.at)}</time>${link(m.url,"MetaTFT 战绩")}</div>`;
    return title+sampleItems(m);
  }).join("");
  const flags=exceptions.map(e=>`<div class="game">${place(e.placement)}${esc(e.trait+" "+e.players+" · "+e.tier)} ${link(e.url,e.matchId)}</div>`).join("");
  if(!games&&!flags)return "";
  return `<div class="panel"><div class="titleline"><h3>样板实战</h3>${link(s.source,"MetaTFT 查询")}</div>${games}
    ${flags?section("待核对的羁绊档位",flags):""}</div>`;
}

function storyHeadline(t) {
  const {lead:l,study:s}=t;
  const proof=l?.exactExamples?.[0];
  const e=s?.examples?.[0];
  const chosen=s?.tiers.find(r=>r.key===state.pool);
  const p=l?.players[0];
  let title="";
  if(t.kind==="new"&&p?.games>=7){
    const f=memberGroups(l);
    const byPlayer=key=>f[key].find(x=>pid(x)===pid(p))?.games||0;
    title=p.name+" 近 "+p.total+" 局，"+p.games+" 局核心同场，"+byPlayer("route")+" 局同打法，"+byPlayer("exact")+" 局完整盘。";
  } else if(t.verdict==="有转复核") {
    const compare=s.tiers[0].comparisons.find(x=>x.key.startsWith("has")&&x.delta>0);
    const same=chosen?.comparisons.find(x=>x.key===compare?.key);
    title=same?chosen.label+" · 同"+same.label+" · "+(same.delta==null?
      "原盘 "+fmt(same.original.games)+" 席 / 换人 "+fmt(same.variant.games)+" 席":
      "均名 "+mean(same.original.mean)+" → "+mean(same.variant.mean)):"仅看有转分支";
  } else if(t.verdict==="核对羁绊") {
    title="先查筛选。已发现 "+s.traitExceptions.length+" 局达到羁绊人数却未命中。";
  } else if(chosen?.original&&chosen.variant) {
    const enough=Number.isFinite(chosen.original.mean)&&Number.isFinite(chosen.variant.mean);
    const summary=enough?"均名 "+mean(chosen.original.mean)+" → "+mean(chosen.variant.mean):
      "原盘 "+fmt(chosen.original.games)+" 席 · 换人 "+fmt(chosen.variant.games)+" 席";
    title=chosen.label+" · "+s.level+" 级"+summary;
  } else if(proof){
    title=proof.name+" 的 "+proof.total+" 局中有 "+proof.games+" 局打出这张完整盘。";
  } else title=t.verdict;
  const source=proof?link(playerGame(proof,proof.firstMatchId),"完整盘战绩"):e?link(e.url,"完整盘战绩"):"";
  const extra=l?.mentioned?.length?note("原攻略已提到"+l.mentioned.join("、")+"，补盘前核对正文。"):"";
  return `<div class="keyline"><div class="between"><b>${esc(title)}</b>${source}</div>${extra}</div>`;
}
