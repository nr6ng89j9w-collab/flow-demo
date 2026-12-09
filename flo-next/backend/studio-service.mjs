// Staged vertical slice: the same controller handles foreground and durable studio reads.
// The HTTP authentication adapter must verify identity; this service never accepts account IDs,
// permissions, provider credentials or worker leases from browser request bodies.
// Restricted to studio reads and explicitly approved account-specific saved notes. No personal account connections.
import {submitTurn,executeQueuedTurn,notifyUnseen} from "./controller.mjs";
import {makeReadAdapters} from "./adapters.mjs";
import {projectMemory} from "./projections.mjs";
import {makeQueueStore,makeWorkerScan} from "./queue-store.mjs";
import {makeArketaStudioTransport} from "./arketa-studio.mjs";

const uuid=s=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const turnKey=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
const studioOnly={studio:true,organizer:false,email:false,memory:false};
const blocked={studio:false,organizer:false,email:false,memory:false};
const studioToolList=Object.freeze(["studio_bookings","studio_promotion","teaching_schedule","memory","assignment_list","assignment_create","assignment_update","memory_save"]);
const studioTools=new Set(["email_review",...studioToolList,"reminder_list","reminder_create","reminder_cancel"]);
const exact=(x,keys)=>!!x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const denied=()=>Error("not_authorized");
function narrowGate(g,accountId,expectedEpoch=null,expectedRevision=null){
 if(!g||g.accountId!==accountId||!Number.isSafeInteger(g.epoch)||g.epoch<1||g.enabled!==true||g.sources?.studio!==true||
    !Number.isSafeInteger(g.revision)||g.revision<1||(expectedEpoch!==null&&g.epoch!==expectedEpoch)||(expectedRevision!==null&&g.revision!==expectedRevision))return null;
 const bg=g.background===true&&g.backgroundSources?.studio===true;
 const memory=g.sources?.memory===true;
 return {epoch:g.epoch,revision:g.revision,notify:bg&&g.notify===true,permissions:{accountId,enabled:true,background:bg,
  sources:{...studioOnly,email:g.sources.email===true,organizer:g.sources.organizer===true,memory},backgroundSources:bg?{...studioOnly,email:g.backgroundSources.email===true,organizer:g.backgroundSources.organizer===true,memory:memory&&g.backgroundSources?.memory===true}:{...blocked},emailApproved:g.sources.email===true}};
}
const HISTORY_LIMIT=4;
function historyRefs(value,turnId){
 if(!Array.isArray(value)||value.length>HISTORY_LIMIT||value.some(x=>!turnKey(x)||x===turnId)||new Set(value).size!==value.length)throw Error("invalid_history");
 return [...value];
}
function verifiedRows(rows,refs=null){
 if(!Array.isArray(rows)||rows.length>HISTORY_LIMIT||new Set(rows.map(x=>x?.turnId)).size!==rows.length||rows.some(x=>!turnKey(x?.turnId)||typeof x.question!=="string"||!x.question.trim()||x.question.length>2000||typeof x.result?.answer!=="string"||!x.result.answer.trim()||x.result.answer.length>4000))throw Error("history_unavailable");
 if(refs!==null&&(rows.length!==refs.length||rows.some(x=>!refs.includes(x.turnId))))throw Error("history_unavailable");
 return rows;
}
// The read_context RPC adds narrowly scoped current-record metadata. Do not
// mistake an assistant-generated proposal, a browser flag, or a similar record
// for a receipt. A changed revision makes the old approval card obsolete.
function reconciledProposal(row){
 const p=row.result?.proposal,v=row.proposalState;
 if(!p||!v||typeof v!=="object"||Array.isArray(v))return null;
 if(v.state==="record_missing"&&Object.keys(v).length===1&&((p.kind==="assignment_update"&&uuid(p.taskId))||(p.kind==="reminder_cancel"&&uuid(p.reminderId))))return {state:"record_missing"};
 if(v.state!=="record_current")return null;
 if(p.kind==="memory_save"&&uuid(row.turnId)&&Object.keys(v).sort().join(",")==="kind,state"&&v.kind==="memory")return {state:"record_current",kind:"memory"};
 if(["reminder_create","reminder_cancel"].includes(p.kind)&&v.kind==="reminder"&&Object.keys(v).sort().join(",")==="kind,message,runAt,state,status,timezone"&&typeof v.message==="string"&&v.message.trim()&&v.message.length<=400&&typeof v.runAt==="string"&&Number.isFinite(Date.parse(v.runAt))&&["America/Chicago","America/Denver","America/New_York","America/Los_Angeles","America/Phoenix","America/Anchorage","Pacific/Honolulu","UTC"].includes(v.timezone)&&["scheduled","sending","provider_accepted","rejected","uncertain","canceled","expired"].includes(v.status))return {state:"record_current",kind:"reminder",message:v.message,runAt:v.runAt,timezone:v.timezone,status:v.status};
 if(!["assignment_create","assignment_update"].includes(p.kind)||v.kind!=="assignment"||Object.keys(v).sort().join(",")!=="dueDate,kind,owner,revision,state,status,title")return null;
 if((p.kind==="assignment_create"&&!uuid(row.turnId))||(p.kind==="assignment_update"&&(!uuid(p.taskId)||!Number.isSafeInteger(p.revision)||v.revision<=p.revision)))return null;
 if(typeof v.title!=="string"||!v.title.trim()||v.title.length>400||/[\x00-\x1f\x7f]/.test(v.title)||!["flo","devon"].includes(v.owner)||!["open","in_progress","waiting","completed","canceled"].includes(v.status)||!Number.isSafeInteger(v.revision)||v.revision<1||
    !(v.dueDate===null||typeof v.dueDate==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v.dueDate)&&Number.isFinite(Date.parse(v.dueDate+"T00:00:00Z"))&&new Date(v.dueDate+"T00:00:00Z").toISOString().slice(0,10)===v.dueDate))return null;
 return {state:"record_current",kind:"assignment",title:v.title,owner:v.owner,dueDate:v.dueDate,status:v.status,revision:v.revision};
}
function hydrateContext(rows,question){
 const pairs=rows.map(x=>{
  const p=x.result.proposal,state=reconciledProposal(x);
  let annotation="";
  if(p?.kind==="school_event"&&uuid(x.turnId))annotation="\n[Home event proposal "+x.turnId+"]";
  else if(state?.state==="record_current")annotation="\n[Server-verified current record at history retrieval; the earlier approval proposal is obsolete: "+JSON.stringify(state)+"]";
  else if(state?.state==="record_missing")annotation="\n[Server-verified: the previous target no longer exists. The earlier proposal is obsolete; its execution is not verified.]";
  else if(p&&["assignment_create","assignment_update","memory_save","reminder_create","reminder_cancel"].includes(p.kind))annotation="\n[Previous proposed change; save not verified, do not repeat approval unless the user requests it: "+JSON.stringify(p).slice(0,1000)+"]";
  const offered=x.result.sources?.find(s=>s.tool==="email_review"&&/^[a-f0-9]{64}$/.test(s.offeredDocument));
  if(offered&&!annotation)annotation="\n[PDF offered "+offered.offeredDocument+"]";
  return [{role:"user",content:x.question},{role:"assistant",content:x.result.answer.replace(/\[PDF offered/gi,"(PDF offered").slice(0,Math.max(0,2000-annotation.length))+annotation}];
 });
 while(pairs.length&&pairs.flat().reduce((n,m)=>n+m.content.length,question.length)>10000)pairs.shift();
 return pairs.flat();
}
function browserInput(body){
 if(!exact(body,["turnId","question","history","background","historyRefs","attachmentIds"])||!turnKey(body.turnId)||typeof body.question!=="string"||
  !body.question.trim()||body.question.length>2000||typeof body.background!=="boolean")throw Error("invalid_request");
 // Old clients may send user-authored context only. New clients send opaque
 // references to completed, acknowledged results, reconstructed by the server.
 const history=body.history??[];
 if(!Array.isArray(history)||history.length>12||!history.every(x=>exact(x,["role","content"])&&x.role==="user"&&typeof x.content==="string"&&x.content.trim()&&x.content.length<=2000)||
 history.reduce((n,x)=>n+x.content.length,body.question.length)>10000)throw Error("invalid_history");
 const refs=Object.hasOwn(body,"historyRefs")?historyRefs(body.historyRefs,body.turnId):null;
 if(refs!==null&&history.length)throw Error("invalid_history");
 const ids=Object.hasOwn(body,"attachmentIds")?body.attachmentIds:[];
 if(!Array.isArray(ids)||ids.length>3||!ids.every(uuid)||new Set(ids).size!==ids.length||ids.length&&!body.background)throw Error("invalid_request");
 return {attachmentIds:ids,turnId:body.turnId,question:body.question,history:history.map(x=>({role:"user",content:x.content})),background:body.background,historyRefs:refs};
}
// Supabase Auth user endpoint is checked server-to-server, never trust a decoded JWT or user_metadata.
export function makeSupabaseAuthenticator({projectUrl,publishableKey,request=fetch,timeout=ms=>AbortSignal.timeout(ms)}){
 const u=new URL(projectUrl);
 if(u.protocol!=="https:"||!u.hostname.endsWith(".supabase.co")||u.pathname!=="/"||u.username||u.password||u.port||u.search||u.hash||
 typeof publishableKey!=="string"||!publishableKey.trim())throw Error("invalid_auth_config");
 return async token=>{
  if(typeof token!=="string"||!token.trim()||token.length>8192)return null;
  const r=await request(u.origin+"/auth/v1/user",{method:"GET",headers:{apikey:publishableKey,Authorization:"Bearer "+token},redirect:"error",signal:timeout(8000)});
  if(!r.ok){try{await r.body?.cancel();}catch{}return null;}
  const user=await r.json();
  return uuid(user?.id)&&user.email_confirmed_at&&!user.is_anonymous?{accountId:user.id}:null;
 };
}
export function makeStudioService({query,authenticate,credentialFor,model,sendNotification,personal,media=null,request=fetch,clock=Date.now,timeout=ms=>AbortSignal.timeout(ms)}){
 if([query,authenticate,credentialFor,model,sendNotification].some(fn=>typeof fn!=="function"))throw Error("invalid_service_config");
 const one=async(sql,args)=>{
  const r=await query(sql,args);
  if(!Array.isArray(r?.rows)||r.rows.length!==1||!Object.hasOwn(r.rows[0],"value"))throw Error("invalid_database_receipt");
  return r.rows[0].value;
 };
 const gate=accountId=>one("select flo_next_stage.read_gate($1::uuid) as value",[accountId]);
 const recent=async(accountId,refs)=>verifiedRows(await one("select flo_next_stage.read_context($1::uuid,$2::jsonb) as value",[accountId,JSON.stringify({refs})]),refs);
 const leaseGate=(accountId,turnId,leaseId)=>one("select flo_next_stage.read_lease_gate($1::uuid,$2::text,$3::uuid) as value",[accountId,turnId,leaseId]);
 const reminderRead=(accountId,action)=>one("select public.flo_next_rpc_reminder_user($1::uuid,$2::text,$3::jsonb) as value",[accountId,action,JSON.stringify({})]);
 const activeTools=async accountId=>{
  const base=[...studioToolList];
  if(personal&&await personal.enabled(accountId).catch(()=>false))base.push("email_review","school_event","school_event_approve");
  try{
   const r=await reminderRead(accountId,"capabilities");
   if(typeof r?.schedulerReady!=="boolean"||typeof r.verifiedDevice!=="boolean")return {toolAllowlist:base,reminderMaxMinutes:30};
   const release=r.routineReady===true,canCreate=r.schedulerReady&&r.verifiedDevice&&(release||r.conversationReady===true);
   return {toolAllowlist:[...base,"reminder_list","reminder_cancel",...(canCreate?["reminder_create"]:[])],reminderMaxMinutes:release?43200:30};
  }catch{return {toolAllowlist:base,reminderMaxMinutes:30};}
 };
 const identity=async token=>{
  const a=await authenticate(token);
  if(!uuid(a?.accountId))throw denied();
  return a.accountId;
 };
 const key=(accountId,turnId)=>{if(!uuid(accountId)||!turnKey(turnId))throw Error("invalid_turn_key");return {accountId,turnId};};
 const binding=async accountId=>{
  const c=await credentialFor(accountId);
  if(c?.accountId!==accountId)throw denied();
  return c;
 };
 const memoryRows=async(accountId,g,context)=>{
  if(!g?.permissions?.sources?.memory)throw Error("memory_not_authorized");
  const rows=await one("select flo_next_stage.read_memory_notes($1::uuid,$2::bigint,$3::jsonb) as value",[accountId,g.epoch,JSON.stringify(context)]);
  if(!Array.isArray(rows)||rows.length>40||rows.some(n=>!uuid(n?.note_id)||typeof n.content!=="string"||!n.content.trim()||n.content.length>400||!["preference","personality","business","identity","experience"].includes(n.category)))throw Error("memory_unavailable");
  return rows;
 };
 function reader(accountId,turnId,authorize,lease=()=>null){
  // The provider is created lazily, only if the controller selects a supported read.
  let readAdapterPromise;
  return async call=>{
   if(call.accountId!==accountId||call.turnId!==turnId||!studioTools.has(call.call?.tool)||!await authorize())return {status:"unavailable"};
   if(call.call.tool==="email_review"){
    const allowed=async()=>{const g=await authorize();return !!g?.permissions.backgroundSources.email&&g.permissions.emailApproved&&uuid(lease());};
    if(!personal||!await allowed())return {status:"unavailable"};
    const data=await personal.recentMail(accountId,call.call.window==="approved_pdf"?call.call.day:null,allowed,["requested_pdf","saved_pdf"].includes(call.call.window)?call.call.day:null,call.call.window==="saved_pdf");
    return await allowed()?data:{status:"unavailable"};
   }
   if(call.call.tool==="memory"){
    const g=await authorize(),leaseId=lease();
    if(!g?.permissions?.sources?.memory||!g.permissions.backgroundSources.memory||!uuid(leaseId))return {status:"unavailable"};
    const rows=await memoryRows(accountId,g,{mode:"worker",turnId,leaseId});
    const fresh=await authorize();
    if(!fresh||fresh.epoch!==g.epoch||fresh.revision!==g.revision||!fresh.permissions.backgroundSources.memory)return {status:"unavailable"};
    const projected=projectMemory(rows.map(({category,content,updated_at})=>({category,content,updated_at})),call.call.window);
    if(projected.status!=="available")return {status:"unavailable"};
    return {status:projected.complete?"available":"partial",summary:"Returned "+projected.count+" saved notes in the requested category.",facts:projected,drafts:[]};
   }
   if(call.call.tool==="reminder_list"){
    const g=await authorize();
    if(!g?.permissions?.backgroundSources?.studio||!uuid(lease()))return {status:"unavailable"};
    const data=await reminderRead(accountId,"list");
    const rows=data?.reminders;
    if(typeof data?.schedulerReady!=="boolean"||typeof data.verifiedDevice!=="boolean"||!Array.isArray(rows)||rows.length>50||new Set(rows.map(r=>r?.reminderId)).size!==rows.length||rows.some(r=>!uuid(r?.reminderId)||typeof r.message!=="string"||!r.message.trim()||r.message.length>400||!["scheduled","sending","provider_accepted","rejected","uncertain","canceled","expired"].includes(r.state)||typeof r.runAt!=="string"||!Number.isFinite(Date.parse(r.runAt))||!["America/Chicago","America/Denver","America/New_York","America/Los_Angeles","America/Phoenix","America/Anchorage","Pacific/Honolulu","UTC"].includes(r.timezone))||!await authorize())return {status:"unavailable"};
    const reminders=[];let bytes=0;
    for(const r of rows){const v={reminderId:r.reminderId,message:r.message,runAt:r.runAt,timezone:r.timezone,state:r.state};bytes+=JSON.stringify(v).length;if(bytes>13500)break;reminders.push(v);}
    return {status:reminders.length===rows.length?"available":"partial",summary:rows.filter(r=>r.state==="scheduled").length+" scheduled reminders in the returned records. Scheduler "+(data.schedulerReady?"ready.":"not ready."),facts:{schedulerReady:data.schedulerReady,verifiedDevice:data.verifiedDevice,reminders},drafts:[]};
   }
   if(call.call.tool==="assignment_list"){
    const g=await authorize(),leaseId=lease();
    if(!g?.permissions?.sources?.studio||!g.permissions.backgroundSources.studio||!uuid(leaseId))return {status:"unavailable"};
    const data=await one("select public.flo_next_rpc_assignments($1::uuid,$2::jsonb) as value",[accountId,JSON.stringify({action:"list"})]);
    const tasks=data?.tasks;
    if(!Array.isArray(tasks)||tasks.length>100||!tasks.every(t=>uuid(t?.task_id)&&typeof t.title==="string"&&t.title.trim()&&t.title.length<=400&&["flo","devon"].includes(t.owner_name)&&["open","in_progress","waiting","completed","canceled"].includes(t.status)&&Number.isSafeInteger(t.revision)&&t.revision>0&&(t.due_date===null||typeof t.due_date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(t.due_date)))||new Set(tasks.map(t=>t.task_id)).size!==tasks.length||typeof data.today!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(data.today)||!await authorize())return {status:"unavailable"};
    const open=tasks.filter(t=>!["completed","canceled"].includes(t.status));
    const visible=[];let bytes=0;
    for(const t of tasks){const row={task_id:t.task_id,title:t.title,owner_name:t.owner_name,due_date:t.due_date,status:t.status,revision:t.revision};const length=JSON.stringify(row).length;if(bytes+length>13500)break;visible.push(row);bytes+=length;}
    return {status:visible.length===tasks.length?"available":"partial",summary:open.length+" open assignments; "+open.filter(t=>t.due_date&&t.due_date<data.today).length+" overdue. "+visible.length+" of "+tasks.length+" records available.",facts:{today:data.today,total:tasks.length,open:open.length,overdue:open.filter(t=>t.due_date&&t.due_date<data.today).length,tasks:visible},drafts:[]};
   }
   if(["assignment_create","assignment_update","memory_save","reminder_create","reminder_cancel"].includes(call.call.tool))return {status:"unavailable"};
   readAdapterPromise??=(async()=>{
    const credential=await binding(accountId);
    const transport=makeArketaStudioTransport({accountId,credential,authorize:async()=>!!await authorize(),request,clock,timeout});
    const sources={...transport,memoryRows:async()=>{
     const g=await authorize(),leaseId=lease();
     if(!g?.permissions?.backgroundSources?.memory||!uuid(leaseId))throw denied();
     const rows=await memoryRows(accountId,g,{mode:"worker",turnId,leaseId});
     if(!await authorize())throw denied();
     // The model never needs note IDs.
     return rows.map(({category,content,updated_at})=>({category,content,updated_at}));
    }};
    return makeReadAdapters({accountId,turnId,transport:sources,clock,
      authorizeCall:async x=>x.accountId===accountId&&x.turnId===turnId&&studioTools.has(x.call?.tool)&&!!await authorize()});
   })();
   return (await readAdapterPromise)(call);
  };
 }
 // Public-facing methods: identity checked at each request; no server internals exposed.
 async function submit(token,body){
  const accountId=await identity(token),input=browserInput(body),g=narrowGate(await gate(accountId),accountId);
  if(input.attachmentIds.length&&!media)throw Error("media_unavailable");
  if(!g||input.background&&!g.permissions.background||g.permissions.sources.memory&&!input.background)throw denied();
  if(g.permissions.sources.memory&&input.history.length)throw Error("history_unavailable");
  // Verify this account is configured for the studio before accepting a durable job.
  await binding(accountId);
  const {turnId}=input,store=makeQueueStore({query,accountId,epoch:g.epoch});
  const history=input.historyRefs===null?input.history:input.historyRefs.length?hydrateContext(await recent(accountId,input.historyRefs),input.question):[];
  if(!narrowGate(await gate(accountId),accountId,g.epoch,g.revision))throw Error("history_unavailable");
  // Recheck the same account epoch on every foreground read/delivery. Background admission
  // is atomic in claim_turn, and the worker later uses a lease-bound grant instead.
  const current=async()=>narrowGate(await gate(accountId),accountId,g.epoch,g.revision);
  const authorize=async(a,t)=>a===accountId&&t===turnId?(await current())?.permissions??null:null;
  return submitTurn({turnId:input.turnId,question:input.question,history,background:input.background,accountId,style:[]},g.permissions,{clock,model,authorize,...await activeTools(accountId),
    read:reader(accountId,turnId,current),claim:turn=>media?media.claim(accountId,turnId,g.epoch,{revision:g.revision,payload:turn},input.attachmentIds,input.historyRefs??[]):one("select flo_next_stage.claim_context_turn($1::uuid,$2::text,$3::bigint,$4::jsonb) as value",[accountId,turnId,g.epoch,JSON.stringify({revision:g.revision,payload:turn})])});
 }
 async function history(token){
  const accountId=await identity(token),g=narrowGate(await gate(accountId),accountId);
  if(!g)throw denied();
  const rows=await recent(accountId,null);
  if(!narrowGate(await gate(accountId),accountId,g.epoch,g.revision))throw Error("history_unavailable");
  return Promise.all(rows.map(async x=>({
   turnId:x.turnId,question:x.question,createdAt:x.createdAt,
   ...(media?{attachments:await media.list(accountId,x.turnId)}:{}),
   result:{answer:x.result.answer,drafts:Array.isArray(x.result.drafts)?x.result.drafts:[],
    ...(x.result.reaction?.author==="flo"&&x.result.reaction.turnId===x.turnId?{reaction:x.result.reaction}:{}),
    ...(x.result.proposal&&!reconciledProposal(x)?{proposal:x.result.proposal}:{})}
  })));
 }
 // Management routes only. Model can read but cannot invoke these mutations.
 async function memoryList(token){
  const accountId=await identity(token),g=narrowGate(await gate(accountId),accountId);
  if(!g)throw denied();
  if(!g.permissions.sources.memory)return {enabled:false,notes:[]};
  const rows=await memoryRows(accountId,g,{mode:"foreground"});
  if(!narrowGate(await gate(accountId),accountId,g.epoch,g.revision))throw Error("memory_context_changed");
  return {enabled:true,epoch:g.epoch,revision:g.revision,background:g.permissions.backgroundSources.memory,notes:rows.map(n=>({noteId:n.note_id,category:n.category,content:n.content,updatedAt:n.updated_at}))};
 }
 async function memoryPermission(token,operation,approved=false,consentVersion=null){
  const accountId=await identity(token),g=narrowGate(await gate(accountId),accountId);
  if(!g)throw denied();
  if(operation==="enable"&&(!g.permissions.sources.memory||!g.permissions.backgroundSources.memory||approved!==true||consentVersion!==1))throw Error("memory_not_authorized");
  if(operation==="disable"&&approved!==true||!["status","enable","disable"].includes(operation))throw Error("invalid_memory_request");
  const body=operation==="enable"?{approved:true,consentVersion:1}:operation==="disable"?{approved:true}:{};
  const r=await one("select public.flo_next_rpc_memory_routine($1::uuid,$2::text,$3::jsonb) as value",[accountId,operation,JSON.stringify(body)]);
  if(!r||Object.keys(r).sort().join(",")!=="available,consentVersion,enabled,permissionGranted"||typeof r.available!=="boolean"||typeof r.enabled!=="boolean"||typeof r.permissionGranted!=="boolean"||r.consentVersion!==1||r.enabled!==(r.available&&r.permissionGranted)||(operation==="enable"&&!r.enabled)||(operation==="disable"&&r.permissionGranted))throw Error("invalid_database_receipt");
  return r;
 }
 async function memoryWrite(token,body){
  const accountId=await identity(token),g=narrowGate(await gate(accountId),accountId);
  if(!g?.permissions?.sources?.memory)throw Error("memory_not_authorized");
  if(!body||body.confirmed!==true||!Number.isSafeInteger(body.epoch)||!Number.isSafeInteger(body.revision)||body.epoch!==g.epoch||body.revision!==g.revision)throw Error("memory_context_changed");
  if(body.operation==="save"){
   const n=body.note;
   if(!n||Object.keys(n).sort().join(",")!=="category,content,noteId"||!uuid(n.noteId)||!["preference","personality","business","identity","experience"].includes(n.category)||typeof n.content!=="string"||!n.content.trim()||n.content.length>400||/[\x00-\x1f\x7f]/.test(n.content))throw Error("invalid_memory_request");
  }else if(body.operation!=="forget"||!uuid(body.note))throw Error("invalid_memory_request");
  const r=await one("select flo_next_stage.confirm_memory_write($1::uuid,$2::bigint,$3::jsonb) as value",[accountId,g.epoch,JSON.stringify({revision:g.revision,action:body.operation,note:body.note})]);
  if(body.operation==="save"&&r?.saved===true&&r.noteId===body.note.noteId)return {saved:true,noteId:r.noteId};
  if(body.operation==="forget"&&typeof r?.removed==="boolean"&&r.contextCleared===r.removed)return {removed:r.removed,contextCleared:r.contextCleared};
  throw Error("invalid_database_receipt");
 }
 async function get(token,turnId){
  const accountId=await identity(token);
  const row=await makeQueueStore({query,accountId}).get(key(accountId,turnId));
  if(row?.state==="complete"&&media)row.attachments=await media.list(accountId,turnId);
  return row;
 }
 async function acknowledge(token,turnId){
  const accountId=await identity(token);
  return makeQueueStore({query,accountId}).acknowledge(key(accountId,turnId));
 }
 // Server worker only; no user bearer, client-chosen permissions, or active phone connection.
 async function work({accountId,turnId}){
  const k=key(accountId,turnId),store=makeQueueStore({query,accountId});
  let leaseId=null;
  const current=async()=>leaseId?narrowGate(await leaseGate(accountId,turnId,leaseId),accountId):null;
  // The worker resolves retained bytes only after acquiring the account's lease.
  let mediaPromise;
  const workerModel=media?async request=>{
   mediaPromise??=media.forWorker(accountId,turnId,leaseId);
   const attachmentContext=await mediaPromise;
   return model({...request,media:attachmentContext});
  }:model;
  return executeQueuedTurn(k,{clock,model:workerModel,...await activeTools(accountId),
   lease:async x=>{
    const l=await store.lease(x);
    if(l){if(!uuid(l.leaseId))throw Error("invalid_lease");leaseId=l.leaseId;}
    return l;
   },
   finish:store.finish,
   approveSchoolEvent:async id=>{
     const allowed=async()=>{const g=await current();return !!g?.permissions.backgroundSources.email&&g.permissions.backgroundSources.organizer&&g.permissions.emailApproved;};
     if(!personal||!await allowed())throw denied();
     return personal.approve(accountId,turnId,leaseId,id,allowed);
   },
   authorize:async(a,t)=>a===accountId&&t===turnId?(await current())?.permissions??null:null,
   read:reader(accountId,turnId,current,()=>leaseId)
  });
 }
 async function push({accountId,turnId}){
  const k=key(accountId,turnId),store=makeQueueStore({query,accountId});
  return notifyUnseen(k,{claimNotification:store.claimNotification,notificationAllowed:store.notificationAllowed,
    finishNotification:store.finishNotification,sendNotification});
 }
 // Only a trusted scheduler/worker may invoke tick; each job is claimed atomically.
 async function tick(limit=5){
  const scan=makeWorkerScan(query),workResults=[],pushResults=[];
  for(const k of await scan.runnable(limit)){
   try{workResults.push({turnId:k.turnId,...await work(k)});}catch{workResults.push({turnId:k.turnId,state:"worker_error"});}
  }
  for(const k of await scan.notifications(limit)){
   try{pushResults.push({turnId:k.turnId,...await push(k)});}catch{pushResults.push({turnId:k.turnId,state:"notification_error"});}
  }
  await one("select flo_next_stage.cleanup() as value",[]);
  return {workResults,pushResults};
 }
 return {submit,get,history,memoryList,memoryWrite,memoryPermission,acknowledge,work,push,tick};
}
