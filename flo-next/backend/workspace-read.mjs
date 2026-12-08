import {makeArketaStudioTransport} from "./arketa-studio.mjs";
import {makeStageRpc} from "./stage-rpc.mjs";

import {readFinancials} from "./studio-financials.ts";


import {teachingWeek,validWeek} from "./teaching-week.mjs";

import {directIcloud} from "./icloud-direct.ts";

const origin = "https://nr6ng89j9w-collab.github.io";
const headers = {"Access-Control-Allow-Origin":origin, "Access-Control-Allow-Methods":"POST, OPTIONS",
 "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info", "Vary":"Origin",
 "Cache-Control":"no-store", "Content-Type":"application/json"};
const respond = (status,body) => new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req => {
 if(req.headers.get("Origin") && req.headers.get("Origin")!==origin)return respond(403,{});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return respond(405,{});
 try {
  const body=await req.json();
  const weekly=["personal_week","teaching_week"].includes(body?.action);
  if(weekly&&(!validWeek(body.week)||Object.keys(body).length!==2))return respond(400,{});
  const link=body?.action==="link_personal"&&typeof body.proof==="string"&&body.proof.length<=8192&&Object.keys(body).length===2;
  const direct=body?.action==="icloud_connect"&&Object.keys(body).length===4;
  if(!direct&&!link&&!weekly&&(!body||Object.keys(body).length!==1||!["schedule","access","financials","classpass","unlink_personal","icloud_status","icloud_disconnect","school_enable","school_disable"].includes(body.action)))return respond(400,{});
  const env=name=>Deno.env.get(name);
  const projectUrl=new URL(env("SUPABASE_URL")).origin, accountId=env("FLO_NEXT_BETA_USER_ID");
  if(projectUrl!=="https://imtxvyqiahgrnfjdnbma.supabase.co"||!accountId)throw Error();
  const token=req.headers.get("Authorization");
  if(!token?.startsWith("Bearer "))return respond(401,{});
  const user=await fetch(projectUrl+"/auth/v1/user",{headers:{apikey:env("FLO_NEXT_PUBLISHABLE_KEY"),Authorization:token},redirect:"error"});
  if(!user.ok||(await user.json()).id!==accountId)return respond(403,{});
  const {query}=makeStageRpc({projectUrl,serviceKey:env("SUPABASE_SERVICE_ROLE_KEY")});
  async function authorize(){
   const {rows}=await query("select flo_next_stage.read_gate($1::uuid) as value",[accountId]);
   const gate=rows[0]?.value;
   return gate?.accountId===accountId&&gate.enabled===true&&gate.sources?.studio===true;
  }
  if(!await authorize())return respond(403,{});
  if(body.action==="access")return respond(200,{localPayroll:true});
  const credential={accountId,partnerId:env("FLO_NEXT_ARKETA_PARTNER_ID"),apiKey:env("FLO_NEXT_ARKETA_READ_KEY")};
  if(direct||["icloud_status","icloud_disconnect","school_enable","school_disable","personal_week"].includes(body.action)){
   const data=await directIcloud(body,accountId,projectUrl,authorize);
   if(!await authorize())return respond(403,{});
   if(data!==null)return respond(data.error?422:200,data);
  }
  if(link||body.action==="personal_week"||body.action==="unlink_personal"){
   const request=link?{action:"link",proof:body.proof}:body.action==="unlink_personal"?{action:"unlink"}:{action:"read",week:body.week};
   const bridge=await fetch("https://smogvhihlxcdnmhbttqx.supabase.co/functions/v1/flo-personal-link",{method:"POST",headers:{Authorization:"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNtb2d2aGlobHhjZG5taGJ0dHF4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1NTQ3MTgsImV4cCI6MjExMjEzMDcxOH0.zjBec-zOosErhuhkyL8OL3MRmNnt1ODuwzrSxAKcdNA","X-Flo-Next-Authorization":token,"Content-Type":"application/json"},body:JSON.stringify(request),redirect:"error",signal:AbortSignal.timeout(30000)});
   const data=await bridge.json();
   if(!await authorize())return respond(403,{});
   return respond(bridge.status===401?403:bridge.status,data);
  }
  if(weekly){
   const report=await teachingWeek(credential,body.week);
   if(!await authorize())return respond(403,{});
   return respond(200,report);
  }
  if(body.action==="financials"){
   const report=await readFinancials(credential.apiKey);
   if(!await authorize())return respond(403,{});
   return respond(200,{report});
  }
  if(body.action==="classpass"){
   const key=env("SUPABASE_SERVICE_ROLE_KEY");
   const auth=key.startsWith("sb_secret_")?{}:{Authorization:"Bearer "+key};
   const result=await fetch(projectUrl+"/rest/v1/rpc/flo_next_latest_classpass",{method:"POST",headers:{apikey:key,...auth,"Content-Type":"application/json"},body:JSON.stringify({p_account:accountId}),redirect:"error",signal:AbortSignal.timeout(8000)});
   if(!result.ok)throw Error();
   const report=await result.json();
   if(!await authorize())return respond(403,{});
   return respond(200,{report});
  }
  const transport=makeArketaStudioTransport({accountId,credential,authorize});
  const snapshot=await transport.connection("studio_promotion_snapshot");
  if(!snapshot.schedule)return respond(503,{});
  return respond(200,{schedule:snapshot.schedule,checkedAt:snapshot.checked_at});
 }catch{return respond(503,{});}
});
