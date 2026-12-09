// Flo Next isolated staging Edge Function factory. All provider and database access is server-side.
// Use the project's built-in Data API server credential; no direct DB login/password or CA needed.
import { makeBetaHandlers } from "./hosted-beta.mjs";
import { makeStudioService, makeSupabaseAuthenticator } from "./studio-service.mjs";
import { makeSchoolTools } from "./school-tools.ts";
import { makeChatMedia } from "./chat-media-service.mjs";
import { makeModel } from "./model.mjs";
import { makeStageRpc } from "./stage-rpc.mjs";
const STAGE_REF="imtxvyqiahgrnfjdnbma";
const STAGE_URL="https://"+STAGE_REF+".supabase.co";
const CLIENT_ORIGIN="https://nr6ng89j9w-collab.github.io";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function createHostedBeta(){
 const env=name=>{const v=Deno.env.get(name);if(!v||!v.trim())throw Error("missing_stage_configuration:"+name);return v.trim();};
 const betaAccountId=env("FLO_NEXT_BETA_USER_ID"),workerKey=env("FLO_NEXT_WORKER_KEY");
 const stageRef=env("FLO_NEXT_STAGE_PROJECT_REF"),projectUrl=new URL(env("SUPABASE_URL"));
 if(stageRef!==STAGE_REF||projectUrl.href!==STAGE_URL+"/"||!UUID.test(betaAccountId))throw Error("invalid_stage_identity");
 if(new URL(env("FLO_NEXT_CLIENT_ORIGIN")).href!==CLIENT_ORIGIN+"/")throw Error("invalid_client_origin");
 if(!/^[A-Za-z0-9_-]{43,128}$/.test(workerKey))throw Error("invalid_worker_key");
 const verify=makeSupabaseAuthenticator({projectUrl:STAGE_URL,publishableKey:env("FLO_NEXT_PUBLISHABLE_KEY")});
 const authenticate=async token=>{
   const identity=await verify(token);return identity?.accountId===betaAccountId?identity:null;
 };
 const credentialFor=async accountId=>accountId===betaAccountId?
  {accountId,partnerId:env("FLO_NEXT_ARKETA_PARTNER_ID"),apiKey:env("FLO_NEXT_ARKETA_READ_KEY")}:null;
 const model=makeModel({apiKey:env("FLO_NEXT_OPENAI_KEY"),model:"gpt-6.2-sol"});
 const rpc=makeStageRpc({projectUrl:STAGE_URL,serviceKey:env("SUPABASE_SERVICE_ROLE_KEY")});
 // Read-only readiness: no personal data, no raw errors, no credentials in logs.
 if(typeof globalThis.EdgeRuntime?.waitUntil==="function"){
  globalThis.EdgeRuntime.waitUntil((async()=>{
   try{console.info("FLO_NEXT_API_PROBE "+(await rpc.ready()?"ok":"not_ready"))}
   catch{console.warn("FLO_NEXT_API_PROBE failed")}
  })());
 }
 let verified=false;
 const query=async(statement,params)=>{
   try{
     const result=await rpc.query(statement,params);
     if(!verified){verified=true;console.info("FLO_NEXT_API_QUERY ok")}
     return result;
   }catch(e){console.warn("FLO_NEXT_API_QUERY failed");throw e;}
 };
 // Consent gates and queue operations remain database-enforced. Push stays disabled in this beta.
 const service=makeStudioService({query,authenticate,credentialFor,model,media:makeChatMedia(STAGE_URL,env("SUPABASE_SERVICE_ROLE_KEY")),personal:makeSchoolTools(STAGE_URL,env("SUPABASE_SERVICE_ROLE_KEY")),sendNotification:async()=>({accepted:false})});
 return makeBetaHandlers({service,clientOrigin:CLIENT_ORIGIN,workerKey,
  waitUntil:promise=>globalThis.EdgeRuntime.waitUntil(promise)});
}
