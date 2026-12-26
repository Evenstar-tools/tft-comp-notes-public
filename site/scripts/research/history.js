const guidesById = new Map(archive.review.map(g=>[g.sectionId,g]));
const movementOf = g=>archive.movements.filter(x=>x.sectionId===g.sectionId);
const tagDirection = dir=>dir==="nerf"?"削弱":dir==="buff"?"加强":"观察";
const changeLabel = (x,base)=>Number.isFinite(x)&&Number.isFinite(base)?(x>base?"+":"")+mean(x-base):"—";
const stepTone = delta=>delta<-.05?"good-text":delta>.05?"bad-text":"";
function historyPage(){
  const type=state.historyType;
  const cap=heading("版本与回测",archive.reference||data.patch,tabs("historyType",[["patch","补丁影响"],["backtest","推荐回测"]],type));
  return cap+(type==="patch"?patchPage():testPage());
}
function patchPage(){
  const candidates=[...archive.movements].sort((m,n)=>Number(!!n.expected)-Number(!!m.expected)||
    Math.abs(n.before.mean-n.latest.mean)-Math.abs(m.before.mean-m.latest.mean));
  const list=candidates.filter(m=>match(m.name+m.subjects.join(""))&&
    (state.impact==="direct"?m.expected:state.impact==="indirect"?!m.expected&&m.subjects.length:true));
  const focus=list.find(m=>m.clusterId===state.move)||list[0];
  if(focus)state.move=focus.clusterId;
  const tabsBar=tabs("impact",[["all","全部"],["direct","有预期"],["indirect","同盘波及"]],state.impact||"all","tabs");
  const choices=list.map(m=>{
    const shift=m.latest.mean-m.before.mean;
    return pick("move",m.clusterId,m.name,(m.expected?badge(tagDirection(m.expected),"warn"):"")+mean(m.before.mean)+" → "+mean(m.latest.mean)+" "+toneLabel(changeLabel(m.latest.mean,m.before.mean),stepTone(shift)),faces(m.carryIds||[]),focus===m);
  }).join("");
  return split(search("阵容或补丁棋子")+tabsBar,choices,(focus?movementPanel(focus):empty("未找到可比序列"))+forecastList());
}
function movementPanel(m){
  const dataPoints=[["改动前",m.before],["首日",m.first],["第三天",m.third],["最近",m.latest]].filter(([,p])=>p);
  const rows=dataPoints.map(([label,s])=>`<tr><td>${label} · ${time(s.at,true)}</td><td><b>${mean(s.mean)}</b></td><td>${pct(s.topFourRate)}</td><td>${pct(s.winRate)}</td><td>${fmt(s.games)}</td></tr>`);
  const last=m.latest,prior=m.before;
  const summary=metrics([["均名变动",changeLabel(last.mean,prior.mean)],["前四变动",changeLabel(last.topFourRate*100,prior.topFourRate*100),"百分点"],
    ["登顶变动",changeLabel(last.winRate*100,prior.winRate*100),"百分点"]]);
  const head=`<div class="titleline"><div class="hero"><h2>${esc(m.name)}</h2>${m.expected?badge(m.outcome,m.outcome==="方向一致"?"good":"warn"):""}${m.trendOnly?badge("仅趋势"):""}</div>${link(m.url,"攻略")}</div>`;
  const noteText=m.note||(m.subjects.length?"同盘涉及"+m.subjects.join("、")+"，未登记方向。":"只比较实际走势。");
  return `<div class="panel">${head}<p class="intro">${esc(noteText)}</p>${summary}
    ${section("钻石以上 · 单日",table(["时点","均名","前四","登顶","席数"],rows),link(archive.source,"Riot 原文"))}
    ${note("同分组、同段位池。改动前与最近一期均名相差不足 0.05 记为变化小。")}</div>`;
}
function forecastList(){
  const rows=archive.impacts.map(i=>{
    const g=guidesById.get(i.sectionId);
    const m=archive.movements.find(m=>m.sectionId===i.sectionId&&(!i.teamId||m.teamId===i.teamId));
    return `<li><div class="between"><b>${esc(g?.title||"未对上原攻略")} · ${tagDirection(i.direction)}</b>
     ${m?button("readMove",m.clusterId,i.outcome,"link","right"):badge(i.outcome)}</div><p>${esc(i.note)}</p></li>`;
  });
  return `<div class="panel"><div class="titleline"><h3>版本解读逐条复查</h3>${link("https://tftnotes.com/updates?rum_ignore=1","更新页")}</div>
    ${rows.length?`<ul class="tale">${rows.join("")}</ul>`:empty("当前版本没有登记方向")}</div>`;
}
function testPage(){
  const runs=archive.backtest.archive;
  if(!runs.length)return empty(archive.backtest.issues.join(" · ")||"当前版本没有可比的历史推荐");
  const run=runs[state.snapshot]||runs[0];
  const fresh=runs.flatMap(q=>q.scored.filter(r=>!r.repeated));
  const v=state.horizon;
  const filters=select("snapshot",runs.map((x,i)=>[i,time(x.at)+" 快照"]),state.snapshot,"推荐文件时间");
  const heads=tabs("horizon",[["d1","24 小时后"],["d3","72 小时后"]],v);
  const scored=run.scored.filter(r=>r[v]);
  const hit=line=>line.filter(r=>r[v]?.mean<=4.5).length;
  const count=k=>{const list=scored.filter(r=>r.status===k);return list.length?hit(list)+" / "+list.length:"—"};
  const stats=metrics([["推荐达标",count("recommended")],["条件阵容达标",count("conditional")],["有结果",scored.length+" / "+run.total],["未计分",run.total-scored.length]]);
  const rows=[...scored].sort((a,b)=>a[v].mean-b[v].mean).map(r=>{
    const entry=guidesById.get(r.sectionId);
    return `<tr><td>${link(entry?.url,r.title)} ${r.repeated?badge("复测"):""}</td>
      <td>${r.status==="recommended"?"推荐":"有条件"}</td><td class="${r[v].mean<=4.5?"good-text":"bad-text"}"><b>${mean(r[v].mean)}</b></td>
      <td>${pct(r[v].topFourRate)}</td><td>${fmt(r[v].games)}</td></tr>`;
  });
  const limits=[...run.exclusions,...run.scored.filter(r=>!r[v]).map(r=>({...r,reason:"本窗口无数据"}))];
  const misses=limits.map(x=>{
    const g=guidesById.get(x.sectionId);
    const team=g?.boards.find(t=>t.id===x.teamId);
    return `<tr><td>${esc(g?.title||"原阵容已移出")}${team?note(team.name):""}</td><td>${esc(x.reason)}</td></tr>`;
  });
  const desc=note("取推荐文件提交后达到所选时长的第一份完整单日记录，均名 ≤ 4.50 算达标。以仓库历史为准。");
  const errors=archive.backtest.issues.join(" · ");
  return `<div class="audit"><div class="panel"><div class="titleline">${filters}${heads}</div>${stats}${desc}
    ${section("结算至 "+time(scored[0]?.[v]?.at),rows.length?table(["阵容","当时","均名","前四","席数"],rows):empty("这个窗口没有完整样本"))}</div>
    <div class="stack"><div class="panel"><h3>去重后</h3>${metrics([["历史快照",runs.length,"份"],["可核决策",fresh.length,"条"],["首次达标",hit(fresh)+" / "+fresh.filter(x=>x[v]).length]])}
      ${note("同次评审、同棋盘、同推荐状态和分组只计第一次。复测与两个时间点不累计。")}
      ${errors?note(errors):""}</div>
    <div class="panel"><h3>没算进来的 ${limits.length} 条</h3>${table(["阵容","原因"],misses)}</div></div></div>`;
}

