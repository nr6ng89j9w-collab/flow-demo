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
assert.match(offer.answer,/Home on 2026-12-10 at 14:00/);
const noEvidence=await runTurn(make("What's happening at school?"),{...deps,read:()=>({status:"available",summary:"No matching mail",facts:{messages:[]}})});
assert.equal(noEvidence.proposal,undefined);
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
