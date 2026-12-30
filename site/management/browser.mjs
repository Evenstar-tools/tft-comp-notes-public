// Isolated browser test, real production entrypoints, disposable DB. No deployed edit requests.
import assert from "node:assert/strict";
import {readFile,readdir,mkdir} from "node:fs/promises";
import {resolve} from "node:path";
import {chromium} from "playwright";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {checkEditedBoardOnHome} from "../pilot/guest-home-check.mjs";
import {assets} from "../pilot/runtime.mjs";
import { dailyFixture, testDelivery } from "./daily-fixture.mjs";

const folder="out/management/qa";
await mkdir(folder,{recursive:true});
const admin="http://localhost:19796", guest="http://127.0.0.1:19797";
const code=crypto.randomUUID();
const modulesRoot=resolve("dist/server");
const built=JSON.parse(await readFile("dist/server/wrangler.json","utf8"));
const paths=(await readdir(modulesRoot,{recursive:true})).filter(p=>p.endsWith(".js")&&!p.startsWith(".wrangler"));
const files=[built.main,...paths.filter(p=>resolve(modulesRoot,p)!==resolve(modulesRoot,built.main))];
const modules=await Promise.all(files.map(async name=>{
  const path=resolve(modulesRoot,name);
  // Substitute only the allowed admin origin for the loopback pair.
  const contents=(await readFile(path,"utf8")).replaceAll("https://admin.tftnotes.com",admin);
  return {type:"ESModule",path,contents};
}));
// Workers Static Assets serves file paths before the production script. Mirror that routing in Miniflare.
modules.unshift({type:"ESModule",path:resolve(modulesRoot,"local-gate.mjs"),contents:
  "import app from './"+built.main+"'; export default {fetch(req,env,ctx){const p=new URL(req.url).pathname;return ['/assets/','/_next/','/_tft/','/favicon'].some(prefix=>p.startsWith(prefix))?env.ASSETS.fetch(req):app.fetch(req,env,ctx)}}".replace("././","./")});
