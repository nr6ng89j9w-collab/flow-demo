import {readFileSync} from "node:fs";
const bundle=JSON.parse(readFileSync(new URL("../backend/memory-routine-core-candidate.json",import.meta.url),"utf8"));
const worker=readFileSync(new URL("../backend/preparation-worker.mjs",import.meta.url),"utf8");

async function testPreparation(bundle,worker){
 const load=(s,names)=>new Function(s.replace(/\bexport\s+(?=(?:async\s+)?function|const|class|\{)/g,"").replace(/^\s*\{[^;\n]+\};\s*$/gm,"")+"\nreturn {"+names.join(",")+"};")();
 const core=load(bundle.shared["controller.mjs"],["createTurn","runTurn"]),{makePreparationWorker}=load(worker,["makePreparationWorker"]);
 const now=Date.parse("2026-12-08T14:00:00Z"),accountId="12345678-1234-4234-8234-123456789abc",jobId="12345678-1234-4234-8234-123456789abd",taskId="12345678-1234-4234-8234-123456789abe",leaseId="12345678-1234-4234-8234-123456789abf";
 const key={accountId,jobId};
 const base={accountId,jobId,taskId,taskRevision:3,epoch:1,contextRevision:2,kind:"studio_check",window:"tomorrow",objective:"Prepare a short summary of the studio.",includeMemory:false,runAt:new Date(now-1000).toISOString(),leaseId,leaseUntil:new Date(now+120000).toISOString(),attempt:1};
 const perms={accountId,epoch:1,contextRevision:2,enabled:true,background:true,sources:{studio:true,memory:true,organizer:true,email:true},backgroundSources:{studio:true,memory:true,organizer:true,email:true},emailApproved:true};
 const call={tool:"studio_bookings",window:"tomorrow",instructor:"",day:""},promo={...call,tool:"studio_promotion"},mem={...call,tool:"memory",window:"decision_preferences"};
 const plan=(...calls)=>({kind:"read",answer:"",calls,proposal:null,after_read:null});
 const compose={answer:"Tomorrow's morning class could use some love.",proposal:null};
 const checks=[];
 function check(ok,label){if(!ok)throw Error(label);checks.push(label)}
 function scenario(o={}){
  const events=[],results=[];let authCount=0;
  const store={
   lease:async()=>{events.push("lease");return o.job===undefined?{...base}:o.job},
   authorize:async()=>{events.push("authorize");return o.auth?o.auth(++authCount,events):perms},
   finish:async x=>{events.push("finish");results.push(x.result);if(o.finishThrows)throw Error("network");return o.receipt??{jobId,committed:true,state:"prepared"}},
   release:async x=>{events.push(x.retry?"retry":"fail");return true},
   scan:async()=>o.scan??[key]
  };
  const model=async x=>{events.push(x.phase);if(x.input.allowed_tools.some(t=>["assignment_create","assignment_update","memory_save","organizer","email_review"].includes(t.name)))throw Error("Forbidden capability");return x.phase==="plan"?(o.plan??plan(call)):(o.compose??compose)};
  const read=async r=>{events.push("read:"+r.call.tool+":"+r.call.window);if(o.readThrows)throw Error("source");return {status:"available",summary:"Synthetic verified data.",facts:{open:5},drafts:r.call.tool==="studio_promotion"?[{title:"Synthetic draft",body:"Draft only.",note:"Nothing sent."}]:[]}};
  return {instance:makePreparationWorker({core,store,model,read,clock:()=>now}),events,results};
 }
 async function run(o={}){const s=scenario(o);return {...s,out:await s.instance.work(key)}}
 let s=await run();check(s.out.state==="prepared"&&s.events.includes("plan")&&s.events.includes("compose")&&s.events.includes("read:studio_bookings:tomorrow"),"Same central controller for approved preparation");
 check(s.results.length===1&&!Object.hasOwn(s.results[0],"proposal")&&s.results[0].drafts.length===0,"Summary has no proposal or draft");
 for(const [label,job] of [["Early due time",{...base,runAt:new Date(now+10000).toISOString()}],["Expired lease",{...base,leaseUntil:new Date(now-100).toISOString()}],["Wrong account",{...base,accountId:"00000000-0000-4000-8000-000000000000"}]]){
  s=await run({job});check(s.out.state==="invalid_lease_receipt"&&!s.events.includes("plan"),label+" rejected");
 }
 s=await run({job:null});check(s.out.state==="not_due_or_unavailable"&&s.events.join()==="lease","No lease runs nothing");
 s=await run({auth:()=>null});check(s.out.state==="failed"&&!s.events.includes("plan"),"Revoked approval prevents work");
 for(const [label,c] of [["Wrong date scope",{...call,window:"today"}],["Unapproved email",{...call,tool:"email_review",window:"recent"}],["Unapproved memory",mem],["Unrequested draft",promo]]){
  s=await run({plan:plan(c)});check(s.out.state==="released"&&!s.events.some(x=>x.startsWith("read:"))&&!s.events.includes("finish"),label+" cannot reach a provider");
 }
 s=await run({job:{...base,includeMemory:true},plan:plan(call,mem)});check(s.out.state==="prepared"&&s.events.includes("read:memory:decision_preferences"),"Explicit memory scope available");
 s=await run({job:{...base,includeMemory:true},auth:()=>({...perms,backgroundSources:{...perms.backgroundSources,memory:false}}),plan:plan(call,mem)});check(s.out.state==="failed"&&!s.events.includes("plan"),"Revoked memory scope denies work");
 s=await run({job:{...base,includeMemory:true},plan:plan(call,{...mem,window:"identity"})});check(s.out.state==="released"&&s.events.includes("read:studio_bookings:tomorrow")&&!s.events.includes("read:memory:identity")&&!s.events.includes("finish"),"Unapproved memory category blocked; out-of-scope receipt not stored");
 s=await run({auth:(_,events)=>events.some(v=>v.startsWith("read:"))?null:perms});check(s.out.state==="failed"&&!s.events.includes("finish"),"Mid-read revocation blocks delivery");
 s=await run({plan:{kind:"answer",answer:"All done.",calls:[],proposal:null,after_read:null}});check(s.out.state==="released"&&!s.events.includes("finish"),"Model-only success claim rejected");
 s=await run({job:{...base,kind:"studio_draft"},plan:plan(promo)});check(s.out.state==="prepared"&&s.results[0].drafts.length===1,"Explicit scheduled draft retained");
 s=await run({plan:{kind:"propose",answer:"",calls:[],proposal:{kind:"memory_save",content:"Synthetic",category:"business"},after_read:null}});check(s.out.state==="released"&&!s.events.includes("finish"),"Scheduled work cannot create memory proposal");
 s=await run({readThrows:true});check(s.out.state==="released"&&!s.events.includes("finish"),"Provider failure releases bounded retry");
 s=await run({receipt:{jobId:"00000000-0000-4000-8000-000000000000",committed:true,state:"prepared"}});check(s.out.state==="commit_not_confirmed"&&!s.events.includes("retry"),"Wrong result receipt not accepted");
 s=await run({finishThrows:true});check(s.out.state==="commit_not_confirmed"&&!s.events.includes("retry"),"Uncertain commit not replayed");
 let t=scenario(),r=await t.instance.tick(1);check(r.length===1&&r[0].state==="prepared","Bounded worker scan");
 t=scenario({scan:[key,key]});let rejected=false;try{await t.instance.tick(2)}catch{rejected=true}check(rejected&&t.events.length===0,"Duplicate scan rejected");
 rejected=false;try{await t.instance.tick(100)}catch{rejected=true}check(rejected,"Unbounded batch rejected");
 return checks;
}

const checks=await testPreparation(bundle,worker);for(const c of checks)console.log("PASS "+c);console.log(checks.length+" preparation worker checks passed");
