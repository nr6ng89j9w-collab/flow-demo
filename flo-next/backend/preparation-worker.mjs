// Candidate only: do not connect to the live worker until the real-model release gate passes.
// The core is the existing, unchanged shared Flo controller. No alternate model, prompts
// for conversational routing, provider writes, or network scheduling are implemented here.
const uuid=s=>typeof s==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const windowText=Object.freeze({today:"today",tomorrow:"tomorrow",rest_of_week:"the rest of this week through Sunday",next_seven_days:"the next seven days"});
const definitions=Object.freeze({studio_check:{tool:"studio_bookings",deliverable:"a short internal booking review and prioritized recommendations"},studio_draft:{tool:"studio_promotion",deliverable:"an editable internal promotional draft for a verified class and a short explanation"}});
const sources=["studio","organizer","email","memory"];
const safeObjective=x=>typeof x==="string"&&x.trim().length>0&&x.length<=400&&!/[\x00-\x1f\x7f]/.test(x);
const timestamp=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(s)&&Number.isFinite(Date.parse(s))?Date.parse(s):NaN;
const keyValid=k=>k&&uuid(k.accountId)&&uuid(k.jobId);
const sameLocalDay=(a,b)=>{const f=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"});return f.format(new Date(a))===f.format(new Date(b));};
function validateLease(j,k,now){
 return j&&j.accountId===k.accountId&&j.jobId===k.jobId&&uuid(j.taskId)&&uuid(j.leaseId)&&positive(j.taskRevision)&&positive(j.epoch)&&positive(j.contextRevision)&&Object.hasOwn(definitions,j.kind)&&Object.hasOwn(windowText,j.window)&&safeObjective(j.objective)&&typeof j.includeMemory==="boolean"&&Number.isSafeInteger(j.attempt)&&j.attempt>=1&&j.attempt<=3&&timestamp(j.runAt)<=now&&now-timestamp(j.runAt)<2*3600000&&sameLocalDay(timestamp(j.runAt),now)&&timestamp(j.leaseUntil)>now;
}
function permissions(raw,j){
 if(!raw||raw.accountId!==j.accountId||raw.epoch!==j.epoch||raw.contextRevision!==j.contextRevision||raw.enabled!==true||raw.background!==true||raw.sources?.studio!==true||raw.backgroundSources?.studio!==true||j.includeMemory&&(raw.sources?.memory!==true||raw.backgroundSources?.memory!==true))return null;
 const allowed=Object.fromEntries(sources.map(s=>[s,s==="studio"||s==="memory"&&j.includeMemory]));
 return {accountId:j.accountId,enabled:true,background:true,sources:{...allowed},backgroundSources:{...allowed},emailApproved:false};
}
function approvedCall(c,j){
 if(!c||c.instructor!==""||c.day!=="")return false;
 return c.tool===definitions[j.kind].tool&&c.window===j.window||j.includeMemory&&c.tool==="memory"&&c.window==="decision_preferences";
}
function validResult(r,j){
 if(!r||r.proposal!==undefined||!["answered","partial"].includes(r.status)||typeof r.answer!=="string"||!r.answer.trim()||r.answer.length>4000||!Array.isArray(r.sources)||r.sources.length<1||r.sources.length>2||!Array.isArray(r.drafts)||r.drafts.length>(j.kind==="studio_draft"?1:0))return false;
 if(new Set(r.sources.map(s=>s?.tool)).size!==r.sources.length||r.sources.some(s=>!approvedCall({...s,instructor:"",day:""},j)||!["available","partial","unavailable"].includes(s.status)))return false;
 if(!r.sources.some(s=>s.tool===definitions[j.kind].tool&&s.window===j.window&&["available","partial"].includes(s.status)))return false;
 return r.drafts.every(d=>d&&typeof d.title==="string"&&d.title.trim()&&d.title.length<=100&&typeof d.body==="string"&&d.body.trim()&&d.body.length<=700&&typeof d.note==="string"&&d.note.length<=240);
}
const unavailable=()=>({status:"unavailable"});

/** store has trusted private SQL-backed lease, authorize, finish, release, scan methods.
 * read is a server-bound verified provider adapter, NOT arbitrary browser or model code.
 * Adapter implementation and scheduler invocation must be independently reviewed before activation.
 */
export function makePreparationWorker({core,store,model,read,clock=Date.now}){
 if(typeof core?.createTurn!=="function"||typeof core?.runTurn!=="function"||typeof model!=="function"||typeof read!=="function"||typeof clock!=="function"||["lease","authorize","finish","release","scan"].some(k=>typeof store?.[k]!=="function"))throw Error("invalid_preparation_worker");
 async function work(key){
  if(!keyValid(key))throw Error("invalid_preparation_key");
  const k={accountId:key.accountId,jobId:key.jobId};
  let job;
  try{job=await store.lease(k);}catch{return {state:"lease_unavailable",jobId:k.jobId};}
  if(job===null)return {state:"not_due_or_unavailable",jobId:k.jobId};
  if(!validateLease(job,k,clock()))return {state:"invalid_lease_receipt",jobId:k.jobId};
  const leaseKey={...k,leaseId:job.leaseId};
  const current=async()=>{
   try{return permissions(await store.authorize(leaseKey),job);}catch{return null;}
  };
  const release=async(retry,reason)=>{
   try{const ok=await store.release({...leaseKey,retry});return {state:ok===true?(retry?"released":"failed"):"release_not_confirmed",jobId:k.jobId,reason};}
   catch{return {state:"release_not_confirmed",jobId:k.jobId,reason};}
  };
  const admitted=await current();
  if(!admitted)return release(false,"approval_changed");
  // This task was explicitly approved and stored. Its typed scope is the execution ceiling.
  // This is an internal assignment instruction, not a new natural-language intent router.
  const task=definitions[job.kind];
  const question="Prepare "+task.deliverable+" for "+windowText[job.window]+" in Oklahoma City. Approved objective: "+job.objective+". This is internal preparation only. Do not send, post, book, edit records, or promise external action.";
  const toolAllowlist=[task.tool,...(job.includeMemory?["memory"]:[])];
  let output;
  try{
   const turn=core.createTurn({accountId:k.accountId,turnId:k.jobId,question,history:[],background:true,style:[]},admitted,clock());
   output=await core.runTurn(turn,{clock,model,toolAllowlist,authorize:async(a,t)=>a===k.accountId&&t===k.jobId?current():null,
    read:async r=>{
     if(r.accountId!==k.accountId||r.turnId!==k.jobId||!approvedCall(r.call,job)||!await current())return unavailable();
     const result=await read({accountId:k.accountId,jobId:k.jobId,leaseId:job.leaseId,call:r.call,requestedAt:r.requestedAt,authorize:current});
     return await current()?result:unavailable();
    }});
  }catch{return release(!!await current(),"controller_unavailable");}
  if(!await current())return release(false,"approval_changed");
  if(!validResult(output,job))return release(true,"unverified_preparation");
  // A durable matching receipt is required before claiming work is ready. Never close the assignment.
  try{
   const receipt=await store.finish({...leaseKey,result:{status:output.status,answer:output.answer,sources:output.sources,drafts:output.drafts}});
   return {state:receipt?.jobId===k.jobId&&receipt.committed===true&&receipt.state==="prepared"?"prepared":"commit_not_confirmed",jobId:k.jobId};
  }catch{return {state:"commit_not_confirmed",jobId:k.jobId};}
 }
 async function tick(limit=1){
  if(!Number.isSafeInteger(limit)||limit<1||limit>5)throw Error("invalid_preparation_scan_limit");
  const keys=await store.scan(limit);
  if(!Array.isArray(keys)||keys.length>limit||keys.some(k=>!keyValid(k))||new Set(keys.map(k=>k.accountId+"/"+k.jobId)).size!==keys.length)throw Error("invalid_preparation_scan");
  const results=[];
  for(const key of keys)results.push(await work(key));
  return results;
 }
 return {work,tick};
}