const bindings={ADMIN_ORIGIN:admin,GUEST_ORIGIN:guest};
const common={modules:true,compatibilityDate:"2026-12-20"};
const readAsset=assets(false,"dist/client");
const local=async req=>{
  const response=await readAsset(req);
  if(!response.ok||!new URL(req.url).pathname.endsWith(".js"))return response;
  return new Response((await response.text()).replaceAll("https://admin.tftnotes.com",admin),{headers:response.headers});
};
await readFile("dist/client/_tft/source/index.json");
const ui=assets(false,"out/management/assets");
const {edition,build,names}=JSON.parse(await readFile("dist/client/_tft/source/authoring.json","utf8"));
const fixture=process.argv.includes("--fixture")?await dailyFixture():null;
const calls=[];
const opts=convertV4MiniflareOptions({port:19797,host:"127.0.0.1",workers:[
  {...common,name:"guest",modulesRoot,modules,bindings,compatibilityFlags:built.compatibility_flags??[],
    serviceBindings:{ASSETS:local,LIVE:{name:"manager",entrypoint:"PublishedGuides"}}},
  {...common,name:"manager",script:await readFile("out/management/worker.mjs","utf8"),
    unsafeDirectSockets:[{host:"127.0.0.1",port:19796}],d1Databases:{DB:"rehearsal"},
    bindings:{...bindings,LOCAL_SOURCE:"1",SESSION_SECRET:crypto.randomUUID(),OWNER_ACCESS_CODE:code},
    serviceBindings:{GUEST:{name:"guest"},ASSETS:async req=>{
      if(new URL(req.url).pathname.startsWith("/_tft/")){
        const r=await local(req);if(r.ok)return r;
      }
      return ui(req);
    }},
    outboundService:async req=>{
      const u=new URL(req.url);
      if(fixture&&u.href==="https://token.actions.githubusercontent.com/.well-known/jwks")return Response.json(fixture.jwks);
      if(u.origin==="https://raw.githubusercontent.com"&&process.argv.includes("--fixture")){
        assert.equal(req.method,"GET");assert.equal(u.search,"");assert.ok(!req.headers.has("cookie"));
        assert.match(u.pathname,/^\/Evenstar-tools\/tft-comp-notes-public\/main\/site\/data\/(lineup-discoveries|comp-trends)\.json$/);
        if(u.pathname.endsWith("comp-trends.json"))return new Response("unavailable",{status:503});
        const asOf="2026-12-01 13:30";
        return Response.json({edition,build,patch:"19.1",asOf,results:[{kind:"new",name:"私有候选",id:"test.first",
          firstDetected:asOf,examples:[{url:"https://www.metatft.com/player/test/Demo-TEST?match=TEST_12"}]}]});
      }
      assert.equal(u.origin,"https://api-hc.metatft.com");
      assert.equal(u.pathname,"/tft-explorer-api/exact_units_traits2");
      calls.push(u.searchParams.getAll("unit_unique"));
      if(process.argv.includes("--fixture"))return Response.json({data:[]});
      return fetch(u,{signal:AbortSignal.timeout(12000),redirect:"error"});
    }}
]});
const mf=new Miniflare({...opts,logRequests:false});
const browser=await chromium.launch({args:["--no-proxy-server"]});
const errors=[];
const page=async(width=1440,height=900)=>{
  const p=await browser.newPage({viewport:{width,height},serviceWorkers:"block"});
  p.setDefaultTimeout(12000);
  p.on("pageerror",e=>errors.push(e.message.slice(0,145)));
  p.on("response",r=>{if(r.status()>=400)errors.push([r.status(),new URL(r.url()).pathname])});
  p.on("dialog",d=>{
    if(d.type()==="beforeunload")errors.push("unexpected navigation warning");
    return d.accept();
  });
  return p;
};
const owner=await page(1366,768),reader=await page();
const btn=(p,name)=>p.getByRole("button",{name,exact:true});
const click=name=>btn(owner,name).click();
const shot=(p,name)=>p.screenshot({path:folder+"/"+name+".png"});
const href="/guides/jazz-jinx?team=lv8";
const ready=async()=>owner.getByText("已生效",{exact:false}).first().waitFor();
const read=async()=>await (await fetch(guest+"/api/public/changes?edition=s19-live")).json();
try {
  await mf.ready;
  assert.equal((await fetch(admin+"/api/boards")).status,401);
  assert.equal((await fetch(admin+"/api/inbox")).status,401);
  for(const path of ["/api/home/view","/api/home/view.js","/api/home/view.css"])
    assert.equal((await fetch(admin+path)).status,401);
  const openEditor=async query=>{
    await owner.locator(".site-search-trigger[aria-keyshortcuts]").first().waitFor();
    await owner.keyboard.press("Control+k");
    await owner.locator('dialog[open] input[type="search"]').fill(query);
    await owner.waitForURL(admin+"/**");
  };
  await owner.goto(guest+"/");
  const cards=()=>owner.locator(".home-patch-card-link").evaluateAll(rows=>rows.map(r=>r.dataset.homeBoard));
  await owner.locator(".home-patch-card-link").first().waitFor();
  const publishedCards=await cards();
  assert.equal(await btn(owner,"编辑本页").count(),0);
  await openEditor("站主");
  await owner.locator("input[type=password]").fill(code);
  await click("登录管理站");
  await btn(owner,"编辑本页").waitFor();
  assert.deepEqual(await cards(),publishedCards);
  // The shell renders before the first inbox response. Esc must work during that read.
  let resumeInbox;
  const pendingInbox=new Promise(resolve=>{resumeInbox=resolve});
  await owner.route(admin+"/api/inbox",async route=>{await pendingInbox;await route.continue()},{times:1});
  try{
    const loading=owner.waitForRequest(admin+"/api/inbox");
    await click("选题箱");
    await loading;
    const search=owner.getByLabel("搜索选题");
    await search.waitFor();
    assert.ok(await search.isDisabled());
    await owner.keyboard.press("Escape");
    await search.waitFor({state:"detached"});
  }finally{resumeInbox()}
  await click("攻略管理");
  await owner.getByLabel("搜索攻略或英雄").fill("金克丝");
  await owner.locator(".board-menu button").first().waitFor();
  await click("关闭选择");
  await click("编辑本页");
  await owner.locator(".owner-place-card").first().click();
  const drawer=owner.locator("dialog.home-adjust[open]");
  await drawer.getByLabel("组内位置").waitFor();
  assert.equal(await drawer.locator(".owner-board-guide").count(),0);
  await drawer.getByRole("button",{name:"切换阵容"}).click();
  await drawer.getByRole("searchbox").fill("德莱文");
  await drawer.locator(".owner-board-guide").first().waitFor();
  await owner.keyboard.press("Escape");
  assert.equal(await drawer.getByRole("searchbox").inputValue(),"");
  await owner.keyboard.press("Escape");
  await drawer.getByLabel("组内位置").waitFor();
  await drawer.getByRole("button",{name:"取消",exact:true}).click();
  // The section action must not silently leave an existing pick in its normal group.
  await click("加到推荐栏");
  await drawer.getByRole("searchbox").fill("探戈爵士卡牌");
  await drawer.locator(".owner-board-guide").click();
  assert.equal(await drawer.getByLabel("推荐分组").inputValue(),"featured");
  await drawer.locator("button.owner-page-primary").click();
  const movedCard=owner.locator('[aria-labelledby="home-patch-featured"] article').filter({hasText:"探戈爵士乐卡牌"});
  await movedCard.waitFor();
  await click("撤销");
  await movedCard.waitFor({state:"detached"});
  await click("加推荐");
  await drawer.getByRole("searchbox").fill("探戈爵士卡牌");
  await drawer.locator(".owner-board-guide").click();
  assert.notEqual(await drawer.getByLabel("推荐分组").inputValue(),"featured");
  await drawer.getByRole("button",{name:"取消",exact:true}).click();
  await owner.getByRole("link",{name:"全部攻略",exact:true}).first().click();
  const avatars=owner.locator(".guide-card-avatars").first();
  await avatars.waitFor();
  const columns=await avatars.locator(".guide-card-avatar").evaluateAll(items=>
    new Set(items.map(item=>Math.round(item.getBoundingClientRect().x))).size);
  assert.ok(columns>1,"棋子头像不应排成一列");
  await avatars.locator(".guide-card-portrait img").first().evaluate(img=>img.decode());
  await owner.getByRole("link",{name:"本版推荐",exact:true}).first().click();
  await owner.locator(".owner-home-card-action .owner-page-pencil").first().click();
  await owner.getByLabel("卡片标题",{exact:true}).fill("取消后不能出现在公开卡片上");
  await click("取消");
  assert.equal((await read()).home,undefined);
  // A mobile visitor can finish typing before the client bundle arrives.
  // Keep the initial search usable, then resume this exact board without retyping.
  await owner.setViewportSize({width:320,height:820});
  let release;
  const scripts=new Promise(resolve=>{release=resolve});
  const gate=async route=>{
    if(route.request().resourceType()==="script")await scripts;
    return route.fallback();
  };
  await owner.route(guest+"/**",gate);
  try{
    await owner.goto(guest+href,{waitUntil:"commit"});
    await owner.waitForFunction(()=>typeof document.querySelector(".site-search-dialog")?.finishEarlySearch==="function");
    await owner.locator(".site-search-trigger").first().click();
    await owner.locator('dialog[open] input[type="search"]').fill("站主登录");
  }finally{
    release();
  }
  await owner.waitForURL(admin+"/**");
  await owner.unroute(guest+"/**",gate);
  const currentId=(await (await owner.request.get(admin+"/api/boards")).json()).find(row=>row.href===href).id;
  assert.equal(new URL(owner.url()).searchParams.get("team"),currentId);
  await owner.setViewportSize({width:1366,height:768});
  await click("编辑本页");
  assert.equal(await owner.getByLabel("同篇棋盘").inputValue(),currentId);
  await click("退出编辑");
  await owner.getByRole("link",{name:"回主站"}).click();
  await owner.locator('[data-guide-team-id="'+currentId+'"]').waitFor();
  await owner.goto(admin+href);
  await btn(owner,"切换阵容").waitFor();
  assert.equal((await owner.request.post(admin+"/api/inbox",{headers:{Origin:admin},data:{}})).status(),403);
  const list=await owner.evaluate(async()=>await(await fetch("/api/boards")).json());
  console.log("Board list",list.length);
  if(process.argv.includes("--all")){
    const failures=await owner.evaluate(async boards=>{
      const failures=[];
      for(let i=0;i<boards.length;i+=5)await Promise.all(boards.slice(i,i+5).map(async b=>{
        const s=await (await fetch("/api/state/"+b.id)).json();
        if(!s.board||s.board.href!==b.href||s.current.layout.pieces.length!==s.board.team.pieces.length)failures.push(b.id);
      }));
      return failures;
    },list);
    assert.deepEqual(failures,[]);
  }
  const id=list.find(x=>x.href===href).id;
  await click("切换阵容");
  await owner.getByLabel("搜索攻略或英雄").fill("琴女");
  await shot(owner,"picker");
  await owner.locator(".board-menu button").filter({hasText:"合奏琴女"}).first().click();
  await btn(owner,"切换阵容").waitFor();
  await owner.locator("h1").filter({hasText:"合奏琴女"}).waitFor();
  await shot(owner,"flex");
  await click("粘贴链接");
  await owner.getByLabel("攻略地址").fill("https://tftnotes.com"+href);
  await click("打开");
  await owner.locator("h1").filter({hasText:"爵士金克丝"}).waitFor();
  await click("选择金克丝");await click("3 星");await click("装备槽2");await click("装备饮血剑");
  await click("选择布隆");await click("换人");await owner.getByLabel("搜索英雄").fill("伊莉丝");await click("换上伊莉丝");
  await click("攻略文案");await owner.getByLabel("本盘说明").fill("联调核对新名单和星级。");
  await owner.getByLabel("开局与转阵").fill("联调开局先合羊刀。");
  await shot(owner,"changes");
  const other=list.find(x=>x.section===list.find(b=>b.id===id).section&&x.id!==id);
  const selector=owner.getByLabel("同篇棋盘");
  await selector.selectOption(other.id);
  await btn(owner,"继续编辑").waitFor();await shot(owner,"switch");
  await click("继续编辑");
  assert.equal(await owner.getByLabel("本盘说明").inputValue(),"联调核对新名单和星级。");
  await selector.selectOption(other.id);
  await click("保存草稿并切换");
  await owner.waitForURL(admin+other.href);
  await selector.selectOption(id);
  await owner.waitForURL(admin+href);
  await owner.getByText("未发布草稿").waitFor();
  assert.deepEqual((await read()).boards,{});
  assert.equal(calls.length,0);
  await owner.reload();await owner.getByText("未发布草稿").waitFor();
  await owner.locator(".inspect").getByText(/伊莉丝/).first().waitFor();
  await click("保存并发布");await ready();
  await owner.getByText(/新名单已采集|本次查询没有匹配的对局/).first().waitFor({timeout:22000});
  const change=(await read()).boards[id];
  assert.ok(change.sample);assert.equal(calls.length,1);
  console.log("published",change.version,change.sample.counts);
  await shot(owner,"published");
  await reader.goto(guest+href);
  await reader.locator('[data-pilot-version="'+change.version+'"]').waitFor();
  await reader.getByText(/联调核对新名单/).first().waitFor();
  const cells=await reader.locator("[data-read-board-cell]").evaluateAll(xs=>xs.map(x=>JSON.parse(x.dataset.readBoardCell)));
  assert.equal(cells.find(([n])=>n===1)[1][0],"elise");assert.equal(cells.find(([n])=>n===21)[1][1],3);
  assert.match(await reader.locator("body").innerText(),/样本较少|固定名单|新阵容暂无样本/);
  await shot(reader,"guest");
  const card=await checkEditedBoardOnHome(reader,guest);
  if(card) await card.getByText(/样本较少|场 · 均名|新阵容暂无样本/).first().waitFor();
  await shot(reader,"home");
  await reader.goto(guest+"/?sort=category");
  await reader.getByRole("searchbox",{name:"搜索阵容"}).first().fill("伊莉丝+金克丝");
  await reader.locator('a[href*="jazz-jinx?team=lv8"]:visible').first().waitFor();
  await click("历史");await owner.locator("aside button").filter({hasText:"部署底稿"}).click();await click("确认恢复并发布");
  await ready();assert.equal((await read()).boards[id].changed,false);
  assert.equal(calls.length,1);assert.deepEqual(errors,[]);
  if(process.argv.includes("--fixture")){
    await click("新建攻略");
    const form=owner.locator("dialog.author[open]");
    const act=name=>form.getByRole("button",{name,exact:true}).click();
    await form.getByLabel("攻略标题").fill("爵士金克丝进阶");
    await act("带入当前盘英雄");await act("创建草稿");
    await owner.waitForURL(/guides\/notes-/);
    const created=owner.url().slice(admin.length),key=new URL(owner.url()).searchParams.get("team");
    await owner.getByText("未发布草稿").waitFor();
    assert.equal((await read()).boards[key],undefined);
    assert.equal(await owner.getByText("查看已发布版").count(),0);
    await click("攻略文案");
    await owner.getByLabel("本盘说明").fill("前排布隆，后排金克丝。");
    await owner.getByLabel("开局与转阵").fill("先合鬼索的狂暴之刃。");
    await owner.getByLabel("运营与搜牌").fill("八级搜两星布隆。");
    await click("保存草稿");await owner.getByText("草稿已保存").waitFor();
    await owner.reload();await click("攻略文案");
    assert.equal(await owner.getByLabel("运营与搜牌").inputValue(),"八级搜两星布隆。");
    assert.equal((await read()).boards[key],undefined);
    await click("预览与发布");
    assert.equal((await read()).boards[key],undefined);
    await act("确认发布");await ready();
    await reader.goto(guest+created);await reader.getByText("爵士金克丝进阶",{exact:true}).first().waitFor();
    await reader.getByText(/八级搜两星布隆/).first().waitFor();
    await reader.getByRole("status").filter({hasText:"新阵容暂无样本"}).waitFor();
    assert.equal(await reader.getByText(/名单共现/).count(),0);
    await reader.goto(guest+"/?sort=latest");
    await reader.locator('a[href*="notes-"]').first().waitFor();
    await reader.goto(guest+"/?sort=category");
    await reader.getByRole("searchbox",{name:"搜索阵容"}).first().fill("爵士金克丝进阶");
    await reader.locator('a[href*="notes-"]').first().waitFor();
    await owner.goto(admin+href);
    await click("首页排版");
    const field=name=>form.getByLabel(name);
    await field("介绍标题").fill("本周上分思路");
    await field("介绍位置").selectOption("recommendations");
    await act("站主推荐");await field("推荐方式").selectOption("pin");
    const publishedLink=form.getByRole("link",{name:"查看已发布版"});
    assert.equal(await publishedLink.getAttribute("href"),guest+"/?rec=auto");
    await form.getByText(/本版推荐 → 综合推荐/).waitFor();
    await field("评级").selectOption("S+");await field("何时玩").fill("弓多拿金克丝");
    await field("如何提升").fill("八级补齐前排再升九");
    await act("全部攻略");await field("卡片说明").fill("反曲弓开局，留金克丝。");
    await act("梯队速览");await field("梯队").selectOption("t0");await field("条件标签").fill("反曲弓优先");
    await act("保存草稿");await form.getByText(/首页草稿已保存/).waitFor();
    assert.equal((await read()).home,undefined);
    await act("关闭");await click("首页排版");assert.equal(await field("介绍标题").inputValue(),"本周上分思路");
    await act("保存并发布");await form.getByText(/游客数据已核对/).waitFor();
    await act("站主推荐");
    await reader.goto(await publishedLink.getAttribute("href"));
    await reader.getByText("本周上分思路").waitFor();
    const modes=reader.getByRole("group",{name:"推荐方式"});
    const combined=modes.getByRole("button",{name:"综合推荐"});
    await combined.waitFor();
    assert.equal(await combined.getAttribute("aria-pressed"),"true");
    const pinned=reader.locator(".home-patch-card").filter({has:reader.locator('[data-home-board="'+id+'"]')});
    await pinned.getByText(/弓多拿金克丝/).first().waitFor();
    await pinned.getByText(/八级补齐前排再升九/).first().waitFor();
    assert.equal(await pinned.count(),1);
    assert.equal(await pinned.getAttribute("data-tier"),"S+");
    for(const name of ["稳前四","冲第一"]){
      await modes.getByRole("button",{name}).click();
      assert.equal(await combined.getAttribute("aria-pressed"),"false");
      assert.equal(await reader.getByText(/弓多拿金克丝|八级补齐前排再升九/).count(),0);
    }
    await combined.click();await pinned.getByText(/弓多拿金克丝/).first().waitFor();
    await reader.goto(guest+"/?sort=category");
    await reader.getByText(/反曲弓开局，留金克丝/).first().waitFor();
    await reader.goto(guest+"/?view=tier-wall");
    await reader.locator(".comp-tier-tile").first().getByText("反曲弓优先").waitFor();
    await field("首页发布历史").selectOption("0");await act("恢复并发布");
    await form.getByText(/游客数据已核对/).waitFor();
    assert.equal((await read()).home.fields.introTitle,"");
    assert.equal((await read()).boards[key].title,"爵士金克丝进阶");
    assert.deepEqual(errors,[]);
    console.log("New guide and home draft, publication and restore passed with isolated sample responses");
    await act("关闭");
    await click("选题箱");
    await form.getByText("暂无选题").waitFor();
    await act("阵容发现");
    await form.getByText("仅部分来源可用").waitFor();
    await form.getByRole("link",{name:"看战绩"}).waitFor();
    await act("收录全部 1");
    await form.getByText(/新收录 1/).waitFor();
    assert.equal(await btn(owner,"补入攻略").count(),0);
    const {sheet}=JSON.parse(await readFile("dist/client/_tft/source/board-"+id+".json","utf8"));
    const doc={id:"owner.sample",title:"私有选题",saved:"2026-12-02",internal:"私有复核过程",proof:"私有证据",
      status:"补充变阵",target:href,text:"前排够稳再升九。",roster:sheet.pieces.map(p=>p.unitId)};
    const input={key:"tft-insights-"+edition+"-"+build,entries:[doc,{...doc,id:"owner.other",title:"私有新稿",status:"试写新阵"}]};
    const select=()=>form.getByLabel("选题资料").setInputFiles({name:"brief.html",mimeType:"text/html",
      buffer:Buffer.from('<script type="application/json" id="records">'+JSON.stringify(input)+'</script>')});
    await select();await act("收录全部 2");await form.getByText(/新收录 2/).waitFor();
    input.entries[0]={...doc,text:"不能替换原稿。",proof:doc.proof+"\n私有复查"};
    await select();await form.getByText("0 条新选题 · 已有 2 条").waitFor();await act("补资料");
    await form.getByText(/已补到原稿/).waitFor();
    assert.equal(await form.getByLabel("玩家文案").inputValue(),doc.text);
    assert.equal(await form.getByText("私有证据",{exact:true}).count(),1);
    await form.getByText("私有复查",{exact:true}).waitFor();
    await act("保存选题");await form.getByText("已存入选题箱").waitFor();
    const topicStatus=form.getByLabel("处理方式"), topicSearch=form.getByLabel("搜索选题");
    const topicRow=form.locator(".topic-menu button").filter({hasText:doc.title});
    await topicStatus.selectOption("搁置");await act("保存选题");await form.getByText("已收起，可在「已收起」中恢复").waitFor();
    assert.equal(await topicRow.count(),0);
    assert.notEqual(await form.getByLabel("选题名称").inputValue(),doc.title);
    await topicSearch.fill(doc.title);await topicRow.waitFor();await topicSearch.clear();
    await act("已收起 1");await topicRow.waitFor();
    const note=form.getByLabel("站主备注");
    await note.fill("私有手改");await act("选题 2");await act("已收起 1");
    assert.equal(await note.inputValue(),"私有手改");
    await topicStatus.selectOption(doc.status);await act("保存选题");await form.getByText("已存入选题箱").waitFor();
    await topicRow.waitFor();assert.equal(await note.inputValue(),"私有手改");
    await act("补入攻略");
    await form.locator("mark").filter({hasText:"前排够稳"}).waitFor();
    await act("保存到攻略草稿");await btn(owner,"预览与发布").waitFor();
    assert.ok((await owner.getByLabel("本盘说明").inputValue()).endsWith(doc.text));
    assert.doesNotMatch(JSON.stringify(await read()),/私有|前排够稳再升九/);
    await click("预览与发布");
    assert.doesNotMatch(await form.innerText(),/私有/);
    await act("确认发布");await ready();
    await reader.goto(guest+href);await reader.getByText(/前排够稳再升九/).first().waitFor();
    assert.doesNotMatch(JSON.stringify(await read()),/私有|owner\.sample|match=TEST_12/);
    await click("历史");await owner.locator("aside button").filter({hasText:"部署底稿"}).click();await click("确认恢复并发布");
    await ready();assert.doesNotMatch(JSON.stringify(await read()),/前排够稳再升九/);
    await owner.setViewportSize({width:390,height:844});
    await owner.goto(admin+"/#topics");
    await form.getByText("已改稿",{exact:true}).waitFor();
    await form.getByText("私有新稿",{exact:true}).click();
    await act("起草新攻略");
    assert.equal(await form.locator(".chosen button").count(),doc.roster.length);
    await form.getByLabel("攻略标题").fill("爵士金克丝前排");
    await act("创建草稿");await btn(owner,"预览与发布").waitFor();
    await owner.getByLabel("开局与转阵").fill("先拿前排装。");
    await click("预览与发布");await act("确认发布");await ready();
    await reader.goto(guest+owner.url().slice(admin.length));
    await reader.getByText("爵士金克丝前排",{exact:true}).first().waitFor();
    await reader.getByText(/前排够稳再升九/).first().waitFor();
    assert.doesNotMatch(JSON.stringify(await read()),/私有|owner\.other|match=TEST_12/);
    assert.deepEqual(errors,[]);
    console.log("Owner-only collection, topic review, append, new guide, publication and rollback passed");
    const {patch}=JSON.parse(await readFile("dist/client/_tft/source/refresh-window.json","utf8"));
    const published=await read();
    await testDelivery(admin,fixture,patch,names,doc.roster,owner);
    assert.deepEqual(await read(),published);
    assert.deepEqual(errors,[]);
    console.log("Owner inbox signed delivery, concurrent save and visitor isolation passed");
    // Import the CLI output into the real editor. Evidence stays in this tab.
    const {createGuideDraft}=await import("../management/guide-draft.mjs");
    const prepared=await createGuideDraft(JSON.parse(await readFile("management/guide-draft.example.json","utf8")));
    await owner.goto(admin+"/?ownerEdit=1");
    await click("新建攻略");await act("导入 AI 草稿");
    await form.getByLabel("粘贴草稿 JSON").fill("{");
    await act("预览草稿");await form.getByText(/JSON 无法解析/).waitFor();
    await form.getByLabel("选择 AI 草稿文件").setInputFiles({name:"checked.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify(prepared))});
    await form.locator(".draft-review").waitFor();
    const previewPieces=form.locator(".draft-formation .board-hex.is-filled:not(.is-summon)");
    for(const width of [390,1366]){
      await owner.setViewportSize({width,height:844});
      await form.locator(".draft-formation .board").waitFor();
      assert.equal(await previewPieces.count(),prepared.pieces.length);
      assert.ok(await previewPieces.evaluateAll(pieces=>pieces.every(p=>p.getBoundingClientRect().width>0)),
        "切换宽窄屏后，导入的英雄仍须显示");
    }
    assert.deepEqual(await read(),published);
    const sending=owner.waitForRequest(r=>r.url()===admin+"/api/create");
    await act("确认创建私有草稿");
    const {id:createdId,draft:sent}=(await sending).postDataJSON();
    assert.equal("review" in sent,false);
    await owner.waitForURL(/guides\/notes-/);
    await btn(owner,"预览与发布").waitFor();
    const privateBoard=(await (await owner.request.get(admin+"/api/state/"+createdId)).json()).board.sheet;
    assert.deepEqual(privateBoard.pieces.map(({unitId,position,stars,items})=>({unitId,position,stars,items})),prepared.pieces);
    assert.equal(privateBoard.copy.p_alt,prepared.alternatives);
    await click("站主首页");await click("攻略管理");
    await owner.getByRole("button",{name:/只看草稿/}).click();
    await owner.locator(".board-menu button").filter({hasText:prepared.title}).first().click();
    await click("攻略文案");
    assert.equal(await owner.getByLabel("运营与搜牌").inputValue(),prepared.play);
    await click("预览与发布");await act("返回编辑");
    assert.deepEqual(await read(),published);
    await click("预览与发布");await act("确认发布");await ready();
    const released=(await read()).boards[createdId];
    assert.equal(released.title,prepared.title);
    assert.doesNotMatch(JSON.stringify(released),/"review"|"players"|"totalFinishes"/);
    assert.deepEqual(errors,[]);
    console.log("CLI draft, private review, reopening from home and confirmed publication passed");
    // Run on the same disposable pair after the owner and guest round trip.
    const original=await read(), contributor=await page(1280,720), peer=await page(1280,720);
    const codeRow=owner.locator(".writer-row").filter({hasText:"试稿作者"});
    const desk=owner.locator("dialog.review-desk");
    await click("作者与战绩");await click("作者口令");
    const issueCode=async name=>{
      await desk.getByLabel("作者名",{exact:true}).fill(name);
      await click("生成作者口令");
      const value=await desk.getByLabel("新作者口令").inputValue();
      await btn(desk,"收起").click();
      return value;
    };
    const personal=await issueCode("试稿作者"), peerCode=await issueCode("同组作者");
    await btn(desk,"关闭").click();
    const signIn=(p,code)=>p.request.post(admin+"/api/login",{headers:{Origin:admin},data:{code}});
    assert.equal((await signIn(peer,peerCode)).status(),200);
    await contributor.goto(admin+"/#topics");
    await contributor.locator('input[name="code"]').fill(personal);
    const write=name=>btn(contributor,name).click();
    await write("登录管理站");
    await contributor.getByRole("heading",{name:"我的稿件"}).waitFor();
    for(const path of ["home","home/view","inbox","research","authors"])
      assert.equal((await contributor.request.get(admin+"/api/"+path)).status(),403);
    const {csrf}=await (await contributor.request.get(admin+"/api/session")).json();
    assert.ok(csrf);
    assert.equal((await contributor.request.post(admin+"/api/home",{
      headers:{Origin:admin,"X-CSRF-Token":csrf},data:{action:"draft"}
    })).status(),403);
    assert.equal((await contributor.request.get(admin+"/api/state/"+createdId)).status(),404);
    assert.deepEqual(await (await contributor.request.get(admin+"/api/boards")).json(),[]);
    await peer.goto(admin+"/?ownerEdit=1");
    await peer.getByRole("heading",{name:"我的稿件"}).waitFor();
    await write("新建攻略");await write("导入 AI 草稿");
    const submission={...prepared,title:"作者凯尔",play:"八级稳住血量，再升九补齐前排。"};
    await contributor.getByLabel("选择 AI 草稿文件").setInputFiles({
      name:"攻略.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(submission))});
    await write("确认创建私有草稿");
    await contributor.waitForURL(/guides\/notes-/);
    const submittedId=new URL(contributor.url()).searchParams.get("team");
    const addr=admin+"/api/state/"+submittedId;
    await btn(contributor,"预览与发布").waitFor();
    for(const name of ["站主首页","首页排版","选题箱","作者与战绩","预览并交稿","确认发布"])
      assert.equal(await btn(contributor,name).count(),0);
    const publishedGuide=contributor.getByRole("link",{name:"查看已发布版"});
    assert.equal(await publishedGuide.count(),0);
    assert.equal((await owner.request.get(addr)).status(),404);
    assert.equal((await peer.request.get(addr)).status(),404);
    await write("预览与发布");
    const preview=contributor.locator("dialog.author[open]");
    await preview.getByText(submission.play,{exact:true}).waitFor();
    assert.equal(await preview.locator(".draft-formation .board-hex.is-filled:not(.is-summon)").count(),prepared.pieces.length);
    await write("返回编辑");
    assert.deepEqual(await read(),original);
    const saveURL=admin+"/api/save/"+submittedId;
    const publishing=contributor.waitForRequest(r=>r.url()===saveURL&&r.method()==="POST");
    await write("预览与发布");await write("确认发布");
    const publishJob=(await publishing).postDataJSON();
    assert.equal(publishJob.action,"publish");
    await contributor.getByText("已生效",{exact:false}).first().waitFor();
    const guestURL=new URL(await publishedGuide.getAttribute("href"),admin);
    assert.equal(guestURL.origin,guest);
    assert.equal(guestURL.searchParams.get("team"),submittedId);
    await reader.goto(guestURL.href);
    await reader.getByText(submission.title,{exact:true}).first().waitFor();
    await reader.getByText(/八级稳住血量，再升九补齐前排/).first().waitFor();
    const authorFeed=await read(), activeGuide=authorFeed.boards[submittedId];
    assert.equal(activeGuide.title,submission.title);
    assert.equal(activeGuide.layout.notes,submission.notes);
    assert.deepEqual(activeGuide.layout.pieces.map(({unitId,position,stars,items})=>({unitId,position,stars,items})),prepared.pieces);
    assert.doesNotMatch(JSON.stringify(activeGuide),/"review"|"players"|"totalFinishes"/);
    const previous=structuredClone(authorFeed);
    delete previous.boards[submittedId];
    delete previous.stories[activeGuide.section];
    assert.deepEqual(previous,original);
    const privateNotes="续写草稿的站位测试，仅本人可见。";
    await write("攻略文案");await contributor.getByLabel("本盘说明").fill(privateNotes);
    await write("保存草稿");await contributor.getByText("草稿已保存").waitFor();
    await contributor.reload();await write("攻略文案");
    assert.equal(await contributor.getByLabel("本盘说明").inputValue(),privateNotes);
    await reader.reload();await reader.getByText(submission.title,{exact:true}).first().waitFor();
    assert.equal(await reader.getByText(privateNotes,{exact:false}).count(),0);
    assert.deepEqual(await read(),authorFeed);
    await peer.goto(contributor.url());
    await peer.getByRole("heading",{name:"我的稿件"}).waitFor();
    assert.equal(await peer.getByText(submission.title,{exact:false}).count(),0);
    assert.equal((await peer.request.get(addr)).status(),404);
    assert.deepEqual(await (await peer.request.get(admin+"/api/boards")).json(),[]);
    const peerSession=await (await peer.request.get(admin+"/api/session")).json();
    for(const action of ["draft","publish"]){
      const denied=await peer.request.post(saveURL,{
        headers:{Origin:admin,"X-CSRF-Token":peerSession.csrf},
        data:{...publishJob,action,operation:crypto.randomUUID()}
      });
      assert.equal(denied.status(),404);
    }
    const ownerView=await owner.request.get(addr);
    assert.equal(ownerView.status(),200);
    const ownerState=await ownerView.json();
    assert.equal(ownerState.current.layout.notes,submission.notes);
    assert.ok(!JSON.stringify(ownerState).includes(privateNotes));
    await click("作者与战绩");
    assert.equal(await btn(desk,"作者攻略").getAttribute("aria-pressed"),"true");
    const received=desk.locator(".writer-row").filter({hasText:submission.title});
    await received.waitFor();
    assert.match(await received.innerText(),/试稿作者 · 已发布/);
    assert.match(await received.innerText(),/查看攻略/);
    assert.equal(await received.locator(".topic-units img").count(),prepared.pieces.length);
    await received.click();
    await owner.waitForURL(url=>url.searchParams.get("team")===submittedId);
    await click("攻略文案");
    assert.equal(await owner.getByLabel("本盘说明").inputValue(),submission.notes);
    await click("作者与战绩");await click("作者口令");
    await btn(codeRow,"换口令").click();
    const nextCode=await desk.getByLabel("新作者口令").inputValue();
    await click("收起");
    assert.equal((await contributor.request.get(addr)).status(),401);
    assert.equal((await signIn(contributor,personal)).status(),401);
    assert.equal((await signIn(contributor,nextCode)).status(),200);
    assert.equal((await (await contributor.request.get(addr)).json()).draft.layout.notes,privateNotes);
    await btn(codeRow,"停用").click();
    await codeRow.waitFor({state:"hidden"});
    assert.equal((await contributor.request.get(addr)).status(),401);
    assert.equal((await signIn(contributor,nextCode)).status(),401);
    assert.equal((await owner.request.get(addr)).status(),200);
    assert.equal((await peer.request.get(admin+"/api/boards")).status(),200);
    assert.deepEqual(await read(),authorFeed);
    assert.deepEqual(errors,[]);
    console.log("Author publication, guest readback, private revision, role isolation and revocation passed");
  }
  console.log("Guest data, search, history and isolation passed");
}catch(e){
  for(const [n,p] of [["owner",owner],["reader",reader]]){
    console.log(n,new URL(p.url()).pathname,(await p.locator("body").innerText()).slice(0,370));
    await shot(p,n+"-debug");
  }
  console.log("errors",errors.slice(0,6),"calls",calls.length);throw e;
}finally{await browser.close();await mf.dispose()}
