import {readFileSync} from "node:fs";
const source=JSON.parse(readFileSync(new URL("../backend/push-pilot.json",import.meta.url),"utf8")).files.find(x=>x.name==="pilot.mjs").content;
async function testPilot(source,URLImpl){
 const {makePushPilot,normalizeSubscription}=new Function(source.replace(/\bexport\s+(?=function)/g,"")+"\nreturn {makePushPilot,normalizeSubscription};")();
 const accountId="12345678-1234-4234-8234-123456789abc",claimId="12345678-1234-4234-8234-123456789abd",publicKey="B"+"A".repeat(86),privateKey="C".repeat(43),hashValue="a".repeat(64);
 const subscription={endpoint:"https://web.push.apple.com/synthetic-test",keys:{p256dh:publicKey,auth:"B".repeat(22)}};
 const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label)};
 function setup(o={}){
  const calls=[],sends=[];
  const pilot=makePushPilot({URLImpl,authenticate:async token=>token==="test"?{accountId}:null,generateKeys:()=>({publicKey,privateKey}),hash:async()=>hashValue,
   rpc:async(a,act,p)=>{calls.push({a,act,p});if(a!==accountId)throw Error("account");
    if(act==="key")return {publicKey,privateKey};
    if(act==="register"||act==="status")return {status:"registered",subscription,privateKey};
    if(act==="disable")return {status:"disabled"};
    if(act==="claim_test")return o.claim??{status:"claimed",claimId,subscription,publicKey,privateKey};
    if(act==="allow_test")return {allowed:o.allowed!==false};
    if(act==="finish_test")return {recorded:o.recorded!==false};
    throw Error("unexpected operation");
   },send:async r=>{sends.push(r);if(o.timeout)throw Error("network");return o.status??201}});
  return {pilot,calls,sends};
 }
 let s=setup(),r=await s.pilot("bad",{action:"key"});check(r.http===401&&s.calls.length===0,"Unauthenticated request cannot touch database");
 s=setup();r=await s.pilot("test",{action:"key"});check(r.http===200&&Object.keys(r.body).join()==="publicKey","Only public key returned to client");
 s=setup();r=await s.pilot("test",{action:"register",approved:false,subscription});check(r.http===400&&s.calls.length===0,"Explicit enrollment required");
 s=setup();r=await s.pilot("test",{action:"test",subscription,message:"arbitrary"});check(r.http===400&&s.sends.length===0,"Arbitrary message rejected");
 for(const endpoint of ["http://web.push.apple.com/token","https://web.push.apple.com.evil.example/token","https://evil.example/token","https://web.push.apple.com/token?x=1","https://web.push.apple.com/"]){check(normalizeSubscription({...subscription,endpoint},URLImpl)===null,"Unsafe or unsupported endpoint rejected: "+endpoint)}
 s=setup();r=await s.pilot("test",{action:"register",approved:true,subscription});check(r.http===200&&r.body.status==="registered"&&Object.keys(r.body).length===1,"Device registration response strips secrets");
 s=setup({claim:{status:"rate_limited"}});r=await s.pilot("test",{action:"test",subscription});check(r.http===409&&s.sends.length===0,"Rate-limited request never sends");
 s=setup({allowed:false});r=await s.pilot("test",{action:"test",subscription});check(r.http===409&&s.sends.length===0,"Revoked registration blocks send");
 s=setup();r=await s.pilot("test",{action:"test",subscription});check(r.body.status==="provider_accepted"&&s.sends.length===1&&s.calls.at(-1).p.outcome==="accepted","One fixed test with matching provider receipt");
 s=setup({status:410});r=await s.pilot("test",{action:"test",subscription});check(r.body.error==="subscription_expired"&&s.calls.at(-1).p.providerStatus===410,"Expired subscription result recorded");
 s=setup({timeout:true});r=await s.pilot("test",{action:"test",subscription});check(r.body.error==="delivery_unconfirmed"&&s.sends.length===1&&s.calls.at(-1).p.outcome==="uncertain","Uncertain send not replayed");
 s=setup({recorded:false});r=await s.pilot("test",{action:"test",subscription});check(r.body.error==="delivery_unconfirmed"&&s.sends.length===1,"Missing storage receipt not reported as success");
 return checks;
}
const checks=await testPilot(source,URL);for(const c of checks)console.log("PASS "+c);console.log(checks.length+" push pilot checks passed");
