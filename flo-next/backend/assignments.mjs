
const ORIGIN="https://nr6ng89j9w-collab.github.io",BASE="https://imtxvyqiahgrnfjdnbma.supabase.co";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CORS={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Vary":"Origin"};
const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===keys.slice().sort().join(",");
const states=["open","in_progress","waiting","completed","canceled"];
function valid(b){
 if(exact(b,["action"])&&b.action==="list")return true;
 if(!b||b.confirmed!==true||typeof b.taskId!=="string"||!UUID.test(b.taskId))return false;
 const rev=Number.isSafeInteger(b.revision)&&b.revision>=1&&b.revision<=999999999;
 if(b.action==="delete")return exact(b,["action","taskId","revision","confirmed"])&&rev;
 const create=b.action==="create";
 if(!create&&b.action!=="update")return false;
 if(!exact(b,["action","taskId","confirmed","title","owner","dueDate",...(create?[]:["status","revision"])]))return false;
 return typeof b.title==="string"&&b.title.trim().length>0&&b.title.length<=400&&!/[\x00-\x1f\x7f]/.test(b.title)&&["flo","devon"].includes(b.owner)&&(b.dueDate===null||typeof b.dueDate==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(b.dueDate))&&(create||rev&&states.includes(b.status));
}
function json(data,status=200,cors=CORS){return new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}})}
async function body(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))throw Error("invalid");
 const size=req.headers.get("content-length");
 if(size!==null&&(!/^\d+$/.test(size)||Number(size)>6000))throw Error("invalid");
 const stream=req.body?.getReader();if(!stream)throw Error("invalid");
 const decoder=new TextDecoder("utf-8",{fatal:true});let raw="",bytes=0;
 try{while(true){const {value,done}=await stream.read();if(done)break;bytes+=value.byteLength;if(bytes>6000){await stream.cancel();throw Error("invalid")}raw+=decoder.decode(value,{stream:true});}return JSON.parse(raw+decoder.decode());}finally{stream.releaseLock()}
}
export function makeAssignmentsHandler({accountId,publishableKey,serviceKey,projectUrl,request=fetch}){
 if(!UUID.test(accountId??"")||typeof publishableKey!=="string"||!publishableKey||typeof serviceKey!=="string"||!serviceKey||![BASE,BASE+"/"].includes(projectUrl))throw Error("invalid_stage");
 const serverHeaders={apikey:serviceKey,"Content-Type":"application/json"};
 if(!serviceKey.startsWith("sb_secret_"))serverHeaders.Authorization="Bearer "+serviceKey;
 return async req=>{
  const origin=req.headers.get("origin");
  if(origin&&origin!==ORIGIN)return json({error:"Origin not allowed."},403,{"Vary":"Origin"});
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
  if(req.method!=="POST")return json({error:"Use POST."},405);
  const m=/^Bearer ([^\s]{1,8192})$/i.exec(req.headers.get("authorization")??"");
  if(!m)return json({error:"Sign in first."},401);
  let b;try{b=await body(req);if(!valid(b))throw Error("invalid")}catch{return json({error:"Invalid assignment request."},400)}
  try{
   const auth=await request(BASE+"/auth/v1/user",{headers:{apikey:publishableKey,Authorization:"Bearer "+m[1]},redirect:"error",signal:AbortSignal.timeout(8000)});
   if(!auth.ok){if(auth.status===401||auth.status===403)return json({error:"Sign in first."},401);return json({error:"Authentication unavailable."},503);}
   const user=await auth.json();
   if(user?.id!==accountId||!user.email_confirmed_at||user.is_anonymous)return json({error:"This beta account is not authorized."},403);
   const r=await request(BASE+"/rest/v1/rpc/flo_next_rpc_assignments",{method:"POST",headers:serverHeaders,body:JSON.stringify({p_account:accountId,p_request:b}),redirect:"error",signal:AbortSignal.timeout(10000)});
   const data=await r.json();
   if(r.ok)return json(data);
   const errors={assignment_not_authorized:[403,"This beta account is not authorized."],invalid_assignment:[400,"Invalid assignment request."],assignment_conflict:[409,"Assignment changed. Refresh before editing."],assignment_limit:[409,"Assignment limit reached. Remove old assignments first."],assignment_not_found:[404,"Assignment not found."]};
   const known=Object.hasOwn(errors,data?.message)?errors[data.message]:null;
   return known?json({error:known[1]},known[0]):json({error:"Assignments are temporarily unavailable."},503);
  }catch{return json({error:"Assignments are temporarily unavailable."},503);}
 };
}
