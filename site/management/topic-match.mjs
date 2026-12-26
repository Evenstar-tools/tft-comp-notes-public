// Public match evidence for retained boards that have left the daily shortlist.
// Check the player's own tier and the exact seat, never infer it from lobby rank.
async function lookup(url,get){
  const res=await get(url,{redirect:"manual",signal:AbortSignal.timeout(8000),headers:{Accept:"application/json"}});
  if(!res.ok||Number(res.headers.get("content-length"))>8000000)throw Error("match lookup unavailable");
  return res.json();
}
const tiers={CHALLENGER:"王者",GRANDMASTER:"宗师"};
const timeLabel=ms=>new Date(ms+8*3600000).toISOString().slice(0,16).replace("T"," ");
const lineup=parts=>parts.map(([id,stars])=>id+"_"+stars).sort().join("&");

export async function latestMatch(query,get,now,skip){
  const q=new URLSearchParams(query.params);
  q.set("rank",Object.keys(tiers).join(","));
  const set="TFTSet"+q.get("patch").split(".")[0];
  const rows=await lookup("https://api-hc.metatft.com/tft-explorer-api/recent_matches?"+q,get);
  if(rows.filter_adjustment||!Array.isArray(rows.data))throw Error("unexpected scope");
  const seen=new Set(skip);
  const games=rows.data.filter(g=>
    g.set===set&&String(g.queue)==="1100"&&g.patch===q.get("patch")&&g.b_patch_version===q.get("b_patch")&&
    Number.isSafeInteger(g.__time)&&g.__time<=now&&now-g.__time<2*86400000&&String(g.level)===q.get("level")&&
    Number.isInteger(g.placement)&&g.placement>=1&&g.placement<=8&&
    /^[A-Z0-9]+_\d+$/.test(g.match_id)&&g.match_id.startsWith(g.server+"_")&&!seen.has(g.match_id)&&
    /^(CHALLENGER|GRANDMASTER) /.test(g.summoner_rating)&&/^[^#<>\r\n]{1,48}#[^#<>\s]{1,12}$/.test(g.riot_id)&&
    Array.isArray(g.unit_tier_numitems)&&g.unit_tier_numitems.map(s=>s.replace(/_\d+_\d+$/,"")).sort().join("&")===query.fixed.join("&")
  ).sort((a,b)=>b.__time-a.__time);
  // At most one public profile/detail pair per board and day; no outcome cherry-picking.
  const g=games[0];
  if(!g)return "";
  const [name,tag]=g.riot_id.split("#").map(encodeURIComponent);
  if([name,tag].some(s=>s==="."||s===".."))return "";
  const region=g.server.toLowerCase();
  const profile=await lookup("https://api.metatft.com/public/profile/lookup_by_riotid/"+region+"/"+name+"/"+tag+
    "?source=full_profile&tft_set="+set,get);
  if(profile.summoner?.is_profile_hidden!==false||!Array.isArray(profile.matches))return "";
  const game=profile.matches.find(m=>m.riot_match_id===g.match_id&&m.queue_id===1100&&
    m.match_timestamp===g.__time&&m.placement===g.placement);
  if(game?.summary?.player_rating!==g.summoner_rating)return "";
  const match=await lookup("https://matches3.metatft.com/"+g.match_id+".json",get);
  const {info}=match;
  if(match.metadata?.match_id!==g.match_id||info?.queue_id!==1100||info.tft_set_core_name!==set||
    !Array.isArray(info.participants)||info.participants.map(p=>p.placement).sort().join()!=="1,2,3,4,5,6,7,8")return "";
  const me=info.participants.find(p=>p.placement===g.placement);
  const parts=g.unit_tier_numitems.map(s=>s.match(/^(.+)_(\d+)_\d+$/)?.slice(1));
  if(!me||me.riotIdGameName+"#"+me.riotIdTagline!==g.riot_id||String(me.level)!==q.get("level")||
     parts.some(v=>!v)||lineup(me.units.map(u=>[u.character_id,u.tier]))!==lineup(parts))return "";
  const [tier,,...score]=g.summoner_rating.split(/\s+/);
  const link="https://www.metatft.com/player/"+region+"/"+name+"-"+tag+"?match="+g.match_id;
  return [g.riot_id,tiers[tier],...score,"第"+g.placement+"名",timeLabel(g.__time),link].join(" ");
}
