import {makeAssignmentsHandler} from "./assignments.mjs";
let handler: ((req: Request)=>Promise<Response>) | undefined;
Deno.serve(async req=>{
 const origin=req.headers.get("origin");
 const cors={"Access-Control-Allow-Origin":"https://nr6ng89j9w-collab.github.io","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Vary":"Origin"};
 if(origin&&origin!==cors["Access-Control-Allow-Origin"])return new Response(null,{status:403,headers:{"Vary":"Origin"}});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 try{
  if(!handler){
   if(Deno.env.get("FLO_NEXT_STAGE_PROJECT_REF")!=="imtxvyqiahgrnfjdnbma")throw Error("invalid_stage");
   handler=makeAssignmentsHandler({accountId:Deno.env.get("FLO_NEXT_BETA_USER_ID"),publishableKey:Deno.env.get("FLO_NEXT_PUBLISHABLE_KEY"),serviceKey:Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),projectUrl:Deno.env.get("SUPABASE_URL")});
  }
  return await handler(req);
 }catch{return new Response(JSON.stringify({error:"Assignments are temporarily unavailable."}),{status:503,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});}
});
