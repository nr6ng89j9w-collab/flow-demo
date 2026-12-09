import { readFileSync } from "node:fs";
const bundle=JSON.parse(readFileSync(new URL("../backend/core-beta9.2.json",import.meta.url),"utf8"));
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");

async function regression(bundle,html){
 const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label)};
 const load=(s,names)=>new Function(s.replace(/\bexport\s+(?=(?:async\s+)?function|const|class|\{)/g,"").replace(/^\s*\{[^;\n]+\};\s*$/gm,"")+"\nreturn {"+names.join(",")+"};")();
 const {createTurn,runTurn}=load(bundle.shared["controller.mjs"],["createTurn","runTurn"]);
 const {projectMemory}=load(bundle.shared["projections.mjs"],["projectMemory"]);
 const {makeStageRpc}=load(bundle.shared["stage-rpc.mjs"],["makeStageRpc"]);
 const script=Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g),match=>match[1]).find(source=>source.includes('$("compose").addEventListener("submit"'));new Function(script);
 check(!/\b(?:parseTask|parseMemoryRequest|taskDate|studioDate)\b/.test(script),"No retired browser intent parsers");
 const start=script.indexOf('$("compose").addEventListener("submit"'),end=script.indexOf('$("assignmentsOpen").addEventListener',start);
 const handler=script.slice(start,end);
 const pump=script.slice(script.indexOf("function pump(){"),script.indexOf("function showHeld(){"));
 const transmit=script.slice(script.indexOf("async function transmit(){"),script.indexOf("function interruptCheck("));
 const submit=pump+"\n"+transmit+"\n"+handler;
 check(submit.includes('api({action:"submit",turnId:id,question:q,')&&!/proposeAssignment|proposeChatMemory|showAssignments|\.test\(\s*q\s*\)|q\.match/.test(submit),"Single chat admission path");
 const questions=["What's on your list?","What’s on your list","What are you still on the hook for?","Any loose ends you haven't tied up?","Can you follow up with Morgan by Friday?","Don't let the Morgan follow-up fall through the cracks.","I need you to own the follow-up.","Remember that we prefer direct bookings.","Going forward, spare me the extra details.","Remember to review payroll tomorrow.","What classes are tomorrow?","Can you show me the schedule and what else you owe me?","Actually, make it Monday.","That's taken care of now.","Hey, how are you?"];
 for(const question of questions){
  const sent=[];let submitFn;
  const field={value:question,dispatchEvent(){},focus(){}};
  const $=()=>({addEventListener:(event,callback)=>{submitFn=callback}});
  const setup=new Function("$","api","crypto","field","document","navigator",`
   let selectedReply=null,session={},active=null,inFlight=false,missing=false,epoch=0;
   const history=[],historyRefs=[],historyReady=true,outbox=[];
   const floMedia={busy:false,stage:[],consume:()=>[],sent(){},render(){}},findBubble=()=>null;
   const remember=()=>{},setBusy=()=>{},bubble=()=>{},chatStatus=()=>{},schedule=()=>{},
    saveChatState=()=>{},selectReply=()=>{},updateDelivery=()=>{};
   `+submit);
  setup($,async body=>{sent.push(body);return {status:202,data:{turnId:body.turnId}}},{randomUUID:()=>"12345678-1234-4234-8234-123456789abc"},field,{hidden:false},{onLine:true});
  await submitFn({preventDefault(){}});
  check(sent.length===1&&sent[0].action==="submit"&&sent[0].question===question,"Chat reaches model unchanged: "+question);
 }
 const id="12345678-1234-4234-8234-123456789abc",now=Date.parse("2026-12-07T20:00:00Z");
 const p={accountId:id,enabled:true,background:true,sources:{studio:true,memory:true},backgroundSources:{studio:true,memory:true}};
 const caps=["studio_bookings","studio_promotion","teaching_schedule","memory","assignment_list","assignment_create","assignment_update","memory_save"];
 const task={task_id:id,title:"Check with Morgan",owner_name:"flo",due_date:"2026-12-11",status:"open",revision:1};
 const create={kind:"assignment_create",title:task.title,owner:"flo",dueDate:task.due_date,status:"open",taskId:null,revision:null};
 const update={...create,kind:"assignment_update",taskId:id,revision:1,status:"completed"};
 const note={kind:"memory_save",content:"We prefer direct bookings.",category:"business"};
 const list={tool:"assignment_list",window:"current",instructor:"",day:""},booking={tool:"studio_bookings",window:"tomorrow",instructor:"",day:""};
 const read=(...calls)=>({kind:"read",answer:"",calls,proposal:null,after_read:null});
 const readFor=(kind,answer_first,...calls)=>({...read(...calls),after_read:{kind,answer_first}});
 const propose=(proposal,answer="")=>({kind:"propose",answer,calls:[],proposal,after_read:null});
 const response=(answer,proposal=null)=>({answer,proposal});
 const mockEvidence=tool=>tool==="assignment_list"?{status:"available",summary:"1 open assignment.",facts:{tasks:[task],today:"2026-12-07",open:1},drafts:[]}:{status:"available",summary:"Verified booking snapshot.",facts:{open:4},drafts:tool==="studio_promotion"?[{title:"Synthetic draft",body:"Draft copy.",note:"Not posted"}]:[]};
 async function run(question,plan,compose=response("Here's the verified information."),options={}){
  const calls=[],phases=[];const turn=createTurn({accountId:id,turnId:id,question,history:options.history??[],background:true},p,now);
  const result=await runTurn(turn,{clock:()=>now,toolAllowlist:caps,authorize:async()=>options.permission??p,model:async x=>{phases.push(x.phase);if(x.input.conversation.at(-1).content!==question)throw Error("Question lost");return x.phase==="plan"?plan:compose},read:async x=>{calls.push(x.call.tool);return mockEvidence(x.call.tool)}});
  return {result,calls,phases};
 }
 for(const q of questions.slice(0,4)){const x=await run(q,read(list));check(x.calls.join()==="assignment_list"&&x.phases.join()==="plan,compose","Model-selected ledger read: "+q)}
 for(const q of questions.slice(4,7)){const x=await run(q,propose(create));check(x.result.proposal?.kind==="assignment_create"&&x.calls.length===0,"Proposal without write: "+q)}
 check((await run(questions[7],propose(note))).result.proposal?.category==="business","Memory proposal uses controller");
 const x=await run("That's taken care of now.",readFor("assignment_update",false,list),response("Done",update),{history:[{role:"user",content:"Check Morgan's follow-up"},{role:"assistant",content:"Morgan follow-up is open."}]});
 check(x.result.proposal?.revision===1&&x.result.proposal?.status==="completed"&&!x.result.answer.includes("Done"),"Update verified and not claimed complete");
 check(!(await run("Mark it complete.",readFor("assignment_update",false,list),response("Done",{...update,revision:7}))).result.proposal,"Unverified revision rejected");
 check(!(await run("Mark it complete.",propose(update))).result.proposal,"Update without ledger evidence rejected");
 check(!(await run("Remember this.",propose(note),undefined,{permission:{...p,sources:{studio:true,memory:false},backgroundSources:{studio:true,memory:false}}})).result.proposal,"Revoked memory authorization rejected");
 check(!(await run("Add it.",propose({...create,dueDate:"2026-02-30"}))).result.proposal,"Impossible date rejected");
 check((await run(questions[11],read(list,booking))).calls.join()==="assignment_list,studio_bookings","Mixed request can use both tools");
 check((await run(questions[10],read(booking))).calls.join()==="studio_bookings","Studio read preserved");
 check((await run("Hello",{kind:"answer",answer:"Hey boss.",calls:[],proposal:null,after_read:null})).result.answer==="Hey boss.","Normal conversation preserved");
 const mem=[{category:"preference",content:"Tell me what matters and leave out the rest."},{category:"personality",content:"Talk like a colleague."},{category:"business",content:"Open every weekday at six."},{category:"identity",content:"Synthetic identity"}];
 check(projectMemory(mem,"communication").count===2&&projectMemory(mem,"routines").count===2,"Memory relevance is not keyword-gated");
 check(!projectMemory(mem,"communication").notes.some(n=>n.category==="identity"),"Memory categories remain bounded");
 const full=projectMemory(Array.from({length:40},()=>({category:"preference",content:"x".repeat(400)})),"decision_preferences");
 check(!full.complete&&JSON.stringify(full).length<18000,"Partial memory evidence is bounded");
 let requests=0;const rpc=makeStageRpc({projectUrl:"https://imtxvyqiahgrnfjdnbma.supabase.co",serviceKey:"test-only",request:async()=>{requests++;return {ok:true,json:async()=>({tasks:[]})}}});
 let rejected=false;try{await rpc.query("select public.flo_next_rpc_assignments($1::uuid,$2::jsonb) as value",[id,JSON.stringify({action:"create"})])}catch{rejected=true}
 check(rejected&&requests===0,"Model read RPC rejects assignment mutations");
 const advice=await run("Which classes need attention? Keep it simple.",read(booking),response("Tuesday first."));
 check(advice.result.answer==="Tuesday first."&&!advice.result.proposal&&advice.result.drafts.length===0,"Ordinary advice returns answer without artifacts");
 const unwanted=await run("Which classes need attention? Keep it simple.",read(booking),response("Approve this note first.",note));
 check(!unwanted.result.proposal&&unwanted.result.answer.includes("Verified booking snapshot."),"Composer cannot replace advice with unplanned memory card");
 const mixed=await run("Which classes should I focus on? Also save my preference.",readFor("memory_save",true,booking),response("Tuesday first.",note));
 check(mixed.result.answer.startsWith("Tuesday first.")&&mixed.result.proposal?.kind==="memory_save","Explicit mixed memory request preserves substantive answer");
 const direct=await run("How would you prioritize? Also save my preference.",propose(note,"Start with time-sensitive work."));
 check(direct.result.answer.startsWith("Start with time-sensitive work.")&&direct.result.proposal?.kind==="memory_save","Direct mixed answer and proposal both preserved");
 const short=await run("Actually, say that normally.",{kind:"answer",answer:"Tuesday first.",calls:[],proposal:null,after_read:null});
 check(short.calls.length===0&&short.result.answer==="Tuesday first."&&!short.result.proposal,"Restatement can answer from context without new reads");
 const mixedUpdate=await run("Close the workshop task and tell me what is open.",readFor("assignment_update",true,list),response("The workshop is the only open task.",update));
 check(mixedUpdate.result.answer.startsWith("The workshop")&&mixedUpdate.result.proposal?.kind==="assignment_update","Mixed update preserves informational response");
 const noEvidence=await run("Change the workshop status.",readFor("assignment_update",false,booking),response("Done.",update));
 check(noEvidence.calls.length===0&&noEvidence.result.status==="unavailable","Update plan cannot omit ledger evidence");
 const promo=await run("Write a Story for tomorrow.",read({...booking,tool:"studio_promotion"}),response("Here's a draft."));
 check(promo.result.drafts.length===1&&!promo.result.proposal,"Explicit draft capability remains functional");
 const {studioJobSnapshot,studioPriorityFacts,studioPromotionPreparation}=load(bundle.shared["projections.mjs"],["studioJobSnapshot","studioPriorityFacts","studioPromotionPreparation"]);
 const raw={arketa:"connected",checked_at:new Date(now).toISOString(),schedule:{start:new Date(now).toISOString(),end:new Date(now+7*86400000).toISOString(),has_more:false,invalid:0,outside:0,records:[
 {start_time:"2026-12-08T13:00:00Z",promotion_class:"Pilates Reformer 45",booked:2,capacity:10},
 {start_time:"2026-12-08T22:00:00Z",promotion_class:"Mixed Equipment",booked:1,capacity:5},
 {start_time:"2026-12-09T15:30:00Z",promotion_class:"Pilates Reformer",booked:1,capacity:10},
 {start_time:"2026-12-08T12:00:00Z",promotion_class:"Unrecognized class",booked:0,capacity:10},
 {start_time:"2026-12-09T16:00:00Z",promotion_class:"Pilates Reformer",booked:0,capacity:10},
 {start_time:"2026-12-09T16:00:00Z",promotion_class:"Pilates Reformer",booked:1,capacity:10}
 ]}};
 const priorities=studioPriorityFacts(studioJobSnapshot(raw,now).rows,now),draft=studioPromotionPreparation(raw,now);
 check(priorities.length===3&&JSON.stringify(priorities)===JSON.stringify(draft.facts.candidates.map(({when,...rest})=>rest)),"Advice and drafting share exact candidate ranking");
 check(!priorities.some(x=>x.class_name===null||x.start==="2026-12-09T16:00:00.000Z"),"Unrecognized and ambiguous classes excluded from actionable ranking");
 check(draft.drafts[0].title.includes(priorities[0].class_name),"Actual draft follows same first candidate");
 return checks;
}

const checks=await regression(bundle,html);for(const c of checks)console.log("PASS "+c);console.log(checks.length+" regression checks passed");
