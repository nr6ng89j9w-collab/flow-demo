import {readFileSync} from "node:fs";
const bundle=JSON.parse(readFileSync(new URL("../backend/core-beta9.3-reminder-candidate.json",import.meta.url),"utf8"));
const edge=JSON.parse(readFileSync(new URL("../backend/reminder-edge-candidate.json",import.meta.url),"utf8"));

async function testCandidate(bundle,edge,URLImpl){
 const strip=s=>s.replace(/^import .*;\s*$/gm,"").replace(/\bexport\s+(?=(?:async\s+)?function|const|class|\{)/g,"").replace(/^\s*\{[^;\n]+\};\s*$/gm,"");
 const load=(s,names)=>new Function(strip(s)+"\nreturn {"+names.join(",")+"};")();
 const get=n=>edge.files.find(f=>f.name===n).content;
 const time=load(get("reminder-time.mjs"),["REMINDER_ZONES","resolveReminderWallTime","reminderTimeInRange"]);
 const {normalizeSubscription}=load(get("pilot.mjs"),["normalizeSubscription"]);
 const {makeReminderService}=new Function("REMINDER_ZONES","resolveReminderWallTime","reminderTimeInRange","normalizeSubscription",strip(get("reminder-service.mjs"))+"\nreturn {makeReminderService};")(time.REMINDER_ZONES,time.resolveReminderWallTime,time.reminderTimeInRange,normalizeSubscription);
 const {createTurn,runTurn}=load(bundle.shared["controller.mjs"],["createTurn","runTurn"]);
 const checks=[];const check=(v,l)=>{if(!v)throw Error(l);checks.push(l)};
 const t=time.resolveReminderWallTime;
 for(const [date,wall,zone,expected] of [["2026-12-08","13:30","America/Chicago","2026-12-08T19:30:00.000Z"],["2026-12-08","13:30","America/Denver","2026-12-08T20:30:00.000Z"],["2027-07-04","13:30","America/Denver","2027-07-04T19:30:00.000Z"],["2027-07-04","13:30","America/Phoenix","2027-07-04T20:30:00.000Z"],["2026-12-08","23:59","America/Chicago","2026-12-09T05:59:00.000Z"],["2026-12-08","00:00","UTC","2026-12-08T00:00:00.000Z"]])check(t(date,wall,zone)===expected,"Wall time "+zone+" "+date+" "+wall);
 for(const [date,wall,zone,code] of [["2027-03-14","02:30","America/Chicago","nonexistent_reminder_time"],["2027-11-07","01:30","America/Denver","ambiguous_reminder_time"],["2027-02-30","13:30","UTC","invalid_reminder_time"],["2026-12-08","24:00","UTC","invalid_reminder_time"],["2026-12-08","13:30","Unknown","invalid_reminder_time"]]){let got;try{t(date,wall,zone)}catch(e){got=e.message}check(got===code,code+" rejected");}
 const now=Date.parse("2026-12-08T12:00:00Z"),accountId="12345678-1234-4234-8234-123456789abc",reminderId="12345678-1234-4234-8234-123456789abd",claimId="12345678-1234-4234-8234-123456789abe";
 check(time.reminderTimeInRange("2026-12-08T12:05:00.000Z",now),"Future time allowed");
 check(!time.reminderTimeInRange("2026-12-08T12:00:00.000Z",now),"Past/immediate time denied");
 check(!time.reminderTimeInRange("2027-01-09T12:00:00.000Z",now),"Thirty-day bound enforced");
 const pub="B"+"A".repeat(86),priv="C".repeat(43),hashValue="a".repeat(64);
 const subscription={endpoint:"https://web.push.apple.com/synthetic",keys:{p256dh:pub,auth:"B".repeat(22)}};
 const record={reminderId,message:"Synthetic gym nudge",runAt:"2026-12-08T20:30:00.000Z",timezone:"America/Denver",state:"scheduled",finishedAt:null};
 const approval={action:"schedule",reminderId,message:record.message,localDate:"2026-12-08",localTime:"13:30",timezone:record.timezone,subscription,approved:true};
 function setup(o={}){
  const calls=[],sends=[];
  const service=makeReminderService({URLImpl,clock:()=>now,authenticate:async token=>token==="synthetic"?{accountId}:null,hash:async()=>hashValue,
   userRpc:async(a,act,p)=>{calls.push({act,p});if(a!==accountId)throw Error("wrong_account");if(o.userError)throw Error(o.userError);
    if(act==="schedule")return o.record??record;
    if(act==="cancel"){const state=o.cancelState??"canceled";return {...record,state,finishedAt:["scheduled","sending"].includes(state)?null:new Date(now).toISOString()};}
    if(act==="list")return {schedulerReady:true,verifiedDevice:true,reminders:[record]};
    throw Error("unsupported");},
   workerRpc:async(act,p)=>{calls.push({act,p});if(act==="heartbeat")return o.active!==false;if(act==="sweep")return 0;if(act==="scan")return o.scan??[{accountId,reminderId}];
    if(act==="claim")return o.noClaim?null:{accountId,reminderId,claimId,claimUntil:new Date(now+45000).toISOString(),runAt:new Date(now-(o.age??5000)).toISOString(),subscription,endpointHash:hashValue,publicKey:pub,privateKey:priv,...(o.claim??{})};
    if(act==="allow")return o.allowed!==false;if(act==="finish")return o.receipt!==false;throw Error("unsupported");},
   send:async x=>{sends.push(x);if(o.timeout)throw Error("network");return o.status??201}});
  return {service,calls,sends};
 }
 let x=setup(),r=await x.service.manage("bad",approval);check(r.http===401&&x.calls.length===0,"Authentication required");
 x=setup();r=await x.service.manage("synthetic",{...approval,approved:false});check(r.http===400&&x.calls.length===0,"No unapproved schedule");
 x=setup();r=await x.service.manage("synthetic",approval);check(r.http===200&&x.calls[0].p.runAt===record.runAt&&x.calls[0].p.endpointHash===hashValue,"Approved schedule binds device and exact time");
 x=setup({userError:"reminder_scheduler_offline"});r=await x.service.manage("synthetic",approval);check(r.http===409&&r.body.error==="reminder_scheduler_offline","Offline scheduler rejects schedule");
 x=setup({record:{...record,message:"wrong"}});r=await x.service.manage("synthetic",approval);check(r.http===503,"Mismatched write receipt rejected");
 x=setup();r=await x.service.manage("synthetic",{...approval,subscription:{...subscription,endpoint:"https://evil.example/synthetic"}});check(r.http===400&&x.calls.length===0,"Unsafe endpoint rejected");
 x=setup();r=await x.service.manage("synthetic",{action:"list"});check(r.http===200&&r.body.reminders[0].reminderId===reminderId&&!JSON.stringify(r.body).includes("privateKey"),"Private key not in user projection");
 x=setup();r=await x.service.manage("synthetic",{action:"cancel",reminderId,approved:true});check(r.http===200&&r.body.reminder.state==="canceled","Cancellation receipt");
 x=setup({cancelState:"sending"});r=await x.service.manage("synthetic",{action:"cancel",reminderId,approved:true});check(r.http===409,"Claimed reminder not falsely canceled");
 x=setup({active:false});r=await x.service.tick();check(r.state==="inactive"&&x.sends.length===0&&x.calls.length===1,"Inactive worker cannot send");
 x=setup({noClaim:true});r=await x.service.tick();check(r.results[0].state==="not_claimed"&&x.sends.length===0,"No claim means no send");
 x=setup({allowed:false});r=await x.service.tick();check(r.results[0].state==="canceled"&&x.sends.length===0,"Revoked consent prevents send");
 x=setup({age:-1000});r=await x.service.tick();check(r.results[0].state==="canceled"&&x.sends.length===0,"Early reminder cannot send");
 x=setup({age:301000});r=await x.service.tick();check(r.results[0].state==="canceled"&&x.sends.length===0,"Expired reminder cannot send");
 x=setup({claim:{endpointHash:"b".repeat(64)}});r=await x.service.tick();check(r.results[0].state==="invalid_claim"&&x.sends.length===0,"Mismatched device rejected");
 x=setup();r=await x.service.tick();check(r.results[0].state==="provider_accepted"&&x.sends.length===1&&x.sends[0].payload.id===reminderId&&!JSON.stringify(x.sends[0].payload).includes(record.message)&&x.sends[0].ttl<=300,"Single opaque notification with receipt");
 x=setup({timeout:true});r=await x.service.tick();check(r.results[0].state==="uncertain"&&x.sends.length===1,"Uncertain delivery not replayed");
 x=setup({receipt:false});r=await x.service.tick();check(r.results[0].state==="receipt_unconfirmed"&&x.sends.length===1,"Missing receipt not reported as accepted");
 x=setup({status:410});r=await x.service.tick();check(r.results[0].state==="rejected"&&x.calls.at(-1).p.providerStatus===410,"Expired subscription recorded");
 x=setup({scan:[{accountId,reminderId},{accountId,reminderId}]});let bad=false;try{await x.service.tick()}catch{bad=true}check(bad&&x.sends.length===0,"Duplicate scan rejected");
 const p={accountId,enabled:true,background:true,sources:{studio:true,memory:true},backgroundSources:{studio:true,memory:true}};
 const caps=["studio_bookings","assignment_list","memory","reminder_create","reminder_cancel","reminder_list"];
 const proposal={kind:"reminder_create",message:record.message,localDate:"2026-12-08",localTime:"13:30",timezone:"America/Denver"};
 const cancel={kind:"reminder_cancel",reminderId,message:record.message,runAt:record.runAt,timezone:record.timezone};
 const list={tool:"reminder_list",window:"current",instructor:"",day:""};
 const prop=v=>({kind:"propose",answer:"",calls:[],proposal:v,after_read:null});
 const read=(calls,after_read=null)=>({kind:"read",answer:"",calls,proposal:null,after_read});
 async function run(q,plan,compose={answer:"Here's your reminder.",proposal:null},options={}){
  const calls=[],inputs=[],turn=createTurn({accountId,turnId:reminderId,question:q,history:[],background:true},p,now);
  const out=await runTurn(turn,{clock:()=>now,toolAllowlist:options.caps??caps,authorize:async()=>p,model:async z=>{inputs.push(z);if(z.input.conversation.at(-1).content!==q)throw Error("Question changed");return z.phase==="plan"?plan:compose;},read:async z=>{calls.push(z.call.tool);return {status:"available",summary:"One scheduled synthetic reminder.",facts:{reminders:[record]},drafts:[]}}});
  return {out,calls,inputs};
 }
 for(const q of ["Give me a little push to go to the gym after lunch, Mountain time.","Nudge me at half past one Denver time.","I could use a reminder this afternoon."]){
  const z=await run(q,prop(proposal));check(z.out.proposal?.kind==="reminder_create"&&z.calls.length===0&&z.inputs[0].input.now_iso===new Date(now).toISOString(),"Unchanged natural-language input reaches shared planner");
 }
 let z=await run("Remind me.",prop(proposal),undefined,{caps:caps.filter(v=>v!=="reminder_create")});check(!z.out.proposal,"Disabled capability cannot propose");
 z=await run("Cancel that reminder.",prop(cancel));check(!z.out.proposal,"Cancellation without read blocked");
 z=await run("Cancel that reminder.",read([list],{kind:"reminder_cancel",answer_first:false}),{answer:"Done.",proposal:cancel});check(z.out.proposal?.kind==="reminder_cancel"&&z.calls.join()==="reminder_list"&&!z.out.answer.includes("Done."),"Verified cancellation proposal");
 z=await run("Cancel that reminder.",read([list],{kind:"reminder_cancel",answer_first:false}),{answer:"Done.",proposal:{...cancel,reminderId:claimId}});check(!z.out.proposal,"Invented reminder rejected");
 z=await run("What reminders do I have?",read([list]));check(z.out.status==="answered"&&z.calls.join()==="reminder_list"&&!z.out.proposal,"Read-only lookup");
 z=await run("Remind me earlier.",prop({...proposal,localTime:"00:00"}));check(!z.out.proposal,"Past proposal rejected");
 return checks;
}

const checks=await testCandidate(bundle,edge,URL);for(const c of checks)console.log("PASS "+c);console.log(checks.length+" reminder candidate checks passed");
