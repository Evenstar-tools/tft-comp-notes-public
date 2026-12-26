// Browser tests only. One ephemeral signing key per isolated Miniflare instance.
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import assert from "node:assert/strict";

export async function dailyFixture(){
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const kid="offline";
  const jwks={keys:[{...await exportJWK(publicKey),kid,alg:"RS256",use:"sig"}]};
  const issuer="https://token.actions.githubusercontent.com";
  const repository="Evenstar-tools/tft-comp-notes-public";
  const sign=(overrides={})=>new SignJWT({
    repository,repository_id:"1468302301",repository_owner_id:"49921700",ref:"refs/heads/main",
    workflow_ref:repository+"/.github/workflows/data-refresh.yml@refs/heads/main",
    event_name:"workflow_dispatch",runner_environment:"github-hosted",...overrides
  }).setProtectedHeader({alg:"RS256",kid}).setIssuedAt().setExpirationTime("3m")
    .setIssuer(issuer).setAudience("https://admin.tftnotes.com/api/inbox/daily").sign(privateKey);
  return {jwks,sign};
}

export async function testDelivery(admin,fixture,patch,names,roster,owner){
  const url=admin+"/api/inbox/daily";
  const scope={queue:"1100",patch:patch.metaTftPatch.patch,b_patch:patch.metaTftPatch.bPatch??"",
    days:String(patch.patchWindowDays),rank:[patch.tierFilter].flat().sort().join(",")};
  const sample=exact=>({games:14,url:"https://www.metatft.com/explorer?"+new URLSearchParams(scope)+
    (exact?"&tab=comps&level="+roster.length:"&tab=units")});
  const report=(asOf,matchId)=>({scope,patch:patch.label,build:patch.build,asOf,results:[
    {id:[...roster].sort().join("."),name:"日更新阵",kind:"new",roster:roster.map(i=>names[i]),level:roster.length,
      firstSeen:asOf,firstDetected:asOf,stats:{variant:sample(true),core:sample(false)},
      examples:[{rank:"宗师",name:"实测候选",placement:1,at:asOf,matchId,
        url:"https://www.metatft.com/player/test/Offline-TEST?match="+matchId,units:roster.map(id=>({id,name:names[id]}))}]}]});
  const current=new Date(Date.now()-60000).toISOString();
  const data=report(current,"TEST_901"),job=await fixture.sign();
  const post=async(token,payload=data)=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json",
    authorization:"Bearer "+token},body:JSON.stringify(payload),redirect:"error"});
  assert.equal((await post("invalid")).status,401);
  for(const claims of [{ref:"refs/heads/test"},{repository_id:"0"},{event_name:"pull_request"},{workflow_ref:"other"}]){
    assert.equal((await post(await fixture.sign(claims))).status,401);
  }
  assert.equal((await fetch(admin+"/api/inbox",{headers:{authorization:"Bearer "+job}})).status,401);
  assert.equal((await post(job,{...data,build:"yesterday"})).status,400);
  for(let i=0;i<2;i++){
    const res=await post(job);
    assert.equal(res.status,204);
    assert.equal(await res.text(),"");
  }
  await owner.goto(admin+"/#topics");
  await owner.locator(".topic-menu button").filter({hasText:"日更新阵"}).click();
  const field=owner.getByLabel("站主备注");
  await field.fill("编辑中不许替换");
  const next=report(new Date().toISOString(),"TEST_902");
  assert.equal((await post(job,next)).status,204);
  await owner.getByRole("button",{name:"保存选题",exact:true}).click();
  await owner.getByText("已存入选题箱",{exact:true}).waitFor();
  assert.equal(await field.inputValue(),"编辑中不许替换");
  assert.equal(await owner.locator(".topic-auto a[href*='match=TEST_']").count(),2);
  assert.equal(await owner.locator(".topic-menu button").filter({hasText:"日更新阵"}).count(),1);
}
