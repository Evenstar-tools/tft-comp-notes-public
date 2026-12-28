import { createRemoteJWKSet, jwtVerify } from "jose";
import { Problem } from "../pilot/storage.mjs";

const issuer="https://token.actions.githubusercontent.com";
const keys=createRemoteJWKSet(new URL(issuer+"/.well-known/jwks"),{timeoutDuration:5000});
const repository="Evenstar-tools/tft-comp-notes-public";
const audience="https://admin.tftnotes.com/api/inbox/daily";

// A GitHub-hosted main-branch job can only deliver observations here. This
// credential is never accepted by the owner login, draft or release routes.
export async function requireDailyJob(req,jwks=keys){
  const deny=()=>new Problem(401,"仅接受正式日更任务。");
  const auth=req.headers.get("authorization")??"";
  if(req.method!=="POST"||req.headers.has("cookie")||req.headers.has("origin")||
      auth.length>16000||!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth))throw deny();
  let claims;
  try{
    ({payload:claims}=await jwtVerify(auth.slice(7),jwks,{
      issuer,audience,algorithms:["RS256"],maxTokenAge:"5 min",clockTolerance:5,requiredClaims:["exp","iat"],
    }));
  }catch(e){
    if(e instanceof TypeError||e.code==="ERR_JWKS_TIMEOUT"||e.code==="ERR_JWKS_NO_MATCHING_KEY")
      throw new Problem(503,"日更身份服务暂不可用。");
    throw deny();
  }
  if(claims.repository!==repository||claims.repository_id!=="1468302301"||claims.repository_owner_id!=="49921700"||
    claims.ref!=="refs/heads/main"||claims.event_name!=="workflow_dispatch"||claims.runner_environment!=="github-hosted"||
    claims.workflow_ref!==repository+"/.github/workflows/data-refresh.yml@refs/heads/main"||
    (claims.job_workflow_ref&&claims.job_workflow_ref!==claims.workflow_ref))throw deny();
}
