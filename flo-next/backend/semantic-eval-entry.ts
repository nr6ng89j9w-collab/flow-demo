import {makeModel} from "./model.mjs";
import {evaluateCase} from "./corpus.mjs";
const PROJECT="https://imtxvyqiahgrnfjdnbma.supabase.co";
const json=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async req=>{
 if(req.method!=="POST")return json({error:"not_available"},405);
 const token=req.headers.get("x-flo-eval-ticket")||"";
 if(!/^[a-f0-9]{64}$/.test(token))return json({error:"unauthorized"},401);
 if(Deno.env.get("FLO_NEXT_STAGE_PROJECT_REF")!=="imtxvyqiahgrnfjdnbma"||new URL(Deno.env.get("SUPABASE_URL")||"http://invalid").origin!==PROJECT)return json({error:"invalid_stage"},503);
 const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!key)return json({error:"configuration_unavailable"},503);
 try{
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))),v=>v.toString(16).padStart(2,"0")).join("");
  const headers:Record<string,string>={apikey:key,"Content-Type":"application/json"};
  if(!key.startsWith("sb_secret_"))headers.Authorization="Bearer "+key;
  const r=await fetch(PROJECT+"/rest/v1/rpc/flo_next_rpc_take_eval_ticket",{method:"POST",headers,body:JSON.stringify({p_hash:hash}),redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!r.ok)return json({error:"ticket_unavailable"},503);
  const idx=await r.json();
  if(!Number.isInteger(idx)||idx<0||idx>17)return json({error:"unauthorized"},401);
  const model=makeModel({apiKey:Deno.env.get("FLO_NEXT_OPENAI_KEY"),model:"gpt-6.2-sol"});
  return json(await evaluateCase(idx,model));
 }catch{return json({error:"evaluation_unavailable"},503);}
});
