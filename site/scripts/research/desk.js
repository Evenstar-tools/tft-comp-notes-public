const localKey="tft-insights-"+data.edition+"-"+data.build;
const decisions=Object.create(null);
const stages=["继续观察","试写新阵","补充变阵","修正口径","搁置"];
function unpack(value){
  const list=JSON.parse(value);
  if(!Array.isArray(list)||list.length>1000||list.some(x=>!x||!stages.includes(x.status)||
    ["id","title","text","internal","proof","saved"].some(k=>typeof x[k]!=="string"||x[k].length>40000)))throw Error("草稿格式不符");
  return list;
}
try{for(const note of unpack(readStore(localKey,"[]")))decisions[note.id]=note}catch{notify("未能读取旧草稿，请导入备份")}
const proposals=new Map((data.suggestions||[])
  .filter(d=>topicById.has(d.id)||(d.id.startsWith("guide.")&&guidesById.has(d.id.slice(6))))
  .map(d=>[d.id,d]));
const pendingNotes=()=>[...proposals.values()].filter(d=>!decisions[d.id]);
let draftId="", savedHere=true, modified=false;
function showSheet(title,content,{fromList=false}={}){
  const back=fromList?`<button class="icon" aria-label="返回稿件" data-action="backNotes">${icon("back")}</button>`:"";
  dialog.innerHTML=`<div class="stack"><div class="titleline"><h2 id="dialogTitle">${back}${esc(title)}</h2><button class="icon" aria-label="关闭" data-action="close">${icon("close")}</button></div>${content}</div>`;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
}
function download(filename,body,type){
  const a=document.createElement("a"),url=URL.createObjectURL(new Blob([body],{type}));
  a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
async function copyText(text,ok="已复制"){
  try{await navigator.clipboard.writeText(text);notify(ok)}
  catch{
    const field=document.createElement("textarea");
    field.value=text;
    (dialog.open?dialog:document.body).append(field);field.select();
    let copied=false;
    try{copied=document.execCommand("copy")}catch{}
    field.remove();
    if(copied)notify(ok);
    else if(!dialog.open)showSheet("复制内容",`<textarea rows="6" readonly>${esc(text)}</textarea>`);
    else notify("浏览器未授予复制权限，请选中文案复制");
  }
}
function proofText(t) {
  const {lead,study,r}=t,lines=[data.patch+" · 首轮 "+time(data.asOf)+" 北京时间",r.level+" 级样板　"+names(r.rosterIds)];
  if(r.out?.length)lines.push("下"+r.out.join("、")+"，上"+r.into.join("、"));
  if(r.naturalChanges)lines.push("天然羁绊 · "+r.naturalChanges);
  if(r.guideUrl)lines.push("原攻略 "+r.guide+" "+safeUrl(r.guideUrl).replaceAll("&amp;","&"));
  if(lead){
    lines.push("高分库内最早 "+time(lead.firstSeen)+"，完整盘最早 "+time(lead.exactFirstSeen)+"，首轮发现 "+time(lead.firstDetected));
    lines.push(names(lead.coreIds)+" 同场 "+lead.games+" 席，完整盘 "+lead.exact.games+" 席、"+lead.exactPlayers+" 人。");
    const follow=followById.get(lead.id);
    if(follow?.evidence.length){
      lines.push("复查至 "+time(data.follow.asOf)+" · "+followLabel(follow)+"（可重叠）");
      for(const e of follow.evidence.slice(0,8))lines.push(e.name+" 第"+e.place+"名 "+e.url);
    }
    lines.push(...traceProof(lead.id));
    const p=lead.exactExamples?.[0];
    if(p)lines.push(p.name+" "+p.games+"/"+p.total+" 局完整盘　"+playerGame(p,p.firstMatchId));
  }
  if(study){
    lines.push("专项查数 "+time(study.batchAt||data.studyAt));
    if(!lead && study.firstDetected)lines.push("入选 "+time(study.firstDetected)+"，最早战绩 "+time(study.firstSeen));
    const stat=x=>x?fmt(x.games)+" 席"+(x.games>=100&&x.mean!=null?" · 均名 "+mean(x.mean):""):"—";
    for(const s of study.tiers)lines.push(s.label+"　"+(s.original?"原盘 "+stat(s.original)+" / ":"")+"样板 "+stat(s.variant));
    lines.push(...study.examples.map(m=>m.name+" 第 "+m.placement+" 名 "+m.url));
    for(const item of study.tiers[0].comparisons.filter(c=>["slot1","slot2"].includes(c.key))){
      lines.push("钻石以上 · "+item.label+"　原盘 "+stat(item.original)+" / 样板 "+stat(item.variant),
        item.original.url,item.variant.url);
    }
    if(study.source)lines.push("查数 "+study.source);
  }
  return lines.join("\n");
}
function draftDefault(id){
  if(decisions[id])return decisions[id];
  if(proposals.has(id))return proposals.get(id);
  const t=topicById.get(id);
  if(t){
    const {r,study,lead}=t;
    const conditional=study?.tiers[0].comparisons.find(c=>c.key.startsWith("has")&&c.variant.games>=100&&c.variant.games>=study.tiers[0].variant.games*.9);
    const prefix=conditional&&!r.rosterIds.includes("smeech")?conditional.label+"时，":"";
    const stats=study?.tiers[0]?.comparisons||[];
    const threes=stats.find(x=>x.key==="stars-3"),low=stats.find(x=>x.key==="stars-0-2");
    const chasing=low?.variant?.games<100&&threes?.delta>0;
    const prior=guidesById.get(r.sectionId)?.boards.filter(b=>b.aligned&&!b.stage&&slots(b.units)===r.level-1&&b.units.every(i=>r.originalIds?.includes(i)));
    const extra=prior?.length===1?r.originalIds.filter(i=>!prior[0].units.includes(i)&&r.rosterIds.includes(i)):[];
    const play=chasing?"追出三张三星后，":prefix;
    const setup=extra.length===1?r.level+"级补"+nameOf(extra[0])+"，":r.level+"级";
    const swap=r.out?.length&&["有转复核","值得复核"].includes(study?.verdict)?
      play+setup+"用"+r.into.join("、")+"换下"+r.out.join("、")+"。"+
      (prefix?"没转就留"+r.out.join("、")+"。":"")+
      (study.holdForTwo?"已有两星"+r.out[0]+"时，等"+r.into[0]+"两星再换。":""):"";
    const intent=["有转复核","值得复核"].includes(study?.verdict)?"补充变阵":study?.verdict==="核对羁绊"?"修正口径":"继续观察";
    const loadout=lead?.exactEvidence?.gear?.slice(0,2).filter(u=>u.games===lead.exact.games).map(u=>u.name);
    const hint=loadout?.length?"样板中常带装备的棋子有"+loadout.join("、")+"。":"";
    const observation=playerSplit(lead)?rankedIntro(lead):(study?.note||r.change||"");
    return {id,title:t.title,status:intent,text:swap,internal:observation+hint,proof:proofText(t)};
  }
  const g=guidesById.get(id.slice(6));
  if(!g)return null;
  return {id,title:g.title,status:"继续观察",text:"",internal:g.issues.map(i=>i.text).join("\n"),proof:g.url};
}
function destination(id,status){
  const t=topicById.get(id);
  const g=guidesById.get(id.slice(6)),r=t?.r;
  if(status==="搁置")return "保留在本机记录，暂不写入攻略。";
  if(status==="继续观察")return "留在选题里，等其他玩家复现。";
  if(status==="修正口径")return (r?.guide||g?.title||"候选阵容")+" · 复查统计筛选，公开棋盘保留。";
  if(status==="试写新阵")return "全部攻略 · 独立新阵，补齐启动条件、过渡和止损。";
  return [r?.guide||g?.title,r?.board,r?.level?r.level+"级同级换卡":"补充变阵"].filter(Boolean).join(" · ");
}
// Keep full URLs in exported notes. In the sheet, make the score or match the link.
function draftEvidence(value){
  const rows=value.split(/\r?\n/),out=[];
  for(let i=0;i<rows.length;i++){
    const text=rows[i],pair=/^(.*)　(原盘 .*) \/ (样板 .*)$/.exec(text);
    if(pair){
      const linked=safeUrl(rows[i+1])&&safeUrl(rows[i+2]);
      const scores=pair.slice(2).map((s,j)=>linked?link(rows[i+j+1],s):"<span>"+esc(s)+"</span>");
      out.push(`<span class="versus${pair[1].length>5?" long":""}"><b>${esc(pair[1])}</b>${scores.join("")}</span>`);
      if(linked)i+=2;
      continue;
    }
    const start=text.lastIndexOf("https://"),url=text.slice(start).trim();
    if(start<0||/\s/.test(url)||!safeUrl(url)){out.push(esc(text));continue}
    const title=text.slice(0,start).trimEnd();
    out.push(link(url,title==="查数"?"查看 MetaTFT 样本":title||new URL(url).hostname));
  }
  return out.map(row=>"<span>"+row+"</span>").join("");
}
function draft(id,fromList=false) {
  const entry=draftDefault(id);
  if(!entry)return;
  draftId=id;modified=false;
  const source=topicById.get(id)?.r.guideUrl||guidesById.get(id.slice(6))?.url;
  const pending=proposals.has(id)&&!decisions[id];
  showSheet(pending?"建议稿 · "+time(entry.saved):"编辑草稿",`<label>题目<input id="dTitle" maxlength="90" value="${esc(entry.title)}"></label>
    <label>下一步${select("dStatus",stages.map(k=>[k,k]),entry.status,"下一步")}</label>
    <div class="between"><span id="destination" class="note">${esc(destination(id,entry.status))}</span>${source?link(source,"原攻略"):""}</div>
    <label>给玩家看的攻略<textarea id="dPublic" rows="4" maxlength="3000" placeholder="适合什么来牌，几级换谁，缺条件怎么退">${esc(entry.text)}</textarea></label>
    <label>站主备注<textarea id="dNotes" rows="3" maxlength="4000">${esc(entry.internal)}</textarea></label>
    ${details("战绩与数据来源",`<p class="proof">${draftEvidence(entry.proof)}</p>`)}
    <div class="between draft-tools">${button("copyText","","复制攻略","","copy")}<div class="actions">${button("exportOne","","导出稿件","","download")}${button("saveDraft","","存草稿","primary","save")}</div></div>`,{fromList});
}
function edited(){
  return {...draftDefault(draftId),title:$("#dTitle").value.trim()||"未命名",status:$('[data-field="dStatus"]').value,
    text:$("#dPublic").value.trim(),internal:$("#dNotes").value.trim(),saved:new Date().toISOString()};
}
function persist(){
  savedHere=writeStore(localKey,JSON.stringify(Object.values(decisions)));
  if(!savedHere)notify("浏览器限制本地存储，请导出备份");
}
function notebook(){
  const entries=Object.values(decisions).sort((a,b)=>b.saved.localeCompare(a.saved));
  const pending=pendingNotes(),order=new Map();
  const section=n=>topicById.get(n.id)?.r.sectionId||n.id;
  for(const n of pending)if(!order.has(section(n)))order.set(section(n),order.size);
  pending.sort((a,b)=>Number(!!b.text)-Number(!!a.text)||order.get(section(a))-order.get(section(b)));
  const list=(items,action)=>items.map(d=>`<div class="note-row">
    ${badge(d.status,d.status==="补充变阵"?"good":d.status==="修正口径"?"warn":"")}
    <div><b>${esc(d.title)}</b>${decisions[d.id]?note(time(d.saved)):""}</div>
    <div class="actions">${topicById.has(d.id)?button("openTopic",d.id,"查数","link"):""}${button("draft",d.id,action,"",decisions[d.id]?"edit":"right")}</div></div>`).join("");
  const saved=entries.length?list(entries,"编辑"):pending.length?"":empty("还没有保存草稿");
  showSheet(pending.length?"建议稿 · "+pending.length:"本机草稿",`${list(pending,"查看")}
    ${pending.length&&entries.length?"<h3>本机草稿 · "+entries.length+"</h3>":""}${saved}<div class="between">
    <label class="btn">导入备份<input type="file" id="backup" class="sr-only" accept="application/json,.json"></label>
    ${entries.length?button("exportAll","","导出备份","","download"):""}</div>${savedHere?"":note("关闭本页前请导出备份。")}`);
}

function theme(mode) {
  document.documentElement.dataset.theme=mode;
  $("#theme").innerHTML=icon(mode==="dark"?"sun":"moon",18);
}
function updateView(go=false,fold,focusAttr) {
  const small=matchMedia("(max-width:835px)").matches;
  const oldScroll=$(".choices")?.scrollTop||0;
  const y=window.scrollY;
  if(fold!=null)root.toggleAttribute("data-fold",fold);
  $("#nav").innerHTML=Object.entries(nav).map(([k,label])=>`<a href="#${k}" aria-label="${label}" ${state.tab===k?'aria-current="page"':""}><span>${label}</span><b>${({today:"选题",people:"玩家",rounds:"交手",env:"同桌",history:"回测",review:"复查"})[k]}</b></a>`).join("");
  const count=Object.keys(decisions).length,pending=pendingNotes().length;
  $("#notebook").textContent=pending?"稿件 "+(count+pending):"草稿"+(count?" "+count:"");
  const views={today:storyPage,people:peoplePage,rounds:roundsPage,env:envPage,history:historyPage,review:reviewPage};
  root.innerHTML=views[state.tab]();
  if($(".choices")){
    $(".choices").scrollTop=oldScroll;
    const target=$('.choices [aria-pressed="true"]');
    if(target){
      const list=$(".choices"),dy=target.getBoundingClientRect().top-list.getBoundingClientRect().top;
      if(dy<0||dy+target.offsetHeight>list.clientHeight)list.scrollTop+=dy-10;
    }
  }
  const target=focusAttr&&root.querySelector(focusAttr);
  if(target)target.focus({preventScroll:true});
  if(go) {
    const active=$("#nav [aria-current]");
    if(active)$("#nav").scrollLeft=active.offsetLeft-$("#nav").offsetLeft-20;
    if(small&&root.hasAttribute("data-fold"))root.scrollIntoView({block:"start"});
    else if(window.scrollY>root.offsetTop)root.scrollIntoView({block:"start"});
    else window.scrollTo(0,0);
  } else window.scrollTo(0,y);
}
function canClose(){
  return !modified||window.confirm("放弃这次修改吗？");
}
dialog.addEventListener("input",()=>{if($("#dPublic"))modified=true});
dialog.addEventListener("cancel",e=>{if(!canClose())e.preventDefault()});
dialog.addEventListener("close",()=>{modified=false});
window.addEventListener("beforeunload",e=>{if(modified||!savedHere){e.preventDefault();e.returnValue=true}});
function goTab(key,fold=false,game=""){
  if(dialog.open&&!canClose())return;
  if(dialog.open)dialog.close();
  state.tab=Object.hasOwn(nav,key)?key:"today";
  state.filter="";state.game=game;
  const route=state.tab+(state.tab==="today"&&fold&&state.topic?"/"+encodeURIComponent(state.topic):"");
  if(location.hash.slice(1)!==route)history.pushState(null,"","#"+route);
  updateView(true,fold);
}
const switchTopic=(t,who="",pool="diamond")=>{
  if(!t)return;
  const back=who&&state.pin?.player===who&&state.pin.source===t.id&&state.pin.id===state.route;
  state.topic=t.id;state.stage=back?state.pin.stage:"broad";state.kind=t.kind==="known"?"known":"all";state.member=who;state.pool=pool;
  goTab("today",true,back?state.game:"");
};
function openLocation(){
  const [page,id,sub]=location.hash.slice(1).split("/");
  if(page==="main"&&root.children.length)return;
  if(dialog.open){
    if(!canClose())return;
    dialog.close();
  }
  state.filter="";state.game="";state.tab=Object.hasOwn(nav,page)?page:"today";
  const topic=state.tab==="today"&&id&&(topics.find(t=>encodeURIComponent(t.id)===id)
    ||topics.find(t=>t.lead&&encodeURIComponent(t.lead.id)===id));
  if(topic){
    state.kind=topic.kind==="known"?"known":"all";
    state.topic=topic.id;state.stage="broad";state.member="";state.pool="diamond";
  }
  updateView(true,!!topic);
  if(page==="drafts"){
    history.replaceState(null,"","#today");
    notebook();
  }else if(sub==="trace"&&topic?.lead)showTrace(topic.lead.id);
}
window.addEventListener("hashchange",openLocation);
document.addEventListener("click",event=>{
  const el=event.target.closest("[data-action]");
  if(!el)return;
  const {action:key,value:v}=el.dataset;
  let go=false,fold;
  switch(key){
    case "tab":return goTab(v);
    case "close":if(canClose())dialog.close();return;
    case "theme":{
      const mode=document.documentElement.dataset.theme==="dark"?"light":"dark";theme(mode);writeStore("tft-report-theme",mode);return;
    }
    case "trace":return showTrace(v);
    case "trace-tier":traceState.tier=v;traceState.group="";return renderTrace();
    case "trace-group":
      traceState.group=v;renderTrace();
      [...dialog.querySelectorAll("[data-action=trace-group]")].find(b=>b.dataset.value===v)?.focus({preventScroll:true});
      return;
    case "revisit":return showSheet("发现后复查",followSheet());
    case "selectLead":return switchTopic(topicById.get(v));
    case "swapTopic":return switchTopic(topicById.get(v),"",state.pool);
    case "draft":return draft(v,!!el.closest(".note-row"));
    case "backNotes":
      if(canClose()){modified=false;notebook()}
      return;
    case "queue":return queueBoard(v.split(","));
    case "exportQuery":return exportQuery();
    case "notebook":return notebook();
    case "early":return showSheet("哪些战绩早于收录",earliest());
    case "scope":return showSheet("公开高分样本",scopeText());
    case "roundScope":return showSheet("如何判断成型接近",`<p>双方公开回合页互列对手、胜负相符且排除镜像。要求同等级、三星以上数量相同，装备数相差至多两件，棋子折价较低方达到另一方的 80%。</p><p>棋子按费用和星级折算，未加入强化、备战席和属性变化。单视角只记录这一波的实际结果。</p>`);
    case "reviewScope":return showSheet("何时需要翻攻略",`<ul class="tale">
       <li><b>分组不符</b><p>榜单分组与攻略核心冲突，先复查统计条件。</p></li>
       <li><b>连续下滑</b><p>同分组连续两个完整单日，均名比基准日差至少 0.15 且前四下降至少 3 个百分点。三期各满 500 席，复查开局条件。</p></li>
       <li><b>换人或补丁</b><p>同门出现候选、补丁明确影响关键棋子或有专项反例，核实后再决定是否补盘。</p></li></ul>${note("不会改动公开棋盘、推荐或攻略。")}`);
    case "saveDraft":{
      const entry=edited();decisions[entry.id]=entry;modified=false;dialog.close();persist();updateView();
      if(savedHere)notify("已保存到本机草稿");return;
    }
    case "copyBoard":return copyText(topicById.get(v).r.roster.join(" "),"已复制棋子名单");
    case "copyText":{
      const text=edited().text;if(!text){$("#dPublic").focus();return notify("请填写给玩家看的攻略")}
      return copyText(text,"已复制玩家文案");
    }
    case "exportOne":{
      const d=edited();
      return download("云顶笔记-"+d.title.replace(/[\\/:*?"<>|]/g,"")+".md",
        "# "+d.title+"\n\n"+d.text+"\n\n---\n\n## 站主复核 · "+d.status+"\n\n"+destination(d.id,d.status)+"\n\n"+d.internal+"\n\n"+d.proof+"\n","text/markdown");
    }
    case "exportAll":return download(localKey+".json",JSON.stringify({key:localKey,entries:Object.values(decisions)},null,2),"application/json");
    case "openTopic":return switchTopic(topicById.get(v),state.tab==="people"?state.player:"");
    case "readMove":state.move=v;state.historyType="patch";state.impact="all";return goTab("history",true);
    case "person":{
      const active=state.tab==="today"&&topicById.get(state.topic)?.lead;
      const member=active&&memberGroups(active)[state.stage]?.find(p=>pid(p)===v);
      if(member){
        const stage=state.stage, hits=memberHits(member);
        state.pin={player:v,source:state.topic,stage,hits,id:stage==="broad"?active.id:"from."+stage+"."+active.id,
          coreIds:stage==="exact"?active.rosterIds:stage==="route"?active.route.seedIds:active.coreIds,
          label:({exact:"完整名单",route:"同打法",broad:"核心同场"})[stage]+" · "+names(active.coreIds)};
      }else if(state.pin?.player!==v)state.pin=null;
      state.route=state.pin?.id||"";
      state.player=v;
      if(state.tab!=="people"){state.tier="";state.popular="any";return goTab("people",true,state.game)}
      state.game="";
      go=fold=true;break;
    }
    case "topic":history.replaceState(null,"","#today/"+encodeURIComponent(v));state.topic=v;state.member="";state.stage="broad";state.game="";state.pool="diamond";go=fold=true;break;
    case "list":history.replaceState(null,"","#"+state.tab);go=true;fold=false;break;
    case "move":case "review":state[key]=v;go=fold=true;break;
    case "game":state.game=v;break;
    case "pair":case "exposure":case "seed":state[key]=key==="pair"?Number(v):v;state.table=-1;state.examples=null;go=fold=true;break;
    case "round":state.round=Number(v);state.unit="";if(!el.closest(".choices")){state.filter="";state.evidence="all"}go=fold=true;break;
    case "unit":state.unit=Number(v);break;
    case "examples":state.examples=v==="all"?null:Number(v);state.table=-1;break;
    case "route":case "stage":if(key==="stage"&&state.stage!==v)state.member="";state[key]=v;state.game="";break;
    case "pool":case "horizon":state[key]=v;break;
    case "kind":case "impact":case "evidence":
      if(key==="kind")history.replaceState(null,"","#today");
      if(key==="evidence")state.unit="";
      state[key]=v;state.game="";break;
    case "group":case "historyType":case "cost":
      state[key]=key==="cost"?Number(v):v;state.table=-1;state.examples=null;state.filter="";go=true;fold=false;break;
    default:return;
  }
  updateView(go,fold,go?null:`[data-action="${key}"][data-value="${CSS.escape(v)}"]`);
  if(key==="examples")$("#wholeTable")?.scrollIntoView({block:"nearest"});
});
document.addEventListener("change",async event=>{
  const el=event.target;
  if(el.id==="backup"&&el.files?.[0]){
    try{
      const file=el.files[0];
      if(file.size>8000000)throw Error();
      const saved=JSON.parse(await file.text());
      if(saved.key!==localKey)throw Error();
      let count=0;
      for(const entry of unpack(JSON.stringify(saved.entries))){
        if(!decisions[entry.id]){decisions[entry.id]=entry;count++}
      }
      persist();updateView();notebook();if(savedHere)notify("导入 "+count+" 条 · 已有稿件保留");
    }catch{notify("只支持同版本的有效草稿备份")}
    return;
  }
  const k=el.dataset.field;
  if(k==="dStatus")$("#destination").textContent=destination(draftId,el.value);
  if(!k||dialog.open)return;
  state[k]=["snapshot","table"].includes(k)?Number(el.value):el.value;
  if(["tier","popular","member","route"].includes(k))state.game="";
  if(["tier","popular"].includes(k))state.route=state.pin?.id||"";
  if(["poolTier","seedTier","minimum"].includes(k)){state.table=-1;state.examples=null}
  updateView(false,undefined,`[data-field="${k}"]`);
});
let searchTimer;
function filter(input){
  const from=input.selectionStart,to=input.selectionEnd;
  if(location.hash.includes("/"))history.replaceState(null,"","#"+state.tab);
  state.filter=input.value;
  state.unit="";
  state.game="";state.table=-1;state.examples=null;
  updateView(false,false,"#query");
  $("#query").setSelectionRange(from,to);
}
document.addEventListener("input",event=>{
  if(event.target.id!=="query"||event.isComposing)return;
  clearTimeout(searchTimer);
  searchTimer=setTimeout(()=>{if(event.target.isConnected)filter(event.target)},100);
});
document.addEventListener("compositionend",event=>{
  if(event.target.id==="query")event.target.dispatchEvent(new Event("input",{bubbles:true}));
});
theme(readStore("tft-report-theme","light"));
const stamp=at=>time(at,true)===time(data.asOf,true)?time(at).slice(-5):time(at);
$("#stamp").textContent=[data.patch,time(data.asOf)+" 首查",data.follow&&stamp(data.follow.asOf)+" 复查",
  data.studyAt&&stamp(data.studyAt)+" 专项",data.trace?.rankedAt&&stamp(data.trace.rankedAt)+" 分级"].filter(Boolean).join(" · ");
openLocation();

let queued;
const slots=ids=>ids.length+Number(ids.includes("baron-nashor"));
function queueBoard(ids){
  if(!ids.length||!ids.every(cleanId)||new Set(ids).size!==ids.length)return notify("需要不重复的完整棋盘");
  const level=slots(ids);
  if(level<5||level>10)return notify("请选择 5 至 10 级的完整盘");
  const isTopic=state.tab==="today";
  const current=isTopic?topicById.get(state.topic)?.r:data.signals.find(s=>s.id===state.seed);
  const base=current?.coreIds||[];
  const same=new Set(ids);
  const choices=archive.review.flatMap(g=>g.boards.filter(b=>b.aligned&&!b.stage).map(b=>({sectionId:g.sectionId,teamId:b.id,title:g.title+" · "+b.name,units:b.units,
    overlap:b.units.filter(id=>same.has(id)).length}))).filter(b=>slots(b.units)===level&&
    new Set(b.units).size===b.units.length&&b.units.every(cleanId)&&b.overlap>=2&&b.overlap<b.units.length)
    .sort((a,b)=>b.overlap-a.overlap).slice(0,12);
  queued={ids,choices};
  const original=isTopic&&current?.originalIds?.length?choices.find(c=>signature(c.units)===signature(current.originalIds))?.teamId:"";
  const checkboxes=ids.map(id=>`<label class="check-unit"><input name="core" type="checkbox" value="${esc(id)}" ${base.includes(id)?"checked":""}>${avatar(id,28)}${esc(nameOf(id))}</label>`);
  showSheet("复核这张棋盘",`<div><h3>${level} 级 · 选择研究核心</h3>
    ${note("全盘按同级名单查，另查勾选棋子的全人口表现。")}
    <div class="checklist">${checkboxes.join("")}</div></div>
    <label>同级原盘${select("benchmark",[["","独立新阵，不对照原盘"],...choices.map(c=>[c.teamId,c.title+" · "+c.overlap+" 人同场"])],original||"","原盘选择")}</label>
    <div id="change"></div>
    ${note("导出本地查询文件，交给阵容研究脚本跑四档段位。不会写进攻略。")}
    <div class="between">${button("close","","取消")}${button("exportQuery","","导出查询","primary","download")}</div>`);
  const sel=$('[data-field="benchmark"]');
  const review=()=>{
    const entry=choices.find(c=>c.teamId===sel.value);
    $("#change").textContent=entry?"下 "+names(entry.units.filter(i=>!same.has(i)))+"，上 "+names(ids.filter(i=>!entry.units.includes(i)))+"。":"";
  };
  sel.addEventListener("change",review);
  review();
}
function exportQuery(){
  const {ids,choices}=queued;
  const selected=[...dialog.querySelectorAll("input[name=core]:checked")].map(i=>i.value);
  const original=choices.find(c=>c.teamId===$('[data-field="benchmark"]').value);
  if(selected.length<2)return notify("至少选择两张共同核心");
  if(original&&selected.filter(i=>original.units.includes(i)).length<2)return notify("换卡对照至少保留两张共同核心");
  const item={level:slots(ids),coreIds:selected,rosterIds:ids,kind:original?"variant":"new"};
  if(original)Object.assign(item,{sectionId:original.sectionId,teamId:original.teamId,originalIds:original.units});
  const input={patch:data.patch,build:data.build,scope:data.scope,asOf:data.asOf,results:[item]};
  download("study-"+selected.slice(0,3).join("-")+".json",JSON.stringify(input,null,2),"application/json");
  dialog.close();
}
