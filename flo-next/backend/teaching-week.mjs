import {projectTeachingDay} from "./arketa-studio.mjs";
const dayMs=86400000;
const okc=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"});
const plus=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*dayMs).toISOString().slice(0,10);
function midnight(d){
 const base=Date.parse(d+"T00:00:00Z");
 return [5,6].map(h=>base+h*3600000).find(ms=>okc.format(ms)===d);
}
export function validWeek(d){
 const ms=typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)?Date.parse(d+"T00:00:00Z"):NaN;
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===d&&new Date(ms).getUTCDay()===1&&Math.abs(ms-Date.now())<370*dayMs;
}
export async function teachingWeek(credential,startDay){
 const now=Date.now(),start=midnight(startDay),end=midnight(plus(startDay,7));
 const query=new URLSearchParams({limit:"100",start_date:new Date(start).toISOString(),end_date:new Date(end).toISOString()});
 const url="https://us-central1-sutra-prod.cloudfunctions.net/partnerApi/v0/"+encodeURIComponent(credential.partnerId)+"/classes?"+query;
 const res=await fetch(url,{headers:{Authorization:"Bearer "+credential.apiKey},redirect:"error",signal:AbortSignal.timeout(12000)});
 if(!res.ok)throw Error("schedule_unavailable");
 const data=await res.json();
 if(!Array.isArray(data?.items)||data.items.length>100||data.error||data.success===false)throw Error("schedule_unavailable");
 let partial=data.pagination?.hasMore!==false;
 const events=[],ids=new Set();
 for(let i=0;i<7;i++){
  const day=plus(startDay,i),a=midnight(day),b=midnight(plus(day,1));
  const items=data.items.filter(row=>{
   if(row?.deleted===true||row?.canceled===true)return false;
   const t=Date.parse(row?.start_time);
   if(!Number.isFinite(t)||!row?.instructor_name||row.deleted!==false||row.canceled!==false)partial=true;
   return t>=a&&t<b;
  });
  for(const row of items)if(row.instructor_name?.trim().toLowerCase()==="devon wood"){
   const keys=row.instructor_ids??[row.instructor_id];
   if(Array.isArray(keys))for(const k of keys)if(k)ids.add(k);
  }
  const r=projectTeachingDay({...data,items},{day,instructor:"Devon Wood",start:a,end:b,requestedAt:now},Date.now());
  if(r.status==="ambiguous")throw Error("instructor_ambiguous");
  if(r.status==="available"){
   if(!r.complete)partial=true;
   for(const c of r.classes)events.push({title:c.name||"Teaching session",start:c.start,end:c.end,start_day:day,last_day:day,kind:"utc"});
  }else if(r.status!=="unmatched"||items.some(row=>row.instructor_name?.trim().toLowerCase()==="devon wood"))partial=true;
 }
 if(ids.size>1)throw Error("instructor_ambiguous");
 return {events,status:partial?"partial":"ready"};
}
