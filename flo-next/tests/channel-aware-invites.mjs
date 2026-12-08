import assert from "node:assert/strict";
import {createTurn,runTurn} from "../backend/channel-aware-controller.mjs";
const accountId="11111111-1111-4111-8111-111111111111",turnId="22222222-2222-4222-8222-222222222222";
const sources={studio:true,memory:false,email:false,organizer:false};
const permissions={accountId,enabled:true,background:true,sources,backgroundSources:sources,emailApproved:false};
const now=Date.parse("2026-12-08T15:00:00Z");
const call={tool:"studio_promotion",window:"today",instructor:"",day:""};
const candidates=[{class_name:"Reformer 45",when:"Tuesday at noon"},{class_name:"Mixed Equipment",when:"Tuesday at 4:00 PM"}];
async function test(channel,question,options={}){
 const turn=createTurn({accountId,turnId,question,background:true},permissions,now);
 return runTurn(turn,{clock:()=>now,authorize:async()=>permissions,toolAllowlist:["studio_promotion"],
  read:async()=>({status:"available",facts:{candidates},summary:"Legacy social summary",drafts:[{title:"Instagram Story",body:"Legacy example",note:""}]}),
  model:async request=>{
   if(request.phase==="plan")return {kind:"read",answer:"",calls:[call],proposal:null,after_read:null};
   assert.ok(request.schema.properties.invite);
   assert.ok(!JSON.stringify(request.input).includes("Legacy"));
   return {answer:"Here’s the draft.",proposal:null,invite:{candidate:1,channel,copy:"Hey! Want to join us for {class} on {when}?",...options}};
  }});
}
for(const [channel,title] of [["text","Text invite"],["story","Instagram Story"],["post","Social post"],["email","Email invite"]]){
 const r=await test(channel,"Draft a "+channel+" invite for the 4 PM class");
 assert.equal(r.drafts.length,1);assert.equal(r.drafts[0].title,title+" · Mixed Equipment");assert.match(r.drafts[0].body,/Tuesday at 4:00 PM/);
}
assert.equal((await test("text","Draft a casual invite",{candidate:12})).drafts.length,0);
assert.equal((await test("text","Draft a casual invite",{copy:"Unsupported class information"})).drafts.length,0);
console.log("Six invite compositor checks passed.");
