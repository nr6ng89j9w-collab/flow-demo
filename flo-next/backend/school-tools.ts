import {checkInbox} from "./icloud-inbox.ts";
import {discover} from "./personal-week.ts";
import {putApprovedHomeEvent} from "./home-event.mjs";
import {resolveReminderWallTime} from "./controller.mjs";

export function makeSchoolTools(project:string,key:string){
 const headers={apikey:key,...key.startsWith("sb_secret_")?{}:{Authorization:"Bearer "+key},"Content-Type":"application/json"};
 async function rpc(name:string,args:object){
  const r=await fetch(project+"/rest/v1/rpc/"+name,{method:"POST",headers,body:JSON.stringify(args),redirect:"error",signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw Error("school_tools_unavailable");
  return r.json();
 }
 const call=(account:string,op:string,args={})=>rpc("flo_next_school",{p_account:account,p_op:op,p_args:args});
 return {
  enabled:async(account:string)=>(await call(account,"status"))?.enabled===true,
  async recentMail(account:string){
   const b=await call(account,"binding");
   const r=await checkInbox({email:b.mail_email,password:b.password},true);
   if(r.status!=="mail_preview"||!Array.isArray(r.rows))return {status:"unavailable"};
   const excerptLimit=Math.min(1600,Math.floor(8000/Math.max(1,r.rows.length)));
   const messages=r.rows.map((m:any)=>({key:m.message_key,from:m.from.slice(0,120),subject:m.subject.slice(0,140),date:m.date.slice(0,48),excerpt:m.preview.slice(0,excerptLimit)}));
   const context=account===Deno.env.get("FLO_NEXT_BETA_USER_ID")?
    {child:"Shepard (Shep)",school:"Westminster",grade:"third",studio:"The Pilates Collective",studioOwner:"Devon"}:{};
   return {status:messages.some((m:any)=>!m.excerpt)?"partial":"available",summary:"Reviewed the newest "+Math.min(20,r.inbox_count??0)+" inbox messages. Authentication notices are excluded.",facts:{accountContext:context,messages},drafts:[]};
  },
  async approve(account:string,turn:string,lease:string,proposal:string,allowed:()=>Promise<boolean>){
   const args={turn,lease,proposal};
   const record=await call(account,"claim",args);
   if(record.state==="created")return {status:"created",title:record.title};
   const p=record.event,b=await call(account,"binding");
   const cal=(await discover(b.email,b.password)).find(c=>c.id===b.calendar_id);
   if(!cal)throw Error("home_unavailable");
   const instant=(time:string)=>resolveReminderWallTime(p.day,time,"America/Chicago");
   const event={messageKey:p.messageKey,title:p.title,start:p.time?instant(p.time):p.day,end:p.endTime?instant(p.endTime):p.time?null:new Date(Date.parse(p.day+"T00:00:00Z")+86400000).toISOString().slice(0,10)};
   const receipt=await putApprovedHomeEvent({accountId:account,calendar:cal,credentials:b,event,
    authorize:async()=>await allowed()&&(await call(account,"check",args)).ready===true});
   if(receipt.status!=="created")throw Error("creation_unconfirmed");
   await call(account,"finish",args);
   return {status:"created",title:p.title};
  }
 };
}
