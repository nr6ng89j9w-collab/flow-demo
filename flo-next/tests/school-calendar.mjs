import assert from "node:assert/strict";
import {createTurn,runTurn,resolveReminderWallTime} from "../backend/channel-aware-controller.mjs";
import {putApprovedHomeEvent} from "../backend/home-event.mjs";
import {checkInbox} from "../backend/icloud-inbox.ts";

const id="aaaaaaaa-bbbb-4ccc-8ddd-eeeef0000123", next="aaaaaaaa-bbbb-4ccc-8ddd-eeeef0000124";
const now=Date.parse("2026-12-08T18:00:00Z"), scope={email:true,organizer:true};
const permission={accountId:id,enabled:true,background:true,emailApproved:true,sources:scope,backgroundSources:scope};
const quote="The winter program is December 10 at 2 pm.", key="a".repeat(64);
const proposal={kind:"school_event",messageKey:key,title:"Winter program",day:"2026-12-10",time:"14:00",endTime:null,quote};
const tools=["email_review","school_event","school_event_approve"];
const make=(question,history=[])=>createTurn({accountId:id,turnId:next,question,background:true,history},permission,now);
const readPlan={kind:"read",calls:[{tool:"email_review",window:"recent",instructor:"",day:""}],answer:"",proposal:null,after_read:{kind:"school_event",answer_first:false}};
const consentPlan={kind:"propose",calls:[],answer:"",proposal:{kind:"school_event_approve",proposalId:id},after_read:null};
const model=({phase})=>phase==="plan"?readPlan:{answer:"The program is Thursday.",proposal};
const deps={model,read:()=>({status:"available",summary:"School mail",facts:{messages:[{key,excerpt:quote}]}}),authorize:()=>permission,clock:()=>now,toolAllowlist:tools};
const offer=await runTurn(make("When’s the program? Put it on my calendar if it’s for third grade."),deps);
assert.deepEqual(offer.proposal,proposal);
assert.match(offer.answer,/Winter program · Dec 10, 2026 at 2 PM CT/);
const noEvidence=await runTurn(make("What's happening at school?"),{...deps,read:()=>({status:"available",summary:"No matching mail",facts:{messages:[]}})});
assert.equal(noEvidence.proposal,undefined);
const group={kind:"school_event",events:[proposal,{...proposal,title:"Field trip",day:"2026-12-11",quote:"Field trip on December 11"}]};
const groupDeps={...deps,model:({phase})=>phase==="plan"?readPlan:{answer:"Two upcoming dates.",proposal:group},
 read:()=>({status:"available",summary:"Schedule",facts:{messages:[{key,excerpt:quote+" Field trip on December 11"}]}})};
const grouped=await runTurn(make("Find the dates for Home"),groupDeps);
assert.equal(grouped.proposal.events.length,2);
assert.match(grouped.answer,/Add them all to Home/);
assert.match(grouped.answer,/Field trip/);
assert.equal((await runTurn(make("Find dates"),{...groupDeps,read:deps.read})).proposal,undefined);
const groupedHistory=[{role:"user",content:"Find the dates"},{role:"assistant",content:grouped.answer+"\n[Home event proposal "+id+"]"}];
const partial=await runTurn(make("Add them all",groupedHistory),{...deps,model:()=>consentPlan,approveSchoolEvent:()=>({status:"group",confirmed:["Winter program"],unconfirmed:["Field trip"]})});
assert.equal(partial.status,"partial");assert.match(partial.answer,/1 of 2.*Field trip/);
const bill={...proposal,title:"OG&E bill due",time:null,quote:"Payment is due December 10."};
const billOffer=await runTurn(make("Anything I need to handle?"),{...deps,
 read:()=>({status:"available",summary:"Utility bill",facts:{messages:[{key,excerpt:bill.quote}]}}),
 model:({phase})=>phase==="plan"?readPlan:{answer:"There’s a bill.",proposal:bill}});
