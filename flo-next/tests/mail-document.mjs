import assert from "node:assert/strict";
import {findDocuments,documentId,readDocument} from "../backend/mail-document.mjs";
import {createTurn,runTurn} from "../backend/channel-aware-controller.mjs";

const url="https://www.westminsterschool.org/uploaded/School_Calendar.pdf";
const [doc]=findDocuments('<a href="'+url+'">Schedule</a>');
assert.equal(doc.url,url);
assert.deepEqual(findDocuments("https://unrelated.example/file.pdf"),[]);
const key="a".repeat(64),id=await documentId(key,url);
assert.notEqual(id,await documentId("b".repeat(64),url));
let fetches=0;
await assert.rejects(readDocument(url,()=>assert.fail(),async()=>{
 fetches++;
 return Response.redirect("https://unrelated.example/doc.pdf");
}));
assert.equal(fetches,1);
await assert.rejects(readDocument(url,()=>assert.fail(),async()=>new Response("<html>Sign in</html>")));
const now=Date.parse("2026-12-08T18:00:00Z");
const scopes={email:true,organizer:true};
const perms={accountId:"chad",enabled:true,background:true,emailApproved:true,sources:scopes,backgroundSources:scopes};
const turn=(question,history=[])=>createTurn({accountId:"chad",turnId:"test",question,history,background:true},perms,now);
const plan=(window,day="",after_read=null)=>({kind:"read",answer:"",proposal:null,after_read,calls:[{tool:"email_review",window,instructor:"",day}]});
const options={authorize:()=>perms,clock:()=>now,toolAllowlist:["email_review","school_event","school_event_approve"]};
const mail={status:"available",summary:"Mail reviewed.",facts:{messages:[],documents:[{messageKey:key,id,label:doc.label}]}};
const offer=await runTurn(turn("Any school news?"),{...options,model:({phase})=>phase==="plan"?plan("recent"):{answer:"The schedule is linked.",proposal:null,offerDocument:id},read:({call})=>{assert.equal(call.window,"recent");return mail}});
assert.equal(offer.sources[0].offeredDocument,id);
assert.match(offer.answer,/Want me to open/);
const history=[{role:"user",content:"Any school news?"},{role:"assistant",content:offer.answer+"\n[PDF offered "+id+"]"}];
const quote="December 18, 2026 at 2 pm: Third grade winter program.";
const proposal={kind:"school_event",messageKey:key,title:"Winter program",day:"2026-12-18",time:"14:00",endTime:null,quote};
let reads=0;
const open={...options,model:({phase})=>phase==="plan"?plan("approved_pdf",id,{kind:"school_event",answer_first:false}):{answer:"",events:[{title:proposal.title,day:proposal.day,time:proposal.time,endTime:null,quote}]},read:()=>{reads++;return {status:"available",summary:"Read school schedule.",facts:{messages:[{key,excerpt:quote.replace("grade winter","grade\n   winter")}]}}}};
assert.equal((await runTurn(turn("Open it"),open)).status,"unavailable");
assert.equal(reads,0);
assert.deepEqual((await runTurn(turn("Yes, find the date for my calendar",history),open)).proposal,proposal);
assert.equal(reads,1);
assert.equal((await runTurn(turn("Open it",history),{...open,authorize:()=>({...perms,emailApproved:false})})).status,"unavailable");
assert.equal(reads,1);
const partial=await runTurn(turn("Open it",history),{...open,model:({phase})=>phase==="plan"?plan("approved_pdf",id,{kind:"school_event",answer_first:false}):{answer:"",events:[
 {title:proposal.title,day:proposal.day,time:"14:00",endTime:null,quote},
 {title:"Unverified entry",day:"2026-12-19",time:null,endTime:null,quote:"Text missing from the evidence"}]}});
assert.deepEqual(partial.proposal,proposal);
assert.ok(!partial.answer.includes("Unverified entry"));
console.log("PDF discovery, scoped consent, extraction boundaries and calendar proposal checks passed.");
