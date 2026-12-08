import {discover,selectedWeek} from "./personal-week.ts";
import {checkInbox} from "./icloud-inbox.ts";
export async function directIcloud(body:any,accountId:string,projectUrl:string,authorize:()=>Promise<boolean>){
 const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const headers={apikey:key,...(key.startsWith("sb_secret_")?{}:{Authorization:"Bearer "+key}),"Content-Type":"application/json"};
 async function rpc(op:string,value:any=null){
  const r=await fetch(projectUrl+"/rest/v1/rpc/flo_next_icloud",{method:"POST",headers,body:JSON.stringify({p_account:accountId,p_op:op,p_value:value}),redirect:"error",signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error("binding_unavailable");
  return r.json();
 }
 async function school(op:string){
  const r=await fetch(projectUrl+"/rest/v1/rpc/flo_next_school",{method:"POST",headers,body:JSON.stringify({p_account:accountId,p_op:op}),redirect:"error",signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error("permission_unavailable");
  return r.json();
 }
 if(body.action==="icloud_status")return {...await rpc("status"),schoolEnabled:(await school("status")).enabled};
 if(body.action==="inbox_enable"||body.action==="inbox_disable")return school(body.action==="inbox_enable"?"enable_inbox":"disable");
 if(body.action==="icloud_disconnect")return rpc("disconnect");
 if(body.action==="personal_week"){
  const b=await rpc("read");if(!b)return null;
  return {...await selectedWeek({email:b.email,app_password:b.password,calendar_ids:[b.calendar_id]},body.week),source:"icloud_direct"};
 }
 const email=body.email?.trim(),mail=body.mail?.trim()||email;
 const password=body.password?.trim();
 const address=(v:unknown)=>typeof v==="string"&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
 if(!address(email)||!address(mail)||typeof password!=="string"||!/^[a-zA-Z]{4}(?:-[a-zA-Z]{4}){3}$/.test(password))return {error:"format"};
 const [calendar,inbox]=await Promise.allSettled([discover(email,password),checkInbox({email:mail,password})]);
 if(calendar.status!=="fulfilled")return {error:"calendar_auth"};
 const matches=calendar.value.filter(x=>x.name.trim().toLowerCase()==="home");
 if(matches.length!==1)return {error:"calendar_name"};
 if(inbox.status!=="fulfilled"||inbox.value.status!=="connected")return {error:"mail_auth"};
 if(!await authorize())throw Error("denied");
 return rpc("save",{email,mail_email:mail,password,calendar_id:matches[0].id});
}
