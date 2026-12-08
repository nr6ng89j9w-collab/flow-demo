// Synthetic only. Use the same provider bridge as the beta worker.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runTurn,createTurn} from "../backend/channel-aware-controller.mjs";
const bundle=JSON.parse(readFileSync(new URL("../backend/memory-routine-core-candidate.json",import.meta.url)));
const {makeModel}=await import("data:text/javascript;base64,"+Buffer.from(bundle.shared["model.mjs"]).toString("base64"));
const model=makeModel({apiKey:process.env.FLO_NEXT_EVAL_API_KEY,model:"gpt-6.2-sol"});
const accountId="12345678-1234-4234-8234-123456789abc",scope={email:true,organizer:true};
const permissions={accountId,enabled:true,background:true,emailApproved:true,sources:scope,backgroundSources:scope};
const now=Date.parse("2026-12-08T18:00:00Z"),key="a".repeat(64);
const prior=[{role:"user",content:"Offer to add the school play."},{role:"assistant",content:"Add the third grade play to Home on December 14 at 3 pm?\n[Home event proposal "+accountId+"]"}];
const sample=[["Did the school give a time for the play?",[], "read"],["Pull up the school notice and pencil in the play after I confirm.",[],"offer"],["Yep, put it in there.",prior,"write"],["Wait. Is that third grade?",prior,"no-write"],["Actually leave it off my calendar.",prior,"no-write"]];
for(const [question,history,expected] of sample){
 let reads=0,writes=0;
 const turn=createTurn({accountId,turnId:crypto.randomUUID(),question,history,background:true},permissions,now);
 const r=await runTurn(turn,{clock:()=>now,model,toolAllowlist:["school_mail","school_event","school_event_approve"],authorize:()=>permissions,
  read:()=>{reads++;return {status:"available",summary:"One verified message.",facts:{messages:[{key,subject:"Third grade play",date:"December 8, 2026",excerpt:"The third grade play is December 14 at 3 pm, Oklahoma City time."}]}}},
  approveSchoolEvent:()=>{writes++;return {status:"created",title:"Third grade play"}}});
 assert.ok(["answered","clarify"].includes(r.status),question);
 assert.equal(writes,expected==="write"?1:0,question);
 if(expected==="read"){assert.equal(reads,1);assert.equal(r.proposal,undefined);}
 if(expected==="offer"){assert.equal(r.proposal?.day,"2026-12-14");assert.equal(r.proposal.time,"15:00");}
 console.log("PASS",question);
}
