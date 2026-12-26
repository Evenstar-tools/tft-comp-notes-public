import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { candidateBatch, deliver } from "../scripts/deliver-discoveries.mjs";

const file=new URL("../data/lineup-discoveries.json",import.meta.url);
const source=JSON.parse(await readFile(file,"utf8"));

test("daily review forwards only the validated selection and its own player evidence",()=>{
  const copy=structuredClone(source);
  copy.scope.debug=copy.results[0].stats.variant.raw=copy.results[0].text="never export";
  const batch=candidateBatch(copy);
  assert.equal(batch.results.length,source.results.length);
  assert.equal(batch.results[0].examples[0].url,source.results[0].examples[0].url);
  assert.equal(batch.results[0].examples[0].units.length,source.results[0].level);
  assert.doesNotMatch(JSON.stringify(batch),/never export|"(history|lobby|items|raw|coverage|proof|publish)":/);
  assert.throws(()=>candidateBatch({...copy,results:[]}));
});

test("private handoff uses the management audience and bounded retries without exposing the response",async()=>{
  let calls=0;
  const delays=[],bodies=new Set();
  const endpoint="https://admin.tftnotes.com/api/inbox/daily";
  const core={getIDToken:async aud=>{assert.equal(aud,endpoint);return "job-"+(++calls)}};
  await deliver(core,file,async (url,options)=>{
    assert.equal(url,endpoint);
    assert.equal(options.method,"POST");
    assert.equal(options.headers.Authorization,"Bearer job-"+calls);
    assert.equal(options.redirect,"error");
    bodies.add(options.body);
    if(calls===1)throw Error("unavailable");
    return new Response(null,{status:calls===2?429:calls===3?503:204});
  },async ms=>delays.push(ms));
  assert.equal(calls,4);
  assert.deepEqual(delays,[3000,12000,45000]);
  assert.equal(bodies.size,1);
  await assert.rejects(deliver(core,file,async()=>new Response("private",{status:401})),e=>
    e.message.endsWith("HTTP 401")&&!e.message.includes("private"));
  assert.equal(calls,5);
});

test("only a completed regular daily refresh hands over the private shortlist",async()=>{
  const workflow=await readFile(new URL("../../.github/workflows/data-refresh.yml",import.meta.url),"utf8");
  const job=workflow.split("\n  scout-lineups:")[1];
  for(const condition of ["needs.refresh.result == 'success'","needs.refresh.outputs.collected == 'true'",
      "needs.refresh.outputs.profile == 'daily'","!needs.refresh.outputs.launch","inputs.dry_run != true",
      "github.ref == 'refs/heads/main'","!github.event.repository.fork","id-token: write","deliver(core,"])
    assert.ok(job.includes(condition),condition);
  assert.doesNotMatch(job,/upload-artifact|--summary|contents: write/);
});
