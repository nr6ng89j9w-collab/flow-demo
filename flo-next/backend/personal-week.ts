import { DOMParser } from "npm:@xmldom/xmldom@0.9.12";
const DAV="DAV:", CAL="urn:ietf:params:xml:ns:caldav";
class ConnectionError extends Error {constructor(public kind:string){super(kind);}}
function safeUrl(value:string,base="https://caldav.icloud.com/"){
 const u=new URL(value,base);
 if(u.protocol!=="https:"||u.username||u.password||u.port||u.hash||u.search||! /^(?:p[0-9]+-)?caldav\.icloud\.com$/.test(u.hostname))throw new ConnectionError("unexpected_provider_address");
 return u;
}
async function boundedText(r:Response,max=1024*1024){
 const reader=r.body?.getReader(); if(!reader)throw new ConnectionError("invalid_response");
 const decoder=new TextDecoder();let n=0,s="";
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max)throw new ConnectionError("response_too_large");s+=decoder.decode(value,{stream:true});}return s+decoder.decode();}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function parseXml(s:string){
 if(/<!DOCTYPE|<!ENTITY/i.test(s))throw new ConnectionError("invalid_xml");
 let invalid=false;
 const doc=new DOMParser({onError:()=>{invalid=true;}}).parseFromString(s,"application/xml");
 if(invalid||doc.documentElement?.namespaceURI!==DAV||doc.documentElement?.localName!=="multistatus")throw new ConnectionError("invalid_xml");
 return doc;
}
function children(node:any,ns:string,name:string):any[]{
 return Array.from(node?.childNodes??[]).filter((x:any)=>x.nodeType===1&&x.namespaceURI===ns&&x.localName===name);
}
function props(node:any){
 return children(node,DAV,"propstat").filter(x=>/\s200(?:\s|$)/.test(children(x,DAV,"status")[0]?.textContent??"")).flatMap(x=>children(x,DAV,"prop"));
}
function property(node:any,ns:string,name:string){return props(node).flatMap(x=>children(x,ns,name))[0];}
const value=(x:any)=>String(x?.textContent??"").trim();
function hrefProperty(doc:any,ns:string,name:string){
 for(const row of children(doc.documentElement,DAV,"response")){
  const href=value(children(property(row,ns,name),DAV,"href")[0]);
  if(href)return href;
 }
 throw new ConnectionError("discovery_incomplete");
}
function envelope(names:string){return '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>'+names+'</d:prop></d:propfind>';}
async function propfind(url:URL,depth:"0"|"1",body:string,auth:string,signal:AbortSignal,method:"PROPFIND"|"REPORT"="PROPFIND"){
 for(let i=0;i<4;i++){
  const res=await fetch(url,{method,headers:{Authorization:auth,Depth:depth,"Content-Type":"application/xml; charset=utf-8",Accept:"application/xml,text/xml"},body,redirect:"manual",signal});
  if([301,302,307,308].includes(res.status)){const location=res.headers.get("location");await res.body?.cancel();if(!location)throw new ConnectionError("invalid_redirect");url=safeUrl(location,url.href);continue;}
  if(res.status===401||res.status===403){await res.body?.cancel();throw new ConnectionError("authorization_rejected");}
  if(res.status!==207){await res.body?.cancel();throw new ConnectionError("provider_unavailable");}
  return {doc:parseXml(await boundedText(res)),url};
 }
 throw new ConnectionError("too_many_redirects");
}
export async function discover(email:string,password:string){
 const auth="Basic "+btoa(String.fromCharCode(...new TextEncoder().encode(email+":"+password)));
 const signal=AbortSignal.timeout(22000);
 const p=await propfind(safeUrl("/"),"0",envelope("<d:current-user-principal/>"),auth,signal);
 const h=await propfind(safeUrl(hrefProperty(p.doc,DAV,"current-user-principal"),p.url.href),"0",envelope("<c:calendar-home-set/>"),auth,signal);
 const home=safeUrl(hrefProperty(h.doc,CAL,"calendar-home-set"),h.url.href);
 const listing=await propfind(home,"1",envelope("<d:displayname/><d:resourcetype/><c:supported-calendar-component-set/>"),auth,signal);
 const calendars: {id:string,name:string,url:URL}[]=[];const seen=new Set<string>();
 for(const row of children(listing.doc.documentElement,DAV,"response")){
  if(!children(property(row,DAV,"resourcetype"),CAL,"calendar").length)continue;
  const set=property(row,CAL,"supported-calendar-component-set");
  if(set&&!children(set,CAL,"comp").some(x=>x.getAttribute("name")==="VEVENT"))continue;
  const href=value(children(row,DAV,"href")[0]);if(!href)continue;
  const u=safeUrl(href,listing.url.href);
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(u.href)));
  const id=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  if(seen.has(id))continue;seen.add(id);
  calendars.push({id,url:u,name:(value(property(row,DAV,"displayname"))||"Unnamed calendar").slice(0,160)});
  if(calendars.length>100)throw new ConnectionError("too_many_calendars");
 }
 return calendars;
}
function localDay(d){const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(d);return ["year","month","day"].map(k=>p.find(x=>x.type===k).value).join("-");}
function plusDay(d,n){return new Date(Date.parse(d+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);}
function parseCalDate(v,p){
 const m=/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v);if(!m)return null;
 const day=m[1]+"-"+m[2]+"-"+m[3];const d=new Date(day+"T00:00:00Z");if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==day)return null;
 if(!m[4])return {kind:"date",value:day};
 if(+m[4]>23||+m[5]>59||+m[6]>59)return null;
 const clock=m[4]+":"+m[5]+":"+m[6];
 if(m[7])return {kind:"utc",value:day+"T"+clock+"Z"};
 if(/(?:^|;)TZID=/i.test(p))return null;
 return {kind:"floating",value:day+"T"+clock};
}
function splitEvents(raw){
 const lines=raw.replace(/\r\n[ \t]|\n[ \t]|\r[ \t]/g,"").split(/\r\n|\r|\n/);let depth=0,ev=null;const events=[];
 for(const line of lines){
  if(/^BEGIN:VEVENT$/i.test(line)){if(ev)throw Error("nested event");ev={};depth=1;continue;}
  if(!ev)continue;
  if(/^BEGIN:/i.test(line)){depth++;continue;}
  if(/^END:/i.test(line)){depth--;if(depth===0){if(!/^END:VEVENT$/i.test(line))throw Error("bad component");events.push(ev);ev=null;}continue;}
  if(depth!==1)continue;
  let quoted=false,i=0;for(;i<line.length;i++){if(line[i]==='"')quoted=!quoted;else if(line[i]===":"&&!quoted)break;}
  if(i===line.length)continue;const key=line.slice(0,i).split(";")[0].toUpperCase();if(!["UID","SUMMARY","DTSTART","DTEND","DURATION","STATUS","RRULE","RDATE","EXDATE","RECURRENCE-ID"].includes(key))continue;
  if(!Object.hasOwn(ev,key))ev[key]={p:line.slice(0,i),v:line.slice(i+1)};
 }
 if(ev)throw Error("unfinished event");return events;
}
function normalizeEvent(ev,cal,from,to){
 if(ev.STATUS?.v.toUpperCase()==="CANCELLED")return {skip:true};
 if(ev.RRULE||ev.RDATE||ev.EXDATE||!ev.UID||!ev.DTSTART)return {unsupported:true};
 const start=parseCalDate(ev.DTSTART.v,ev.DTSTART.p);if(!start)return {unsupported:true};
 let end=ev.DTEND?parseCalDate(ev.DTEND.v,ev.DTEND.p):null;
 if(ev.DTEND&&!end||end&&end.kind!==start.kind||!end&&ev.DURATION)return {unsupported:true};
 if(!end)end={kind:start.kind,value:start.kind==="date"?plusDay(start.value,1):start.value};
 if(end.value<start.value||start.kind==="date"&&end.value===start.value)return {unsupported:true};
 const startDay=start.kind==="utc"?localDay(new Date(start.value)):start.value.slice(0,10);
 const endDay=end.kind==="utc"?localDay(new Date(end.value)):end.value.slice(0,10);
 const lastDay=end.value===start.value?startDay:start.kind==="date"?plusDay(endDay,-1):end.kind==="utc"?localDay(new Date(Date.parse(end.value)-1)):end.value.endsWith("T00:00:00")?plusDay(endDay,-1):endDay;
 if(lastDay<from||startDay>=to)return {skip:true};
 const title=(ev.SUMMARY?.v??"Untitled event").replace(/\\([nN,;\\])/g,(_,x)=>x.toLowerCase()==="n"?" ":x).replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,200)||"Untitled event";
 return {item:{calendar:cal.name,calendar_id:cal.id,title,start:start.value,end:end.value,kind:start.kind,start_day:startDay,last_day:lastDay},key:cal.id+"|"+ev.UID.v+"|"+start.value};
}
async function readEvents(calendars:{id:string,name:string,url:URL}[],email:string,password:string,day:string){
 const from=day,to=plusDay(from,7);
 // One day padding covers all-day and floating dates; precise local filtering follows.
 const start=plusDay(from,-1).replaceAll("-","")+"T000000Z",end=plusDay(to,1).replaceAll("-","")+"T000000Z";
 const body='<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data><c:expand start="'+start+'" end="'+end+'"/></c:calendar-data></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="'+start+'" end="'+end+'"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>';
 const auth="Basic "+btoa(String.fromCharCode(...new TextEncoder().encode(email+":"+password)));
 const signal=AbortSignal.timeout(25000),items:any[]=[],failed:string[]=[];let skipped=0,limited=calendars.length>12;
 const seen=new Set<string>();
 for(let i=0;i<Math.min(calendars.length,12);i+=3){
  await Promise.all(calendars.slice(i,Math.min(i+3,12)).map(async cal=>{
   try{
    const result=await propfind(cal.url,"1",body,auth,signal,"REPORT");
    for(const row of children(result.doc.documentElement,DAV,"response")){
     const data=property(row,CAL,"calendar-data");if(!data){skipped++;continue;}
     try{
      const components=splitEvents(value(data));if(!components.length){skipped++;continue;}
      for(const ev of components){
       const n=normalizeEvent(ev,cal,from,to);
       if(n.unsupported){skipped++;continue;}if(!n.item||seen.has(n.key))continue;seen.add(n.key);
       if(items.length>=500){limited=true;continue;}if(n.item.kind==='utc'&&!ev['RECURRENCE-ID']&&/^flo-[a-f0-9]{64}$/.test(ev.UID?.v??''))n.item.manage_uid=ev.UID.v;items.push(n.item);
      }
     }catch{skipped++;}
    }
   }catch{failed.push(cal.name);}
  }));
 }
 items.sort((a,b)=>a.start_day.localeCompare(b.start_day)||a.start.localeCompare(b.start)||a.title.localeCompare(b.title));
 return {events:items,from,to,failed_calendars:failed,skipped,limited,complete:!failed.length&&!skipped&&!limited,checked_at:new Date().toISOString()};
}
export async function personalWeek(accountId:string,start:string){
 const binding=JSON.parse(Deno.env.get("FLO_NEXT_PERSONAL_CALENDARS")??"{}")[accountId];
 if(!binding)return {status:"unlinked",events:[]};
 if(!Array.isArray(binding.calendar_ids)||!binding.calendar_ids.length)throw Error("calendar_selection_required");
 return selectedWeek(binding,start);
}
export async function selectedWeek(binding:any,start:string){
 const all=await discover(binding.email,binding.app_password);
 const selected=all.filter(x=>binding.calendar_ids.includes(x.id));
 if(!selected.length)throw Error("calendar_unavailable");
 const result=await readEvents(selected,binding.email,binding.app_password,start);
 return {status:result.complete&&selected.length===binding.calendar_ids.length?"ready":"partial",events:result.events.map(({title,start,end,start_day,last_day,kind})=>({title,start,end,start_day,last_day,kind}))};
}

