// Inactive candidate. Only explicit approval can create/cancel a reminder.
// No conversational parser, timer in the phone, or unbounded retry.
import {REMINDER_ZONES,resolveReminderWallTime,reminderTimeInRange} from "./reminder-time.mjs";
import {normalizeSubscription} from "./pilot.mjs";
const uuid=s=>typeof s==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const exact=(o,ks)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===ks.slice().sort().join(",");
const states=["scheduled","sending","provider_accepted","rejected","uncertain","canceled","expired"];
const msg=s=>typeof s==="string"&&s.trim().length>0&&s.length<=400&&!/[\x00-\x1f\x7f]/.test(s);
const instant=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(s)&&Number.isFinite(Date.parse(s));
const key=k=>k&&uuid(k.accountId)&&uuid(k.reminderId);
const errors=new Set(["invalid_reminder","reminder_not_authorized","reminder_conflict","reminder_scheduler_offline","reminder_device_unverified","invalid_reminder_time","reminder_limit","ambiguous_reminder_time","nonexistent_reminder_time"]);
export function verifiedReminder(r){
 if(!exact(r,["reminderId","message","runAt","timezone","state","finishedAt"])||!uuid(r.reminderId)||!msg(r.message)||!instant(r.runAt)||!REMINDER_ZONES.includes(r.timezone)||!states.includes(r.state)||
  !(r.finishedAt===null||instant(r.finishedAt))||(["scheduled","sending"].includes(r.state)!==(r.finishedAt===null)))return null;
 return {...r};
}
export function verifiedReminderList(r){
 if(!exact(r,["schedulerReady","verifiedDevice","reminders"])||typeof r.schedulerReady!=="boolean"||typeof r.verifiedDevice!=="boolean"||!Array.isArray(r.reminders)||r.reminders.length>50)return null;
 const reminders=r.reminders.map(verifiedReminder);
 if(reminders.some(x=>!x)||new Set(reminders.map(x=>x.reminderId)).size!==reminders.length)return null;
 return {schedulerReady:r.schedulerReady,verifiedDevice:r.verifiedDevice,reminders};
}
export function makeReminderService({authenticate,userRpc,workerRpc,send,hash,clock=Date.now,URLImpl=URL}){
 if([authenticate,userRpc,workerRpc,send,hash,clock].some(f=>typeof f!=="function"))throw Error("invalid_reminder_service");
 const response=(http,body)=>({http,body});
 async function manage(token,body){
  try{
   const auth=await authenticate(token);
   if(!uuid(auth?.accountId))return response(401,{error:"sign_in_required"});
   const a=auth.accountId;
   if(exact(body,["action"])&&body.action==="list"){
    const r=verifiedReminderList(await userRpc(a,"list",{}));
    return r?response(200,r):response(503,{error:"reminder_unavailable"});
   }
   if(exact(body,["action","reminderId","approved"])&&body.action==="cancel"&&uuid(body.reminderId)&&body.approved===true){
    const r=verifiedReminder(await userRpc(a,"cancel",{reminderId:body.reminderId,approved:true}));
    if(!r||r.reminderId!==body.reminderId)return response(404,{error:"reminder_not_found"});
    return r.state==="canceled"?response(200,{reminder:r}):response(409,{error:"reminder_already_claimed_or_finished",reminder:r});
   }
   if(!exact(body,["action","reminderId","message","localDate","localTime","timezone","subscription","approved"])||body.action!=="schedule"||!uuid(body.reminderId)||!msg(body.message)||body.approved!==true)return response(400,{error:"invalid_reminder"});
   const sub=normalizeSubscription(body.subscription,URLImpl);
   if(!sub)return response(400,{error:"reminder_device_unverified"});
   const runAt=resolveReminderWallTime(body.localDate,body.localTime,body.timezone);
   const endpointHash=await hash(sub.endpoint);
   if(typeof endpointHash!=="string"||!/^[a-f0-9]{64}$/.test(endpointHash))throw Error("invalid_endpoint_hash");
   // The DB, not model text or client flags, enforces the current device and scheduler gate.
   // The DB also allows exact-ID reconciliation after the originally scheduled time passes.
   const r=verifiedReminder(await userRpc(a,"schedule",{reminderId:body.reminderId,message:body.message.trim(),runAt,timezone:body.timezone,endpointHash,approved:true}));
   if(!r||r.reminderId!==body.reminderId||r.message!==body.message.trim()||Date.parse(r.runAt)!==Date.parse(runAt)||r.timezone!==body.timezone)return response(503,{error:"reminder_save_unconfirmed"});
   return response(200,{reminder:r});
  }catch(e){
   const code=errors.has(e?.message)?e.message:"reminder_unavailable";
   return response(code==="reminder_not_authorized"?403:["invalid_reminder","invalid_reminder_time","ambiguous_reminder_time","nonexistent_reminder_time"].includes(code)?400:code==="reminder_unavailable"?503:409,{error:code});
  }
 }
 async function deliver(k){
  let c;try{c=await workerRpc("claim",k);}catch{return {state:"claim_unavailable"};}
  if(c===null)return {state:"not_claimed"};
  const sub=normalizeSubscription(c?.subscription,URLImpl);
  if(!key(c)||c.accountId!==k.accountId||c.reminderId!==k.reminderId||!uuid(c.claimId)||!instant(c.claimUntil)||!instant(c.runAt)||Date.parse(c.claimUntil)<=clock()||!sub||
     typeof c.endpointHash!=="string"||!/^[a-f0-9]{64}$/.test(c.endpointHash)||await hash(sub.endpoint)!==c.endpointHash||
     typeof c.publicKey!=="string"||!/^B[A-Za-z0-9_-]{86}$/.test(c.publicKey)||typeof c.privateKey!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(c.privateKey))return {state:"invalid_claim"};
  const claim={...k,claimId:c.claimId};
  const finish=async(outcome,providerStatus)=>{
   try{return {state:await workerRpc("finish",{...claim,outcome,providerStatus})===true?outcome:"receipt_unconfirmed"};}
   catch{return {state:"receipt_unconfirmed"};}
  };
  const allowed=await workerRpc("allow",claim).catch(()=>false);
  if(allowed!==true)return finish("canceled",0);
  const now=clock(),due=Date.parse(c.runAt),ttl=Math.floor((due+300000-now)/1000);
  if(now<due||ttl<1||Date.parse(c.claimUntil)<=now)return finish("canceled",0);
  let status;try{
   // Opaque ID only. Private reminder text stays in the authenticated app.
   status=await send({subscription:sub,publicKey:c.publicKey,privateKey:c.privateKey,payload:{type:"reminder",id:k.reminderId},ttl:Math.min(300,ttl)});
  }catch{return finish("uncertain",0);}
  if(!Number.isInteger(status)||status<100||status>599)return finish("uncertain",0);
  return finish(status===201?"provider_accepted":"rejected",status);
 }
 async function tick(limit=2){
  if(!Number.isInteger(limit)||limit<1||limit>2)throw Error("invalid_reminder_limit");
  if(await workerRpc("heartbeat",{})!==true)return {state:"inactive",results:[]};
  await workerRpc("sweep",{});
  const rows=await workerRpc("scan",{limit});
  if(!Array.isArray(rows)||rows.length>limit||rows.some(x=>!key(x))||new Set(rows.map(x=>x.accountId+"/"+x.reminderId)).size!==rows.length)throw Error("invalid_scan_receipt");
  const results=[];
  for(const k of rows){try{results.push(await deliver(k));}catch{results.push({state:"worker_error"});}}
  return {state:"checked",results};
 }
 return {manage,tick};
}
