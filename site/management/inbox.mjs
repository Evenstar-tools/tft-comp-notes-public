import { Problem } from "../pilot/storage.mjs";
import { cleanTopic, publicSentence } from "../domain/owner-topics.ts";
import { inboxSources } from "../domain/owner-inbox-sources.ts";
import { evidenceFor } from "./topic-sync.mjs";
import { prioritizeTopics } from "./topic-insights.mjs";

const stale = () => new Problem(409, "选题或草稿已更新，请重新打开核对。");
const columns = `t.uid,t.revision,t.build,t.updated,t.source,t.board,
  (SELECT MAX(e.stamp) FROM topic_evidence e WHERE e.uid=t.uid) AS observed,
  (SELECT CASE WHEN e.fresh=1 THEN '新发现' ELSE '补战绩' END FROM topic_evidence e
    WHERE e.uid=t.uid AND t.updated<=e.received ORDER BY e.stamp DESC,e.received DESC LIMIT 1) AS signal,
  json_extract(t.doc,'$.title') AS title,json_extract(t.doc,'$.status') AS status,
  CASE WHEN t.board IS NULL THEN NULL
    WHEN COALESCE(json_extract(f.body,'$.boards."'||t.board||'".version'),0)<=t.staged THEN '草稿'
    WHEN instr(json_extract(f.body,t.public_path),json_extract(t.doc,'$.text'))>0 THEN '已发布'
    ELSE '已改稿' END AS progress`;
const joined = " FROM owner_topics t LEFT JOIN feed f ON f.edition=t.edition WHERE t.edition=?";

// Only the latest receipt for each channel is needed. Avoid one API or
// database call per topic, and strip the evidence before returning the list.
const latest = channel => `(SELECT json_set(e.evidence,'$.stamp',e.stamp,'$.channel',e.channel)
  FROM topic_evidence e WHERE e.uid=t.uid AND e.channel='${channel}' AND t.board IS NULL
    AND json_extract(t.doc,'$.status')<>'搁置' ORDER BY e.stamp DESC LIMIT 1)`;
// Older imports may put the detection line after a long URL. Project only
// the marker and timestamp, never the full evidence into a list row.
const detection = expr => `substr(${expr},instr(${expr},'首次发现 '),40)`;
const observations = `,json_extract(t.doc,'$.target') AS target,
  json_extract(t.doc,'$.roster') AS unitList,
  (SELECT ${detection("json_extract(e.evidence,'$.proof')")} FROM topic_evidence e WHERE e.uid=t.uid
    AND e.channel IN ('trend','scout') AND instr(json_extract(e.evidence,'$.proof'),'首次发现 ')>0 ORDER BY e.stamp LIMIT 1) AS detection,
  json_extract(t.doc,'$.saved') AS saved,
  ${detection("json_extract(t.doc,'$.proof')")} AS initialProof,
  CASE WHEN json_extract(t.doc,'$.status')='补充变阵' THEN substr(json_extract(t.doc,'$.text'),1,72) END AS advice,${latest("scout")} AS lastScout,
  ${latest("exact")} AS lastExact,${latest("trend")} AS lastTrend`;

export async function topics(db, edition, uid, build, now=Date.now(), market) {
  if (uid) {
    const row = await db.prepare("SELECT "+columns+",t.doc"+joined+" AND t.uid=?").bind(edition,uid).first();
    if (!row) throw new Problem(404,"找不到选题。");
    const doc=JSON.parse(row.doc);
    const evidence=row.observed?await db.prepare("SELECT stamp,channel,evidence FROM topic_evidence WHERE uid=? ORDER BY stamp DESC,channel").bind(uid).all():null;
    return {...row,doc,auto:evidenceFor(evidence?.results??[],doc)};
  }
  const rows = await db.prepare("SELECT "+columns+(build?observations:"")+joined+" ORDER BY (signal='新发现') DESC,CASE WHEN signal IS NULL THEN t.updated ELSE observed END DESC,t.updated DESC,t.uid").bind(edition).all();
  return build ? prioritizeTopics(rows.results,build,now,market) : rows.results;
}