const issueOrder=["分组","研究","波动","换盘","补丁"];
const guidance={"研究":"核对原盘、换卡条件和反例后再决定是否补一个变阵。","分组":"分组与打法未对齐，暂停引用该组均名。","波动":"检查进场与止损建议，单凭名次下降保留当前棋盘。","换盘":"同人口、同装备条件再比一次，保留原盘。","补丁":"核对改动是否影响关键棋子的启动、承伤或开阵条件。"};
const priority = entry=>Math.min(99,...entry.issues.map(i=>issueOrder.indexOf(i.type)));
function reviewPage(){
  const queue=[...archive.review].sort((a,b)=>priority(a)-priority(b));
  const chosen=queue.filter(g=>(!state.reviewType||(state.reviewType==="unseen"?!g.issues.length:g.issues.some(i=>i.type===state.reviewType)))&&
    match(g.title+" "+g.boards.map(b=>b.name+names(b.units)).join(" ")));
  const active=chosen.find(g=>g.sectionId===state.review)||chosen[0];
  state.review=active?.sectionId||"";
  const list=chosen.map(g=>pick("review",g.sectionId,g.title,
    (g.issues.length?badge(issueOrder[priority(g)]||g.issues[0].type,"warn"):"")+g.boards.length+" 盘 · "+g.native+" 组",
    faces(g.boards[0]?.carries||[]),g===active)).join("");
  const tools=search("攻略、阶段或棋子")+`<div class="row inputs">${select("reviewType",[["","全部攻略"],...issueOrder.map(t=>[t,t+" "+queue.filter(g=>g.issues.some(i=>i.type===t)).length]),["unseen","未触发"]],state.reviewType,"复查类型")}</div>`;
  return heading("攻略复查",queue.length+" 篇 · "+queue.reduce((n,g)=>n+g.boards.length,0)+" 盘 · "+queue.filter(g=>g.issues.length).length+" 篇待看",button("reviewScope","","怎么判定"))+
    split(tools,list,active?reviewPanel(active):empty("无匹配攻略"));
}
function reviewPanel(g){
  const changed=g.issues.map(i=>{
    const t=topics.find(x=>x.study?.id===i.study);
    const target=i.url?link(i.url,"候选盘"):t&&i.study?button("openTopic",t.id,"查看复核","link","right"):"";
    return `<li><div class="between">${badge(i.type,i.type==="分组"?"warn":"blue")}${target}</div><p>${esc(i.text)}</p>
      ${note(guidance[i.type]||"")}</li>`;
  });
  const body=changed.length?`<ul class="tale">${changed.join("")}</ul>`:note("这批没有触发复查。有些棋盘没有独立战绩分组。");
  const refs=movementOf(g).map(m=>button("readMove",m.clusterId,m.name+"　"+mean(m.before.mean)+" → "+mean(m.latest.mean),"","right")).join("");
  const boards=g.boards.map(b=>`<div class="section"><div class="titleline"><h3>${esc(b.name)}</h3><div class="actions">${b.url?link(b.url,"看原盘"):""}${b.aligned?editLink(b.units,g.title+" · "+b.name):badge("未核对","warn")}</div></div>${lineup(b.units)}</div>`);
  const draft=button("draft","guide."+g.sectionId,"记下处理","primary","edit");
  return `<div class="panel"><div class="titleline"><h2>${esc(g.title)}</h2><div class="actions">${link(g.url,"查看公开攻略")}${draft}</div></div>
   ${body}${refs?section("补丁前后",`<div class="actions">${refs}</div>`):""}${boards}</div>`;
}
