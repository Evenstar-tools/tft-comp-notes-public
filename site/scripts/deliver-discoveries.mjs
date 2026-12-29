import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const destination="https://admin.tftnotes.com/api/inbox/daily";
const sample=s=>s&&({games:s.games,mean:s.mean,top4:s.top4,url:s.url});

// Only forward the fields used for a candidate and its public match evidence.
// No history, unrelated players, item logs or arbitrary local report fields.
export function candidateBatch({build,patch,scope,asOf,results}) {
  if(!Array.isArray(results)||!results.length||results.length>10)throw Error("缺少复核结果");
  const {queue,patch:base,b_patch,days,rank}=scope;
  return {build,patch,asOf,scope:{queue,patch:base,b_patch,days,rank},results:results.map(({
    id,name,level,kind,roster,change,out,into,guideUrl,stats,verdict,note,firstSeen,firstDetected,source,examples,
    games,lobbies,playerCount,truncated,regions,
  })=>({id,name,level,kind,roster,change,out,into,guideUrl,verdict,note,firstSeen,firstDetected,source,
    ...(regions&&{games,lobbies,playerCount,truncated,regions:regions.map(({region,games,lobbies,playerCount})=>
      ({region,games,lobbies,playerCount}))}),
    stats:{variant:sample(stats.variant),original:sample(stats.original),core:sample(stats.core)},
    examples:examples.map(({name,rank,placement,at,matchId,url,units})=>({
      name,rank,placement,at,matchId,url,units:units.map(({id,name})=>({id,name})),
    }))}))};
}

export async function deliver(core,file,send=fetch,pause=delay) {
  const body=JSON.stringify(candidateBatch(JSON.parse(await readFile(file,"utf8"))));
  if(Buffer.byteLength(body)>384000)throw Error("选题批次超限");
  for(let attempt=0;attempt<4;attempt++){
    if(attempt)await pause([0,3000,12000,45000][attempt]);
    let status;
    try{
      const token=await core.getIDToken(destination);
      const response=await send(destination,{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
        body,headers:{"Content-Type":"application/json",Authorization:"Bearer "+token}});
      status=response.status;
      await response.body?.cancel();
    }catch{/* Never print request objects, tokens, player links or response text. */}
    if(status===204)return;
    if(status&&status<500&&![408,429].includes(status))throw Error("管理站未接收本批选题 HTTP "+status);
  }
  throw Error("暂未收到站主选题箱回执，请核对任务并重试");
}
