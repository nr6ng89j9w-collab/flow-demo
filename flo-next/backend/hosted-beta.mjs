// Server-only HTTP boundary for the first hosted Flo Next studio beta.
// Use the same studio service for web submissions and the private recovery worker.
// No production deployment; no public credential, permissions or account selection.
const PRODUCTION_REF="smogvhihlxcdnmhbttqx";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TURN=/^[A-Za-z0-9_-]{1,100}$/;
const REF=/^[a-z0-9]{20}$/;
const METHODS="POST, OPTIONS";
const AUTH_HEADERS="authorization, apikey, content-type, x-client-info";
const statusFor=e=>{
 const code=e?.message;
 if(code==="not_authorized"||code==="background_not_authorized"||code==="memory_not_authorized")return [403,"This beta account is not authorized."];
 if(["invalid_request","invalid_history","invalid_turn","invalid_turn_key","invalid_json","body_too_large","unsupported_route","background_not_allowed","invalid_memory_request"].includes(code))return [400,"That request could not be accepted."];
 if(["memory_context_changed","memory_note_conflict","memory_limit"].includes(code))return [409,"Memory changed or its limit was reached. Refresh saved notes."];
 if(code==="invalid_media"||code==="media_missing"||code==="media_expired")return [400,"That attachment is unavailable. Please attach it again."];
 if(code==="media_conflict")return [409,"The saved attachments differ from this request."];
 if(code==="history_unavailable")return [409,"Earlier conversation is no longer available. Send your question again."];
 if(code==="retention_limit")return [409,"You’ve reached the beta limit of 96 requests in 24 hours. Try again as older requests expire."];
 if(code==="active_limit")return [409,"Two requests are still running. Try again when one finishes."];
 if(code==="turn_conflict")return [409,"That request ID was already used. Send your question again."];
 return [503,"Flo is temporarily unavailable. Your existing app is unaffected."];
};
const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function json(value,status=200,headers={}){
 return new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...headers}});
}
async function boundedJson(req,limit=24000){
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")||""))throw Error("invalid_json");
 const len=req.headers.get("content-length");
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>limit))throw Error("body_too_large");
 const stream=req.body?.getReader();
 if(!stream)throw Error("invalid_json");
 const decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,raw="";
 try{
  while(true){const {value,done}=await stream.read();if(done)break;bytes+=value.byteLength;if(bytes>limit){await stream.cancel();throw Error("body_too_large");}raw+=decoder.decode(value,{stream:true});}
  raw+=decoder.decode();return JSON.parse(raw);
 }catch(e){if(e?.message==="body_too_large")throw e;throw Error("invalid_json");}finally{stream.releaseLock();}
}
function bearer(req){
 const m=/^Bearer ([^\s]{1,8192})$/i.exec(req.headers.get("authorization")||"");return m?m[1]:null;
}
async function equalSecret(a,b){
 if(typeof a!=="string"||typeof b!=="string"||a.length<43||a.length>256||b.length<43||b.length>256)return false;
 const enc=new TextEncoder(),hash=async x=>new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(x)));
 const [aa,bb]=await Promise.all([hash(a),hash(b)]);let diff=0;for(let i=0;i<aa.length;i++)diff|=aa[i]^bb[i];return diff===0;
}
export function validateStageConfig({stageRef,projectUrl,dbUrl,betaAccountId,clientOrigin,workerKey}){
 // Hard fail if any connection points at the current production project.
 if(!REF.test(stageRef??"")||stageRef===PRODUCTION_REF||!UUID.test(betaAccountId??""))throw Error("invalid_stage_identity");
 const api=new URL(projectUrl),db=new URL(dbUrl),origin=new URL(clientOrigin);
 if(api.href!=="https://"+stageRef+".supabase.co/"||db.protocol!=="postgresql:"||db.pathname!=="/postgres"||db.search||db.hash)throw Error("invalid_stage_connection");
 const direct=db.hostname==="db."+stageRef+".supabase.co"&&decodeURIComponent(db.username)==="flo_next_stage_login"&&(!db.port||db.port==="5432");
 const pool=db.hostname.endsWith(".pooler.supabase.com")&&decodeURIComponent(db.username)==="flo_next_stage_login."+stageRef&&["5432","6543"].includes(db.port);
 if((!direct&&!pool)||!db.password||db.href.includes(PRODUCTION_REF))throw Error("invalid_stage_database");
 if(origin.protocol!=="https:"||origin.href!==origin.origin+"/"||origin.username||origin.password)throw Error("invalid_client_origin");
 if(typeof workerKey!=="string"||!/^[A-Za-z0-9_-]{43,128}$/.test(workerKey))throw Error("invalid_worker_key");
 return {stageRef,projectUrl:api.origin,clientOrigin:origin.origin,betaAccountId};
}
export function makeBetaHandlers({service,clientOrigin,workerKey,waitUntil,kick=()=>service.tick(1)}){
 if(!service||["submit","get","history","memoryList","memoryWrite","acknowledge","tick"].some(k=>typeof service[k]!=="function")||typeof clientOrigin!=="string"||typeof waitUntil!=="function"||typeof workerKey!=="string"||!/^[A-Za-z0-9_-]{43,128}$/.test(workerKey))throw Error("invalid_http_config");
 // The client never gets worker access, even if it knows an endpoint URL.
 const cors={"Access-Control-Allow-Origin":clientOrigin,"Access-Control-Allow-Methods":METHODS,"Access-Control-Allow-Headers":AUTH_HEADERS,"Vary":"Origin"};
 const user=async req=>{
  const origin=req.headers.get("origin");
  if(origin&&origin!==clientOrigin)return json({error:"Origin not allowed."},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(req.method!=="POST")return json({error:"Use POST."},405,cors);
  const token=bearer(req);
  if(!token)return json({error:"Sign in to Flo Next first."},401,cors);
  try{
   const body=await boundedJson(req);
   if(body?.action==="memory_permission"){
    if(typeof service.memoryPermission!=="function")throw Error("unsupported_route");
    if(exact(body,["action","operation"])&&body.operation==="status")return json(await service.memoryPermission(token,"status"),200,cors);
    if(exact(body,["action","operation","approved","consentVersion"])&&body.operation==="enable"&&body.approved===true&&body.consentVersion===1)return json(await service.memoryPermission(token,"enable",true,1),200,cors);
    if(exact(body,["action","operation","approved"])&&body.operation==="disable"&&body.approved===true)return json(await service.memoryPermission(token,"disable",true),200,cors);
    throw Error("invalid_memory_request");
   }
   if(exact(body,["action"])&&body.action==="memory_list"){
    return json(await service.memoryList(token),200,cors);
   }
   if(exact(body,["action","operation","epoch","revision","note","confirmed"])&&body.action==="memory_write"){
    if(body.confirmed!==true)throw Error("invalid_memory_request");
    return json(await service.memoryWrite(token,{operation:body.operation,epoch:body.epoch,revision:body.revision,note:body.note,confirmed:true}),200,cors);
   }
   if(exact(body,["action"])&&body.action==="history"){
    return json({turns:await service.history(token)},200,cors);
   }
   const submitKeys=["action","turnId","question","history"];
   if(body?.action==="submit"&&exact(body,[...submitKeys,...["historyRefs","attachmentIds"].filter(k=>Object.hasOwn(body,k))])){
    // A single durable path for this beta, even while the chat is open. Explicit beta
    // background consent is checked by the service and database gate.
    const result=await service.submit(token,{turnId:body.turnId,question:body.question,history:body.history,background:true,...(Object.hasOwn(body,"attachmentIds")?{attachmentIds:body.attachmentIds}:{}),...(Object.hasOwn(body,"historyRefs")?{historyRefs:body.historyRefs}:{})});
    if(result?.state!=="accepted"||result.turnId!==body.turnId||!["queued","running","complete","failed"].includes(result.jobState))throw Error("invalid_receipt");
    if(result.jobState==="queued"||result.jobState==="running"){
     // The database claim has committed before acceptance. A scheduled worker also recovers
     // abandoned claims. Failure to kick is safe; never re-submit with a new identifier.
     try{waitUntil(Promise.resolve().then(kick).catch(()=>{}));}catch{}
    }
    return json({state:"accepted",turnId:result.turnId,jobState:result.jobState},202,cors);
   }
   if(!exact(body,["action","turnId"])||!TURN.test(body.turnId??""))throw Error("invalid_request");
   if(body.action==="status"){
    const result=await service.get(token,body.turnId);
    if(result===null)return json({error:"Request not found or no longer available."},404,cors);
    // Never return account IDs, stored context, leases or provider credentials.
    return json({turnId:body.turnId,state:result.state,...(typeof result.question==="string"?{question:result.question}:{}),...(Array.isArray(result.attachments)?{attachments:result.attachments}:{}),result:result.result??null,failure:result.failure??null,seen:result.seen===true},200,cors);
   }
   if(body.action==="acknowledge"){
    const acknowledged=await service.acknowledge(token,body.turnId);
    return acknowledged===true?json({acknowledged:true},200,cors):json({error:"Result not available."},409,cors);
   }
   throw Error("unsupported_route");
  }catch(e){const [status,error]=statusFor(e);return json({error},status,cors);}
 };
 const worker=async req=>{
  if(req.method!=="POST")return json({error:"Use POST."},405);
  if(!await equalSecret(req.headers.get("x-flo-worker-key"),workerKey))return json({error:"Not authorized."},401);
  try{
   const body=await boundedJson(req,128);
   if(!exact(body,["action"])||body.action!=="tick")return json({error:"Invalid request."},400);
   // Bounded at one job per trigger. Lease and consent remain enforced by Postgres.
   const r=await service.tick(1);
   return json({ok:true,workCount:r.workResults?.length??0,pushCount:r.pushResults?.length??0});
  }catch{return json({error:"Worker unavailable."},503);}
 };
 return {user,worker};
}