export async function saveTopic(db, config, input) {
  const {edition,build,names} = config;
  if (input.build !== build) throw new Problem(409,"版本已更新，请核对本批资料。");
  const batch = input.entries !== undefined;
  if (batch && (!Array.isArray(input.entries) || !input.entries.length || input.entries.length > 25 ||
      input.uid !== undefined || input.doc !== undefined)) throw new Problem(400,"请选择 1～25 条新选题。");
  let docs;
  try { docs = (batch ? input.entries : [input.doc]).map(d=>cleanTopic(d,names)); }
  catch(e) { throw new Problem(400,e.message); }
  const [doc] = docs;
  const now = Date.now();
  if (input.uid !== undefined) {
    if (typeof input.uid!=="string" || !Number.isSafeInteger(input.revision)) throw stale();
    const old = await topics(db,edition,input.uid);
    if (old.revision!==input.revision || old.build!==build || old.source!==doc.id) throw stale();
    if (old.board && (old.doc.text!==doc.text || old.doc.status!==doc.status))
      throw new Problem(409,"已生成攻略草稿，请在棋盘中修改玩家文案。");
    // Only an explicit change in the signed-in editor establishes who closed it.
    // Historic rows have no author. Never infer a reason from the analysis.
    if (doc.status==="搁置") {
      if (old.doc.status!=="搁置" && input.closeByOwner===true) doc.shelvedByOwner=true;
      else if (old.doc.shelvedByOwner) doc.shelvedByOwner=true;
    }
    const result = await db.prepare(`UPDATE owner_topics SET doc=?,revision=revision+1,updated=?
      WHERE edition=? AND uid=? AND revision=?`).bind(JSON.stringify(doc),now,edition,input.uid,input.revision).run();
    if (!result.meta.changes) throw stale();
    return {uid:input.uid};
  }
  // A repeated import may contain an older version of a hand-edited topic.
  if (!batch && input.closeByOwner===true && doc.status==="搁置") doc.shelvedByOwner=true;
  const ids = docs.map(()=>crypto.randomUUID());
  const insert = db.prepare(`INSERT INTO owner_topics(uid,edition,build,source,revision,updated,doc)
    VALUES(?,?,?,?,1,?,?) ON CONFLICT(edition,build,source) DO NOTHING`);
  const result = await db.batch(docs.map((row,i)=>insert.bind(ids[i],edition,build,row.id,now-i,JSON.stringify(row))));
  const first = result.findIndex(r=>r.meta.changes);
  if (first>=0) return {uid:ids[first],count:result.filter(r=>r.meta.changes).length};
  const old = await db.prepare("SELECT uid FROM owner_topics WHERE edition=? AND build=? AND source=?")
    .bind(edition,build,doc.id).first();
  return {uid:old.uid,duplicate:true,count:0};
}

// Fetch only the two published files on the public repository's main branch.
// The request never contains topic contents, links, cookies or search input.
export async function discoveries(config, get = fetch) {
  const sources = await Promise.allSettled(["lineup-discoveries","comp-trends"].map(async name => {
    const url = "https://raw.githubusercontent.com/Evenstar-tools/tft-comp-notes-public/main/site/data/"+name+".json";
    const response = await get(url, { redirect:"manual",signal:AbortSignal.timeout(4500) });
    if (name==="lineup-discoveries" && response.status===404) return [];
    if (!response.ok) throw Error();
    return inboxSources(await response.json(),config);
  }));
  const items = sources.flatMap(s=>s.status==="fulfilled"?s.value:[]);
  const partial = sources.some(s=>s.status==="rejected");
  if (partial && !items.length) throw new Problem(503,"本批线索暂时读不到，可重试或导入本机早报。");
  return {build:config.build,items,partial};
}

// The editor commits a private link in the same D1 transaction as its new
// draft. The public release is still exclusively assembled by manageSave.
export async function transfer(db, config, ref, mode) {
  if (!ref || typeof ref.uid!=="string" || !Number.isSafeInteger(ref.revision) || typeof ref.field!=="string")
    throw stale();
  const row = await topics(db,config.edition,ref.uid);
  if (row.revision!==ref.revision || row.build!==config.build || row.board) throw stale();
  if (row.doc.status!==mode) throw new Problem(400,"请先确认选题的处理方式。");
  let text;
  try { text=publicSentence(row.doc); } catch(e) { throw new Problem(400,e.message); }
  const params=[ref.uid,ref.revision];
  return {
    doc:row.doc,text,field:ref.field,params,
    guard:" AND EXISTS (SELECT 1 FROM owner_topics WHERE uid=? AND revision=? AND board IS NULL)",
    bind(board,rev,check,args) {
      const root='$.boards."'+board.id+'"';
      const path=ref.field==="notes" ? root+".layout.notes" :
        board.created ? root+'.created.copy."'+ref.field+'"' :
          '$.stories."'+board.section+'".changes."'+ref.field+'"[1]';
      return db.prepare(`UPDATE owner_topics SET board=?,staged=?,public_path=?,from_revision=revision,revision=revision+1,updated=?
        WHERE uid=? AND revision=? AND board IS NULL AND `+check)
        .bind(board.id,rev,path,Date.now(),...params,...args);
    }
  };
}
