import {makeArketaStudioTransport} from "./arketa-studio.mjs";
import {makeStageRpc} from "./stage-rpc.mjs";

const origin = "https://nr6ng89j9w-collab.github.io";
const headers = {"Access-Control-Allow-Origin":origin, "Access-Control-Allow-Methods":"POST, OPTIONS",
 "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info", "Vary":"Origin",
 "Cache-Control":"no-store", "Content-Type":"application/json"};
const respond = (status,body) => new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req => {
 if(req.headers.get("Origin") && req.headers.get("Origin")!==origin)return respond(403,{});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return respond(405,{});
 try {
  const body=await req.json();
  if(!body||Object.keys(body).length!==1||!["schedule","access"].includes(body.action))return respond(400,{});
  const env=name=>Deno.env.get(name);
  const projectUrl=new URL(env("SUPABASE_URL")).origin, accountId=env("FLO_NEXT_BETA_USER_ID");
  if(projectUrl!=="https://imtxvyqiahgrnfjdnbma.supabase.co"||!accountId)throw Error();
  const token=req.headers.get("Authorization");
  if(!token?.startsWith("Bearer "))return respond(401,{});
  const user=await fetch(projectUrl+"/auth/v1/user",{headers:{apikey:env("FLO_NEXT_PUBLISHABLE_KEY"),Authorization:token},redirect:"error"});
  if(!user.ok||(await user.json()).id!==accountId)return respond(403,{});
  const {query}=makeStageRpc({projectUrl,serviceKey:env("SUPABASE_SERVICE_ROLE_KEY")});
  async function authorize(){
   const {rows}=await query("select flo_next_stage.read_gate($1::uuid) as value",[accountId]);
   const gate=rows[0]?.value;
   return gate?.accountId===accountId&&gate.enabled===true&&gate.sources?.studio===true;
  }
  if(!await authorize())return respond(403,{});
  if(body.action==="access")return respond(200,{localPayroll:true});
  const credential={accountId,partnerId:env("FLO_NEXT_ARKETA_PARTNER_ID"),apiKey:env("FLO_NEXT_ARKETA_READ_KEY")};
  const transport=makeArketaStudioTransport({accountId,credential,authorize});
  const snapshot=await transport.connection("studio_promotion_snapshot");
  if(!snapshot.schedule)return respond(503,{});
  return respond(200,{schedule:snapshot.schedule,checkedAt:snapshot.checked_at});
 }catch{return respond(503,{});}
});