assert.equal(billOffer.answer,"OG&E bill due · Dec 10, 2026. Add it to Home?");
let writes=0;
const execute={...deps,model:()=>consentPlan,approveSchoolEvent:async()=>{writes++;return {status:"created",title:proposal.title}}};
assert.equal((await runTurn(make("Sure"),execute)).status,"unavailable");
assert.equal(writes,0);
const prior=[{role:"user",content:"Look at the school email."},{role:"assistant",content:offer.answer+"\n[Home event proposal "+id+"]"}];
assert.match((await runTurn(make("Go ahead",prior),execute)).answer,/Added Winter program/);
assert.equal(writes,1);
assert.equal((await runTurn(make("Go ahead",prior),{...execute,authorize:()=>({...permission,emailApproved:false})})).status,"unavailable");
assert.equal(writes,1);
assert.equal((await runTurn(make("Go ahead",prior),{...execute,approveSchoolEvent:()=>({status:"existing_unverified"})})).status,"unavailable");
assert.throws(()=>resolveReminderWallTime("2027-03-14","02:30","America/Chicago"));
const fixture={calendar:{id:key,url:"https://caldav.icloud.com/synthetic/home/",name:"Home"},accountId:id,
 credentials:{email:"sample@example.invalid",password:"synthetic"},event:{title:"School, play",start:"2026-12-10T20:00:00.000Z",end:null},authorize:()=>true};
const urls=[];
let result=await putApprovedHomeEvent({...fixture,request:async(url,options)=>{
 urls.push(url.href);assert.equal(options.headers["If-None-Match"],"*");assert.match(options.body,/DTSTART:20261210T200000Z/);assert.doesNotMatch(options.body,/DTEND/);
 return new Response(null,{status:201});
}});
assert.equal(result.status,"created");
result=await putApprovedHomeEvent({...fixture,request:async url=>{urls.push(url.href);return new Response(null,{status:412})}});
assert.equal(result.status,"existing_unverified");assert.equal(urls[0],urls[1]);
await assert.rejects(putApprovedHomeEvent({...fixture,authorize:()=>false,request:()=>assert.fail()}),/permission_revoked/);

const objects=new Map();
const provider=async(url,options)=>{
 const key=url.href;
 if(options.method==="GET")return new Response(objects.get(key),{status:200});
 if(objects.has(key))return new Response(null,{status:412});
 objects.set(key,options.body);return new Response(null,{status:201});
};
for(const expected of ["created","verified"]){
 for(const title of ["School play","Field trip"]){
  const receipt=await putApprovedHomeEvent({...fixture,event:{...fixture.event,messageKey:key,title},verifyExisting:true,request:provider});
  assert.equal(receipt.status,expected);
 }
}
assert.equal(objects.size,2);

const header="From: Equipment Supplier\r\nSubject: Third grade\r\nContent-Type: text/plain\r\n\r\n";
const replies=["* OK Ready\r\n","F01 OK done\r\n","* 3 EXISTS\r\n* OK [UIDVALIDITY 111] stable\r\nF02 OK done\r\n",
 "* 1 FETCH (UID 7 BODY[HEADER] {"+header.length+"}\r\n"+header+")\r\nF04 OK done\r\n",
 "* 1 FETCH (UID 7 BODY[TEXT]<0> {"+quote.length+"}\r\n"+quote+")\r\nF100 OK done\r\n"];
const commands=[];
globalThis.Deno={connectTls:async()=>({read:async buf=>{const bytes=new TextEncoder().encode(replies.shift());buf.set(bytes);return bytes.length},write:async buf=>{commands.push(new TextDecoder().decode(buf));return buf.length},close(){}})};
const mail=await checkInbox(fixture.credentials,true);
assert.equal(mail.rows[0].preview,quote);assert.match(mail.rows[0].message_key,/^[a-f0-9]{64}$/);
assert.ok(commands.every(c=>!c.includes("SEARCH")));assert.match(commands.join(""),/EXAMINE INBOX/);assert.equal(commands.filter(c=>c.includes("BODY.PEEK")).length,2);
console.log("School mail, quoted evidence, approval, revocation, calendar write and duplicate checks passed.");
