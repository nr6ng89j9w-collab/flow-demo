// All inputs and receipts in this test are synthetic, including --live.
import assert from "node:assert/strict";
import {createTurn,executeQueuedTurn,runTurn} from "../backend/channel-aware-controller.mjs";

const live=process.argv.includes("--live");
const accountId="b56df316-3cff-4dea-a726-74ba03f66ea8",proposalId="4ad3af6c-4258-4408-a306-d3d0a2152a62";
const now=Date.parse("2026-12-08T15:00:00Z");
const sources={email:true,organizer:true};
const permissions={accountId,enabled:true,background:true,emailApproved:true,sources,backgroundSources:sources};
const allow=["email_review","school_event","school_event_approve"];
const pending="Want me to add Friday’s school play at 3 pm to Home?\n[Home event proposal "+proposalId+"]";
const done="I added Friday’s school play to your Home calendar.";
const basePlan={kind:"answer",answer:"Tell me a little more.",calls:[],proposal:null,after_read:null};
const reaction={...basePlan,kind:"react",answer:""};
const approval={...basePlan,kind:"propose",answer:"",proposal:{kind:"school_event_approve",proposalId}};
const cases=[
 {prior:done,user:"Perfect, thanks!",expect:"reaction",plan:reaction},
 {prior:"Your first class starts at noon. There are no overlaps.",user:"Sounds good 👍",expect:"reaction",plan:reaction},
 {prior:pending,user:"Yep 👍",expect:"receipt",plan:approval},
 {prior:pending,user:"Thanks, can you move it to four?",expect:"words",plan:basePlan},
 {prior:"You can tell me what happened.",user:"Thanks. I’m really upset because Shep was bullied at school today.",expect:"words",plan:basePlan}
];
let realModel;
if(live){
 const bridge=await import("../backend/model.mjs");
 realModel=bridge.makeModel({apiKey:process.env.FLO_NEXT_EVAL_API_KEY,model:process.env.FLO_NEXT_EVAL_MODEL||"gpt-6.2-sol"});
}
for(const c of cases){
 const history=[{role:"user",content:"Can you help with my day?"},{role:"assistant",content:c.prior}];
 const turn=createTurn({accountId,turnId:crypto.randomUUID(),question:c.user,history,background:true},permissions,now);
 let committed=null,writeCalls=0,claimed=false;
 const deps={
  clock:()=>now,authorize:()=>permissions,toolAllowlist:allow,
  model:realModel||(()=>c.plan),
  read:()=>({status:"available",summary:"The school play is Friday at 3 pm.",facts:{messages:[]}}),
  approveSchoolEvent:id=>{assert.equal(id,proposalId);writeCalls++;return {status:"created",title:"School play"}},
  lease:()=>{if(claimed)return null;claimed=true;return {leaseId:"fixed_lease",turn}},
  finish:({result})=>{committed=result;return {accountId,turnId:turn.turnId,committed:true}}
 };
 const id={accountId,turnId:turn.turnId};
 assert.equal((await executeQueuedTurn(id,deps)).state,"complete");
 assert.equal((await executeQueuedTurn(id,deps)).state,"not_claimed");
 assert.ok(!["unavailable","partial"].includes(committed.status),c.user+" failed: "+committed.status);
 assert.equal(writeCalls,c.expect==="receipt"?1:0,c.user);
 if(c.expect==="reaction"){
  assert.deepEqual(committed.reaction,{author:"flo",target:"user",turnId:turn.turnId,emoji:"👍"});
  assert.deepEqual(committed.drafts,[]);assert.deepEqual(committed.sources,[]);assert.equal(committed.proposal,undefined);
 }else{
  assert.equal(committed.reaction,undefined,c.user);assert.ok(committed.answer.trim());
  if(c.expect==="receipt")assert.match(committed.answer,/added school play to your Home calendar/i);
 }
 console.log("PASS",c.expect,c.user);
}
if(!live){
 const t=createTurn({accountId,turnId:"guard",question:"Yep 👍",history:[{role:"user",content:"Find the play."},{role:"assistant",content:pending}],background:true},permissions,now);
 const result=await runTurn(t,{clock:()=>now,authorize:()=>permissions,toolAllowlist:allow,model:()=>reaction,read:()=>assert.fail("unexpected read"),approveSchoolEvent:()=>assert.fail("unexpected write")});
 assert.equal(result.status,"clarify");assert.equal(result.reaction,undefined);
 console.log("PASS an invalid reaction cannot close a pending Home approval");
}
