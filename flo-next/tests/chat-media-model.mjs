import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createTurn, runTurn} from "../backend/channel-aware-controller.mjs";
import {makeModel} from "../backend/model.mjs";

// Only repository fixtures are used. No inbox, calendar, storage bucket, or beta login.
const model=makeModel({apiKey:process.env.FLO_NEXT_EVAL_API_KEY,model:"gpt-6.2-sol"});
const accountId="dd539939-96ec-4061-8161-62c699526636";
const sources={studio:true,organizer:false,email:false,memory:false};
const permissions={accountId,enabled:true,background:true,sources,backgroundSources:sources};
const now=Date.parse("2026-12-08T18:00:00Z");
async function sample(name,mime){
 const bytes=await readFile(new URL("./fixtures/"+name,import.meta.url));
 return {name,mime,base64:bytes.toString("base64")};
}
async function answer(question,file,history=[]){
 const turn=createTurn({accountId,turnId:crypto.randomUUID(),question,history,background:true},permissions,now);
 const media={current:history.length===0,files:[file]};
 const result=await runTurn(turn,{clock:()=>now,authorize:()=>permissions,toolAllowlist:[],
   model:request=>model({...request,media}),read:()=>assert.fail("Unexpected external lookup")});
 assert.equal(result.status,"answered",result.answer);
 return result.answer;
}
const photo=await sample("sample-flyer.png","image/png");
const observed=await answer("What time does this start, and which room is it in?",photo);
assert.match(observed,/4:37|16:37/);
assert.match(observed,/Juniper/i);
console.log("PASS synthetic photo time and room");
const pdf=await sample("sample-school.pdf","application/pdf");
const question="What does third grade have on Wednesday, and at what time?";
const first=await answer(question,pdf);
assert.match(first,/concert/i);assert.match(first,/11:15/);
console.log("PASS synthetic PDF grade-specific entry");
const second=await answer("And what about Friday for the same grade? Include the time.",pdf,[
 {role:"user",content:question},{role:"assistant",content:first}]);
assert.match(second,/robot/i);assert.match(second,/9:47|09:47/);
console.log("PASS follow-up about original PDF");
