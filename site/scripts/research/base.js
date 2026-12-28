const $ = selector => document.querySelector(selector);
const data = JSON.parse($("#records").textContent);
$("#records").remove();
const {people,leads,studies,assets,history:archive,env,coverage,rounds} = data;
const root = $("#main"), dialog = $("#sheet");
const nav = {today:"今日选题",people:"高分玩家",rounds:"逐波交手",env:"同桌环境",history:"版本与回测",review:"攻略复查"};
const state = {tab:"today", topic:"", kind:"all", filter:"", pool:"diamond", member:"", player:"", tier:"", route:"", pin:null, game:"",
  round:data.cycles?.[0]?.[0]??0, unit:"", group:"pool", cost:4, exposure:"", pair:0, table:-1, examples:null,
  snapshot:0, horizon:"d3", review:"", reviewType:"", historyType:"patch", stage:"broad"};
const classes = {CHALLENGER:"王者",GRANDMASTER:"宗师",MASTER:"大师",DIAMOND:"钻石"};
const rankOrder = Object.keys(classes);
const esc = text => String(text ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = value => value==null ? "—" : value.toLocaleString("zh-CN");
const mean = value => Number.isFinite(value)?value.toFixed(2):"—";
const pct = value => Number.isFinite(value)?(100*value).toFixed(1)+"%":"—";
const plural = (n,label) => fmt(n)+" "+label;
const all = list => list.filter(Boolean).join("");
const match = text => !state.filter || String(text).toLowerCase().includes(state.filter.toLowerCase().trim());
const pid = p => p.region + "/" + p.name;
const peopleById = new Map(people.map(p=>[pid(p),p]));
const unitByName = new Map(Object.entries(assets).map(([id,u])=>[u.name,id]));
const idOf = u => Object.hasOwn(assets,u)?u:unitByName.get(u);
const nameOf = id => assets[id]?.name ?? id;
const toneLabel = (n,klass="") => `<span class="${klass}">${esc(n)}</span>`;
const shortName = id => id==="nunu-willump"?"努努":nameOf(id).split(" · ")[0];
const dateFormat = new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function time(s,dayOnly=false) {
  if (!s) return "—";
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(s)) return s.slice(5,dayOnly?10:16).replace("-","/");
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return "—";
  const str = dateFormat.format(ms);
  return dayOnly?str.slice(0,5):str;
}
const glyphs = {moon:"M20 15.5a9 9 0 0 1-11-12 9 9 0 1 0 11 12Z",sun:"M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19m0-14-1.4 1.4M6.4 17.6 5 19",
  right:"M9 5l7 7-7 7",back:"M15 5l-7 7 7 7",close:"m6 6 12 12M18 6 6 18",search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M16 16l5 5",
  copy:"M8 8h13v13H8zM4 16H3V3h13v1",edit:"M12 20H3V11M8 12 18 2l4 4L12 16l-5 1z",
  save:"M5 3H19V21L12 17 5 21Z",arrow:"M4 12h16m-6-6 6 6-6 6",download:"M3 16v5h18v-5M12 2v14m-6-6 6 6 6-6"};
