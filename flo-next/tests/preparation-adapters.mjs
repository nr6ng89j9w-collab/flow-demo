import {readFileSync} from "node:fs";
const bundle=JSON.parse(readFileSync(new URL("../backend/memory-routine-core-candidate.json",import.meta.url),"utf8"));
const source=readFileSync(new URL("../backend/preparation-adapters.mjs",import.meta.url),"utf8");

async function testAdapters(bundle,source){
 const strip=s=>s.replace(/^import .*;\s*$/gm,"").replace(/\bexport\s+(?=(?:async\s+)?function|const|class|\{)/g,"").replace(/^\s*\{[^;\n]+};\s*$/gm,"");
 const projNames=["studioWeekEnd","projectMemory","projectMail","projectOpenFollowups","studioJobSnapshot","studioJobAnswer","studioPromotionPreparation","studioPriorityFacts","studioPriorityBasis"];
 const proj=new Function(strip(bundle.shared["projections.mjs"])+"\nreturn {"+projNames.join(",")+"};")();
 const makeReadAdapters=new Function(...projNames,strip(bundle.shared["adapters.mjs"])+"\nreturn makeReadAdapters;")(...projNames.map(k=>proj[k]));
 const {makePreparationStore,makePreparationReader}=new Function(strip(source)+"\nreturn {makePreparationStore,makePreparationReader};")();
 const accountId="12345678-1234-4234-8234-123456789abc",jobId="12345678-1234-4234-8234-123456789abd",leaseId="12345678-1234-4234-8234-123456789abe",taskId="12345678-1234-4234-8234-123456789abf";
 const now=Date.parse("2026-12-08T14:00:00Z"),k={accountId,jobId,leaseId},checks=[];
 const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label)};
 let queries=[];
 const store=makePreparationStore({query:async(sql,args)=>{queries.push({sql,args});return sql.includes("prep_scan")?{rows:[{account_id:accountId,job_id:jobId}]}:{rows:[{value:true}]}}});
 await store.authorize(k);check(queries.at(-1).sql.includes("prep_authorize($1::uuid,$2::uuid,$3::uuid)")&&queries.at(-1).args.join()===[accountId,jobId,leaseId].join(),"Store uses fixed parameterized lease queries");
 await store.memory(k);check(queries.at(-1).sql.includes("prep_memory")&&queries.at(-1).args[2]===leaseId,"Memory read carries lease");
 await store.finish({...k,result:{status:"answered"}});check(JSON.parse(queries.at(-1).args[3]).status==="answered","Result serialized as parameter");
 let denied=false;try{await store.cancel({...k,confirmed:false})}catch{denied=true}
 check(denied,"Cancellation confirmation required");
 denied=false;try{await store.schedule(accountId,{confirmed:false})}catch{denied=true}check(denied,"Schedule confirmation required");
 const rows=await store.scan(1);check(rows.length===1&&rows[0].jobId===jobId,"Scan returns typed job keys");
 denied=false;try{await store.scan(100)}catch{denied=true}check(denied,"Store scan bounded");
 denied=false;try{await store.lease({accountId:"not-uuid",jobId})}catch{denied=true}check(denied,"Malformed account key rejected");
 const call={tool:"studio_bookings",window:"tomorrow",instructor:"",day:""};
 const grant={accountId,kind:"studio_check",window:"tomorrow",enabled:true,background:true,sources:{studio:true,memory:true},backgroundSources:{studio:true,memory:true}};
 const fixture={arketa:"connected",checked_at:new Date(now).toISOString(),schedule:{start:new Date(now).toISOString(),end:new Date(now+7*86400000).toISOString(),has_more:false,invalid:0,outside:0,records:[{start_time:"2026-12-09T15:00:00Z",promotion_class:"Pilates Reformer",booked:2,capacity:10}]}};
 function scenario(o={}){
  const counts={provider:0,credential:0,memory:0};let g={...grant};
  const live={authorize:async()=>o.revokeAfterRead&&(counts.provider+counts.memory)>0?null:g,memory:async()=>{counts.memory++;return o.notes??[{category:"business",content:"Synthetic direct booking preference",updated_at:new Date(now).toISOString()}]}};
  const reader=makePreparationReader({store:live,credentialFor:async a=>{counts.credential++;return {accountId:o.wrongCredential?"00000000-0000-4000-8000-000000000000":a,partnerId:"synthetic",apiKey:"synthetic-not-a-real-key"}},makeArketaStudioTransport:({authorize})=>({connection:async(action,args)=>{if(action!=="studio_promotion_snapshot"||Object.keys(args).length||!await authorize())throw Error("Unexpected provider call");counts.provider++;return fixture}}),makeReadAdapters,clock:()=>now});
  return {reader,counts,setGrant:x=>{g=x}};
 }
 let s=scenario(),r=await s.reader({...k,call,requestedAt:now});
 check(r.status==="available"&&r.facts.sessions.length===1&&r.facts.sessions[0].open===8&&s.counts.provider===1,"Actual existing projection used for approved studio read");
 s=scenario();r=await s.reader({...k,call:{...call,window:"today"},requestedAt:now});
 check(r.status==="unavailable"&&s.counts.provider===0&&s.counts.credential===0,"Out-of-scope date blocked before credentials");
 s=scenario();r=await s.reader({...k,call:{...call,tool:"studio_promotion"},requestedAt:now});
 check(r.status==="unavailable"&&s.counts.provider===0,"Unapproved draft blocked");
 s=scenario();r=await s.reader({...k,call:{...call,tool:"memory",window:"decision_preferences"},requestedAt:now});
 check(r.status==="available"&&r.facts.notes.length===1&&s.counts.memory===1&&s.counts.credential===0&&s.counts.provider===0,"Memory uses lease-bound source without Arketa credentials");
 s=scenario({notes:[{category:"identity",content:"Synthetic unrelated identity",updated_at:new Date(now).toISOString()}]});r=await s.reader({...k,call:{...call,tool:"memory",window:"decision_preferences"},requestedAt:now});
 check(r.status==="unavailable","Unexpected memory category rejected");
 s=scenario();s.setGrant({...grant,backgroundSources:{studio:true,memory:false}});r=await s.reader({...k,call:{...call,tool:"memory",window:"decision_preferences"},requestedAt:now});
 check(r.status==="unavailable"&&s.counts.memory===0,"Memory denial before retrieval");
 s=scenario({wrongCredential:true});r=await s.reader({...k,call,requestedAt:now});
 check(r.status==="unavailable"&&s.counts.provider===0,"Cross-account credential rejected");
 s=scenario({revokeAfterRead:true});r=await s.reader({...k,call,requestedAt:now});
 check(r.status==="unavailable"&&s.counts.provider===1,"Consent rechecked after provider read");
 s=scenario();s.setGrant({...grant,kind:"studio_draft"});r=await s.reader({...k,call:{...call,tool:"studio_promotion"},requestedAt:now});
 check(r.status==="available"&&r.drafts.length===1,"Explicit draft uses original draft projection");
 return checks;
}

const checks=await testAdapters(bundle,source);for(const c of checks)console.log("PASS "+c);console.log(checks.length+" preparation adapter checks passed");
