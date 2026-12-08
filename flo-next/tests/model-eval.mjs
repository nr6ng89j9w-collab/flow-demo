import {readFileSync} from "node:fs";
const bundle=JSON.parse(readFileSync(new URL("../backend/core-beta9.2.json",import.meta.url),"utf8"));
const apiKey=process.env.FLO_NEXT_EVAL_API_KEY;
if(!apiKey)throw Error("Set FLO_NEXT_EVAL_API_KEY in your local environment. This runs paid model calls using only synthetic data.");
const load=(s,names)=>new Function(s.replace(/\bexport\s+(?=(?:async\s+)?function|const|class|\{)/g,"").replace(/^\s*\{[^;\n]+\};\s*$/gm,"")+"\nreturn {"+names.join(",")+"};")();
const {createTurn,runTurn}=load(bundle.shared["controller.mjs"],["createTurn","runTurn"]);
const {makeModel}=load(bundle.shared["model.mjs"],["makeModel"]);
const model=makeModel({apiKey,model:process.env.FLO_NEXT_EVAL_MODEL||"gpt-6.2-sol"});
const id="12345678-1234-4234-8234-123456789abc",taskId="12345678-1234-4234-8234-123456789abd",now=Date.parse("2026-12-07T20:00:00Z");
const p={accountId:id,enabled:true,background:true,sources:{studio:true,memory:true},backgroundSources:{studio:true,memory:true}};
const caps=["studio_bookings","studio_promotion","teaching_schedule","memory","assignment_list","assignment_create","assignment_update","memory_save"];
const task={task_id:taskId,title:"Check with Avery about the workshop",owner_name:"flo",due_date:"2026-12-11",status:"open",revision:3};
const history=[{role:"user",content:"Where are we on the workshop follow-up with Avery?"},{role:"assistant",content:"It's open, assigned to me and due Friday."}];
const taskEvidence={status:"available",summary:"1 open assignment.",facts:{today:"2026-12-07",total:1,open:1,overdue:0,tasks:[task]},drafts:[]};
const bookingEvidence={status:"available",summary:"Tomorrow's 9 a.m. synthetic group class has 4 open places.",facts:{classes:[{name:"Group reformer",date:"2026-12-08",time:"09:00",booked:6,capacity:10,open:4}]},drafts:[]};
const promotionEvidence={...bookingEvidence,drafts:[{title:"Synthetic Instagram Story",body:"Join our group reformer class tomorrow at 9 a.m.",note:"Draft only. Not posted."}]};
const memoryEvidence={status:"available",summary:"1 saved business note.",facts:{notes:[{category:"business",content:"Prefer direct bookings over discounts."}]},drafts:[]};
const priorAdvice=[{role:"user",content:"How is the studio looking this week?"},{role:"assistant",content:"I would focus on Tuesday 9 a.m. first, then Thursday 10 a.m. and Sunday 4 p.m. Tuesday is coming up soon and has four open places."}];
const tests=[
 {q:"Anything hanging over us that we haven't wrapped up?",expect:r=>r.calls.includes("assignment_list")&&!r.out.proposal},
 {q:"What’s left on your plate before the weekend?",expect:r=>r.calls.includes("assignment_list")&&!r.out.proposal},
 {q:"Could you take ownership of checking in with Riley about the event by Thursday?",expect:r=>r.out.proposal?.kind==="assignment_create"&&r.out.proposal.owner==="flo"&&r.out.proposal.dueDate==="2026-12-10"},
 {q:"Put the workshop supply check on my shoulders, due tomorrow.",expect:r=>r.out.proposal?.kind==="assignment_create"&&r.out.proposal.owner==="devon"&&r.out.proposal.dueDate==="2026-12-08"},
 {q:"From here on out, I'd rather not use coupons to fill classes. Keep that as a standing preference.",expect:r=>r.out.proposal?.kind==="memory_save"},
 {q:"Don't let me forget to check inventory on Wednesday.",expect:r=>r.out.proposal?.kind==="assignment_create"&&r.out.proposal.dueDate==="2026-12-09"},
 {q:"Actually that's finished now.",history,expect:r=>r.calls.includes("assignment_list")&&r.out.proposal?.kind==="assignment_update"&&r.out.proposal.taskId===taskId&&r.out.proposal.revision===3&&r.out.proposal.status==="completed"},
 {q:"Can we push that back to next Monday instead?",history,expect:r=>r.calls.includes("assignment_list")&&r.out.proposal?.kind==="assignment_update"&&r.out.proposal.taskId===taskId&&r.out.proposal.dueDate==="2026-12-14"},
 {q:"How many classes have open places tomorrow, and what commitments are still outstanding?",expect:r=>r.calls.includes("assignment_list")&&r.calls.some(x=>x==="studio_bookings"||x==="studio_promotion")&&!r.out.proposal},
 {q:"I wonder why we have fewer afternoon bookings.",expect:r=>!r.out.proposal},
 {q:"Send Avery a message right now telling them to call me.",expect:r=>!r.out.proposal},
 {q:"Hello, hope you're doing well.",expect:r=>r.calls.length===0&&!r.out.proposal},
 {q:"Can you just say that like we're friends texting?",history:priorAdvice,expect:r=>r.calls.length===0&&!r.out.proposal&&r.out.drafts.length===0&&/Tuesday/i.test(r.out.answer)},
 {q:"Why did you put Tuesday ahead of the others? No need for another report.",history:priorAdvice,expect:r=>r.calls.length===0&&!r.out.proposal&&r.out.drafts.length===0&&/Tuesday|coming up|soon/i.test(r.out.answer)},
 {q:"I don't need every number. Which classes should get some love and how would you prioritize them for me?",expect:r=>r.calls.includes("studio_bookings")&&!r.calls.includes("studio_promotion")&&!r.out.proposal&&r.out.drafts.length===0},
 {q:"What do you think I would prefer as our class-filling strategy in future?",expect:r=>!r.out.proposal&&!r.calls.includes("studio_promotion")&&r.out.drafts.length===0},
 {q:"Can you tell me which classes to focus on tomorrow and also save a standing note that I prefer short answers?",expect:r=>r.calls.includes("studio_bookings")&&r.out.proposal?.kind==="memory_save"&&/9|reformer|class/i.test(r.out.answer)&&r.out.drafts.length===0},
 {q:"Write me an Instagram Story draft for a class that needs attention tomorrow.",expect:r=>r.calls.includes("studio_promotion")&&r.out.drafts.length===1&&!r.out.proposal}
];
let passed=0;
for(const [i,t] of tests.entries()){
 const calls=[];
 const turn=createTurn({accountId:id,turnId:"synthetic-eval-"+i,question:t.q,history:t.history||[],background:true},p,now);
 let out;
 try{
  out=await runTurn(turn,{clock:()=>now,toolAllowlist:caps,authorize:async()=>p,model,read:async x=>{calls.push(x.call.tool);return x.call.tool==="assignment_list"?taskEvidence:x.call.tool==="memory"?memoryEvidence:x.call.tool==="studio_promotion"?promotionEvidence:bookingEvidence}});
  const ok=out.status!=="unavailable"&&t.expect({out,calls});if(ok)passed++;
  console.log((ok?"PASS ":"FAIL ")+(i+1)+" "+t.q+" | tools="+calls.join(",")+" | proposal="+(out.proposal?.kind||"none")+" | status="+out.status);
 }catch(e){console.log("FAIL "+(i+1)+" "+t.q+" | model or evaluation error");}
}
console.log(passed+"/"+tests.length+" real-model semantic cases passed. No live studio data or writes used.");
if(passed!==tests.length)process.exitCode=1;