const icon = (id,size=16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${glyphs[id]}"/></svg>`;
function safeUrl(raw) {
  try {
    const u=new URL(raw);
    if (u.hostname==="tftnotes.com")u.searchParams.set("rum_ignore","1");
    if(u.protocol==="https:" && !u.username && !u.password && !u.port && ["tftnotes.com","www.metatft.com","matches3.metatft.com","teamfighttactics.leagueoflegends.com"].includes(u.hostname))return esc(u.href);
  } catch {}
  return "";
}
function link(url,label,cls="external") {
  const href = safeUrl(url);
  return href? `<a href="${href}" target="_blank" rel="noopener noreferrer" class="${cls}">${esc(label)}</a>` : esc(label);
}
const action = (key,val="") => `data-action="${key}" data-value="${esc(val)}"`;
const button = (key,val,label,style="",symbol="") => `<button type="button" ${action(key,val)} class="${style}">${symbol?icon(symbol):""}${esc(label)}</button>`;
const badge = (text,tone="") => `<span class="pill ${tone}">${esc(text)}</span>`;
const note = text => `<span class="note">${esc(text)}</span>`;
const empty = text => `<p class="empty">${esc(text)}</p>`;
function tabs(key,rows,active,cls="tabbar"){
  return `<div class="${cls}">${rows.map(([k,v])=>`<button ${action(key,k)} class="${k===active?"active":""}" aria-pressed="${k===active}">${esc(v)}</button>`).join("")}</div>`;
}
function select(key,items,active,label) {
  return `<select data-field="${key}" aria-label="${esc(label)}">${items.map(([k,v])=>`<option value="${esc(k)}" ${String(k)===String(active)?"selected":""}>${esc(v)}</option>`).join("")}</select>`;
}
function avatar(id,size=38,label="") {
  const item = assets[id], name=label||item?.name||id;
  if(!item?.icon)return `<span class="avatar" style="--size:${size}px">${esc(name?.slice(0,1))}</span>`;
  return `<img src="${item.icon}" class="avatar c${Number(item.cost)}" style="--size:${size}px" loading="lazy" title="${esc(name)}" alt="">`;
}
function faces(ids) {
  return `<span class="facepile">${ids.slice(0,2).map(id=>avatar(id,38)).join("")}</span>`;
}
function lineup(ids,added=[],allNames=true) {
  return `<div class="lineup">${ids.map(id=>`<span class="unit ${added.includes(id)?"is-in":""}">${avatar(id,48)}${allNames?`<small>${esc(shortName(id))}</small>`:""}</span>`).join("")}</div>`;
}
function metrics(rows) {
  return `<dl class="metrics">${rows.map(([key,value,desc])=>`<div><dt>${esc(key)}</dt><dd>${esc(value)} ${desc?`<small>${esc(desc)}</small>`:""}</dd></div>`).join("")}</dl>`;
}
const section = (title,body,extra="") => `<section class="section"><div class="titleline"><h3>${esc(title)}</h3>${extra}</div>${body}</section>`;
const heading = (title,sub,filters="") => `<div class="heading"><div class="summary"><h1>${esc(title)}</h1><span class="muted">${esc(sub)}</span></div><div class="filters">${filters}</div></div>`;
const table = (heads,rows,cls="") => `<div class="flow"><table class="${cls}"><thead><tr>${heads.map(h=>`<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
const details = (title,body,open=false) => `<details ${open?"open":""}><summary>${esc(title)}</summary>${body}</details>`;
const search = title => `<label class="search">${icon("search",17)}<input id="query" type="search" spellcheck="false" autocomplete="off" aria-label="${esc(title)}" placeholder="${esc(title)}" value="${esc(state.filter)}"></label>`;
function pick(key,val,title,meta,images,active) {
  return `<button ${action(key,val)} class="pick" aria-pressed="${!!active}">${images||""}<span><b>${esc(title)}</b><span class="meta">${meta}</span></span><span class="chev">${icon("right",14)}</span></button>`;
}
function split(tools,choices,detail) {
  return `<div class="split"><aside class="sidebar"><div class="side-tools">${tools}</div><div class="choices">${choices||empty("没有符合条件的结果")}</div></aside>
    <article class="detail"><div class="mobile-only jump">${button("list","","返回列表","link","back")}</div>${detail||""}</article></div>`;
}
const playerGame = (p,id) => p.url?.split("?")[0]+"?match="+encodeURIComponent(id);
const place = n => `<span class="place rank ${n===1?"first":n<=4?"hit":""}">${esc(n)}</span>`;
const readStore = (key,defaultValue) => {try{return localStorage.getItem(key)??defaultValue}catch{return defaultValue}};
const writeStore = (key,v) => {try{localStorage.setItem(key,v);return true}catch{return false}};
const toast=$("#toast");
let toastTimer;
function notify(text){
  clearTimeout(toastTimer);
  (dialog.open?dialog:document.body).append(toast);
  toast.textContent=text;
  toastTimer=setTimeout(()=>toast.textContent="",3500);
}
function editionUrl(ids,title) {
  const base="https://tftnotes.com/editor?import=roster&rum_ignore=1#roster="+data.edition+"/"+ids.join(",");
  const label=title?.trim();
  if(!label || !/^[\p{Script=Han}A-Za-z0-9 ·&/、（）()｜-]{1,50}$/u.test(label))return base;
  const named=base+"&title="+encodeURIComponent(label);
  return new URL(named).hash.length<=512?named:base;
}
const cleanId = id => typeof id==="string" && /^[a-z0-9-]+$/.test(id) && Object.hasOwn(assets,id);
const editLink = (ids,title) => ids.length && ids.every(cleanId)?link(editionUrl(ids,title),"编辑器预览","btn"):"";
