import {documentId,readDocument} from "./mail-document.mjs";


async function extractSchedule(bytes:Uint8Array){
 const {extractText,getDocumentProxy}=await import("npm:unpdf@1.4.0");
 const pdf=await getDocumentProxy(bytes);
 try {
  if(pdf.numPages>12)throw Error("document_too_long");
  const {text}=await extractText(pdf,{mergePages:false});
  return text.join("\n");
 } finally {await pdf.destroy();}
}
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
  async recentMail(account:string,approvedDocument:string|null=null,allowed=async()=>false,requestedName:string|null=null,savedOnly=false){
   const context=account===Deno.env.get("FLO_NEXT_BETA_USER_ID")?
    {child:"Shepard (Shep)",school:"Westminster",grade:"third",studio:"The Pilates Collective",studioOwner:"Devon"}:{};
   const documentsRpc=(op:string,args:object)=>rpc("flo_next_approved_mail_document",{p_account:account,p_op:op,p_args:args});
   if(approvedDocument||requestedName){
    const saved=await documentsRpc("lookup",{id:approvedDocument,name:requestedName});
    if(saved&&await allowed())return {status:"available",summary:"Checked the approved copy of "+saved.document+".",facts:{accountContext:context,messages:[saved]},drafts:[]};
    if(savedOnly)return {status:"partial",summary:"No unique approved document matched that name.",facts:{messages:[]},drafts:[]};
   }
   const b=await call(account,"binding");
   const r=await checkInbox({email:b.mail_email,password:b.password},true,true);
   if(r.status!=="mail_preview"||!Array.isArray(r.rows))return {status:"unavailable"};
   const excerptLimit=Math.min(1600,Math.floor(8000/Math.max(1,r.rows.length)));
   const messages=r.rows.map((m:any)=>({key:m.message_key,from:m.from.slice(0,120),subject:m.subject.slice(0,140),date:m.date.slice(0,48),excerpt:m.preview.slice(0,excerptLimit)}));
   const matches=requestedName?r.rows.flatMap((row:any)=>(row.documents??[]).filter((doc:any)=>
    [row.subject,doc.label,new URL(doc.url).hostname].some(s=>s.normalize("NFKC").toLowerCase().includes(requestedName.normalize("NFKC").trim().toLowerCase())))
    .map((doc:any)=>({row,doc}))):[];
   if(matches.length===1)approvedDocument=await documentId(matches[0].row.message_key,matches[0].doc.url);
   const documents=[];
   for(const row of r.rows){
    for(const doc of row.documents??[]){
     const id=await documentId(row.message_key,doc.url);
     if(approvedDocument===id){
      if(!await allowed())return {status:"unavailable"};
      try{
       const excerpt=await readDocument(doc.url,extractSchedule);
       if(!await allowed())return {status:"unavailable"};
       await documentsRpc("store",{id,key:row.message_key,label:doc.label,subject:row.subject.slice(0,200),excerpt});
       return {status:"available",summary:"Read "+doc.label+" from Westminster.",facts:{accountContext:context,messages:[{key:row.message_key,subject:row.subject,date:row.date,document:doc.label,excerpt}]},drafts:[]};
      }catch{return {status:"partial",summary:"I couldn’t read that school PDF. I haven’t verified its dates.",facts:{messages:[]},drafts:[]};}
     }
     if(documents.length<12)documents.push({id,label:doc.label,messageKey:row.message_key});
    }
   }
   if(approvedDocument)return {status:"partial",summary:"That exact PDF is no longer in the recent messages I can verify.",facts:{messages:[]},drafts:[]};
   const known=documents.length?await documentsRpc("known",{ids:documents.map(d=>d.id)}):[];
   const approvedDocuments=documents.filter(d=>known.includes(d.id));
   return {status:messages.some((m:any)=>!m.excerpt)?"partial":"available",summary:"Reviewed the newest "+Math.min(20,r.inbox_count??0)+" inbox messages. Authentication notices are excluded.",facts:{accountContext:context,messages,approvedDocuments,documents:documents.filter(d=>!known.includes(d.id))},drafts:[]};
  },
  async approve(account:string,turn:string,lease:string,proposal:string,allowed:()=>Promise<boolean>){
   const args={turn,lease,proposal};
   const list=await call(account,"items",args);
   const b=await call(account,"binding");
   const cal=(await discover(b.email,b.password)).find(c=>c.id===b.calendar_id);
   if(!cal)throw Error("home_unavailable");
   const confirmed:string[]=[],unconfirmed:string[]=[];
   for(const [index,title] of list.titles.entries()){
    const itemArgs={...args,index};
    try{
     const record=await call(account,"claim",itemArgs);
     if(record.state!=="created"){
      const p=record.event;
      const instant=(time:string)=>resolveReminderWallTime(p.day,time,"America/Chicago");
      const event={messageKey:p.messageKey,title:p.title,start:p.time?instant(p.time):p.day,end:p.endTime?instant(p.endTime):p.time?null:new Date(Date.parse(p.day+"T00:00:00Z")+86400000).toISOString().slice(0,10)};
      const receipt=await putApprovedHomeEvent({accountId:account,calendar:cal,credentials:b,event,verifyExisting:true,
       authorize:async()=>await allowed()&&(await call(account,"check",itemArgs)).ready===true});
      if(receipt.status!=="created"&&receipt.status!=="verified")throw Error("creation_unconfirmed");
      await call(account,"finish",itemArgs);
     }
     confirmed.push(title);
    }catch{unconfirmed.push(title);}
   }
   if(list.titles.length>1)return {status:"group",confirmed,unconfirmed};
   if(!confirmed.length)throw Error("creation_unconfirmed");
   return {status:"created",title:confirmed[0]};
  }
 };
}
