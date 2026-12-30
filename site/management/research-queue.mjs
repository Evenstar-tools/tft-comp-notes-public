// Authenticated read only. The authored seed and draft edits can differ from the live board.
import { checkedSheet } from "../domain/pilot-content.ts";
import { traitCounts, usedPopulation } from "../domain/team.ts";
import { fixedBoardPlacementDetail } from "../domain/guide-placement.ts";
import { guideFamilyMinGames } from "../domain/guide-family-stats.ts";
import { createdSampleStatus } from "./created-sample.mjs";
import { queryFor } from "./sample.mjs";

// Keep the release, latest non-draft revision and collector job in one SQLite snapshot.
// Never read the seed sheet, manuscript, private titles, editor, operation or draft revision.
const sql = `WITH authoredBoards AS (
  SELECT id, section, edition, created, edition || '/' || section || '/' || id || '/late' AS scope
  FROM authored WHERE edition=?
), live AS (
  SELECT b.key AS id, b.value AS board FROM feed f, json_each(f.body,'$.boards') b
  WHERE f.edition=? AND b.type='object'
)
SELECT a.id, a.scope, a.section, e.rev, e.created AS publishedAt,
  json_extract(l.board,'$.version') AS version, json_extract(l.board,'$.scope') AS liveScope,
  json_extract(l.board,'$.section') AS liveSection, json_type(l.board,'$.created') AS authoredType,
  json_extract(l.board,'$.title') AS title, json_extract(l.board,'$.name') AS name,
  json_extract(l.board,'$.build') AS build, json_extract(l.board,'$.signature') AS signature,
  json_extract(l.board,'$.layout.pieces') AS pieces, json_extract(l.board,'$.layout.conditions') AS conditions,
  json_extract(l.board,'$.sample') AS sample, j.rev AS jobRev, j.query AS jobQuery, j.failed AS failed
FROM authoredBoards a
LEFT JOIN live l ON l.id=a.id
LEFT JOIN edits e ON e.scope=a.scope AND e.rev=(
  SELECT max(rev) FROM edits WHERE scope=a.scope AND action<>'draft')
LEFT JOIN collection j ON j.id=a.id AND j.edition=a.edition
ORDER BY a.created DESC, a.id`;

function publicConditions(layout, config) {
  const required=new Set();
  function add(unitId,itemId) {
    const item=config.itemNames?.[itemId] ?? itemId;
    required.add((config.names[unitId]??unitId)+"携带"+item);
  }
  for (const c of layout.conditions) if (c.kind==="required") add(c.recipientId,c.itemId);
  for (const p of layout.pieces) for (const id of p.items)
    if (["emblem","team-size"].includes(config.catalog.items[id])) add(p.unitId,id);
  return [...required];
}

function inspection(row, config) {
  const {edition,build,meta,catalog,names,researchTraits:traits}=config;
  const result={id:row.id,title:"未发布攻略",name:"",status:"unpublished",version:0,
    games:null,mean:null,top4Rate:null,winRate:null,level:null,roster:[],traits:[],conditions:[],
    patch:null,build:null,sampledAt:null,publishedAt:null};
  if (!row.rev) return result;
  const stop=status=>({...result,status});
  Object.assign(result,{version:row.rev,publishedAt:row.publishedAt,title:"待核攻略"});
  if (!row.liveScope) return stop("unavailable");
  if (row.version!==row.rev || row.liveScope!==row.scope || row.liveSection!==row.section ||
      row.authoredType!=="object") return stop("stale");
  Object.assign(result,{title:row.title,name:row.name,build:row.build});
  if (row.build!==build) return stop("stale");
  if (!meta?.patch || !meta.ids || !meta.itemIds) return stop("unavailable");
  if (meta.patch.seasonId!==edition || meta.patch.build!==build) return stop("stale");
  result.patch=meta.patch.label;
  try {
    const raw={pieces:JSON.parse(row.pieces),conditions:JSON.parse(row.conditions),notes:"",copy:{}};
    const layout=checkedSheet(raw,raw,catalog);
    const query=queryFor({edition,build,team:{},shared:[],catalog},layout,meta);
    if (query.signature!==row.signature) return stop("stale");
    result.level=usedPopulation(layout.pieces);
    result.roster=layout.pieces.map(p=>names[p.unitId]??p.unitId);
    result.conditions=publicConditions(layout,config);
    if (traits) result.traits=traitCounts(layout.pieces,traits.units,traits.traits,traits.items)
      .filter(t=>t.active).map(t=>t.level+t.name);

    const sample=JSON.parse(row.sample);
    if (sample && (sample.build!==build || sample.patch!==result.patch ||
        sample.at<Date.parse(meta.patch.effectiveAt) || sample.at>Date.now())) return stop("stale");
    if (row.jobRev!==null) {
      const job=JSON.parse(row.jobQuery);
      if (row.jobRev!==row.version || job.signature!==query.signature || job.params!==query.params ||
          job.build!==build || job.patch!==result.patch || job.flex!==query.flex ||
          JSON.stringify(job.fixed)!==JSON.stringify(query.fixed)) return stop("stale");
    }
    const {state,games}=createdSampleStatus({sample,job:row.jobRev===null?null:{failed:row.failed},build});
    if (games===null) return stop(state);
    Object.assign(result,{games,sampledAt:sample.at});
    if (state==="empty") return stop("empty");
    const detail=fixedBoardPlacementDetail({url:"https://www.metatft.com/explorer?tab=comps",
      games,placementCounts:sample.counts});
    return {...result,status:games<guideFamilyMinGames?"low":"ready",mean:detail.mean??null,
      top4Rate:detail.topFourRate??null,winRate:detail.winRate??null};
  } catch {
    // An invalid release or unreadable job is not a measured zero. Don't expose parser errors.
    return stop("unavailable");
  }
}

export async function researchQueue(db,config) {
  const {results}=await db.prepare(sql).bind(config.edition,config.edition).all();
  return results.map(r=>inspection(r,config));
}
