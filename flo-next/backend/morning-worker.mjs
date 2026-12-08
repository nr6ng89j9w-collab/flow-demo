import * as core from "./controller.mjs";
import {makeReadAdapters} from "./adapters.mjs";
import {makeArketaStudioTransport} from "./arketa-studio.mjs";
import {makeModel} from "./model.mjs";
import {makePreparationReader} from "./preparation-adapters.mjs";
import {makePreparationWorker} from "./preparation-worker.mjs";

const project="https://imtxvyqiahgrnfjdnbma.supabase.co";
function env(name){const value=Deno.env.get(name);if(!value)throw Error("missing_configuration");return value}
async function tick(){
 const accountId=env("FLO_NEXT_BETA_USER_ID");
 const service=env("SUPABASE_SERVICE_ROLE_KEY");
 const headers={apikey:service,"Content-Type":"application/json"};
 if(!service.startsWith("sb_secret_"))headers.Authorization="Bearer "+service;
 async function rpc(action,key={},body=null){
  if(key.accountId&&key.accountId!==accountId)throw Error("invalid_account");
  const r=await fetch(project+"/rest/v1/rpc/flo_next_morning_work",{method:"POST",redirect:"error",headers,signal:AbortSignal.timeout(8000),
   body:JSON.stringify({p_account:accountId,p_action:action,p_job:key.jobId??null,p_lease:key.leaseId??null,p_body:body})});
  if(!r.ok)throw Error("storage_unavailable");return r.json();
 }
 const store={scan:()=>rpc("scan"),lease:k=>rpc("lease",k),authorize:k=>rpc("authorize",k),memory:k=>rpc("memory",k),
  finish:k=>rpc("finish",k,k.result),release:k=>rpc("release",k,{retry:k.retry})};
 const credentialFor=async id=>id===accountId?{accountId,partnerId:env("FLO_NEXT_ARKETA_PARTNER_ID"),apiKey:env("FLO_NEXT_ARKETA_READ_KEY")}:null;
 const read=makePreparationReader({store,credentialFor,makeArketaStudioTransport,makeReadAdapters});
 const model=makeModel({apiKey:env("FLO_NEXT_OPENAI_KEY"),model:"gpt-6.2-sol"});
 return makePreparationWorker({core,store,model,read}).tick(1);
}
Deno.serve(async req=>{
 if(req.method!=="POST"||req.headers.has("origin")||Deno.env.get("SUPABASE_URL")?.replace(/\/$/,"")!==project)return new Response(null,{status:403});
 const key=env("FLO_NEXT_REMINDER_WORKER_KEY");
 const supplied=req.headers.get("x-flo-reminder-worker-key")||"";
 if(key.length<32||key.length!==supplied.length)return new Response(null,{status:401});
 let diff=0;for(let i=0;i<key.length;i++)diff|=key.charCodeAt(i)^supplied.charCodeAt(i);
 if(diff!==0)return new Response(null,{status:401});
 try{const result=await tick();return Response.json({states:result.map(r=>r.state)});}
 catch{return new Response(null,{status:503});}
});
