// Inactive server-side adapter candidate. No browser API, provider credentials or public RPC routes.
// The only SQL statements accepted here are fixed, parameterized staging operations.
const uuid=s=>typeof s==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const key=k=>k&&uuid(k.accountId)&&uuid(k.jobId);
const lease=k=>key(k)&&uuid(k.leaseId);
const exact=(o,ks)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(x=>Object.hasOwn(o,x));
const SQL=Object.freeze({
 lease:"select flo_next_stage.prep_lease($1::uuid,$2::uuid) as value",
 authorize:"select flo_next_stage.prep_authorize($1::uuid,$2::uuid,$3::uuid) as value",
 finish:"select flo_next_stage.prep_finish($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as value",
 release:"select flo_next_stage.prep_release($1::uuid,$2::uuid,$3::uuid,$4::boolean) as value",
 memory:"select flo_next_stage.prep_memory($1::uuid,$2::uuid,$3::uuid) as value",
 scan:"select account_id,job_id from flo_next_stage.prep_scan($1::integer)",
 schedule:"select flo_next_stage.prep_schedule($1::uuid,$2::jsonb) as value",
 list:"select flo_next_stage.prep_list($1::uuid) as value",
 acknowledge:"select flo_next_stage.prep_ack($1::uuid,$2::uuid) as value",
 cancel:"select flo_next_stage.prep_cancel($1::uuid,$2::uuid,$3::boolean) as value",
 sweep:"select flo_next_stage.prep_sweep() as value"
});
export function makePreparationStore({query}){
 if(typeof query!=="function")throw Error("invalid_preparation_store");
 const one=async(op,args)=>{const r=await query(SQL[op],args);if(!Array.isArray(r?.rows)||r.rows.length!==1||!Object.hasOwn(r.rows[0],"value"))throw Error("invalid_preparation_receipt");return r.rows[0].value};
 const ids=x=>{if(!key(x))throw Error("invalid_preparation_key");return [x.accountId,x.jobId]};
 const leased=x=>{if(!lease(x))throw Error("invalid_preparation_lease");return [...ids(x),x.leaseId]};
 return Object.freeze({
  lease:x=>one("lease",ids(x)),
  authorize:x=>one("authorize",leased(x)),
  finish:x=>{const p=JSON.stringify(x.result);if(typeof p!=="string"||p.length>16000)throw Error("invalid_preparation_result");return one("finish",[...leased(x),p])},
  release:x=>{if(typeof x.retry!=="boolean")throw Error("invalid_retry");return one("release",[...leased(x),x.retry])},
  memory:x=>one("memory",leased(x)),
  scan:async limit=>{if(!Number.isInteger(limit)||limit<1||limit>20)throw Error("invalid_scan_limit");const r=await query(SQL.scan,[limit]);if(!Array.isArray(r?.rows)||r.rows.length>limit||r.rows.some(x=>!uuid(x.account_id)||!uuid(x.job_id)))throw Error("invalid_scan_receipt");return r.rows.map(x=>({accountId:x.account_id,jobId:x.job_id}))},
  // Future management routes must derive accountId from authenticated beta session and
  // require a real user confirmation. These helpers are not exposed to the model.
  schedule:(accountId,req)=>{if(!uuid(accountId)||req?.confirmed!==true||!exact(req,["confirmed","includeMemory","jobId","kind","objective","runAt","taskId","taskRevision","window"]))throw Error("invalid_preparation_request");return one("schedule",[accountId,JSON.stringify(req)])},
  list:accountId=>{if(!uuid(accountId))throw Error("invalid_account");return one("list",[accountId])},
  acknowledge:x=>one("acknowledge",ids(x)),
  cancel:x=>{if(x.confirmed!==true)throw Error("confirmation_required");return one("cancel",[...ids(x),true])},
  sweep:()=>one("sweep",[])
 });
}
function scope(g,k,c){
 if(!g||g.accountId!==k.accountId||g.enabled!==true||g.background!==true||g.sources?.studio!==true||g.backgroundSources?.studio!==true||!c||c.day!==""||c.instructor!=="")return false;
 const expected=g.kind==="studio_check"?"studio_bookings":g.kind==="studio_draft"?"studio_promotion":null;
 if(!expected||!["today","tomorrow","rest_of_week","next_seven_days"].includes(g.window))return false;
 return c.tool===expected&&c.window===g.window||c.tool==="memory"&&c.window==="decision_preferences"&&g.sources?.memory===true&&g.backgroundSources?.memory===true;
}
const denied=()=>({status:"unavailable"});
/** Uses the existing, unchanged Arketa transport and projection factories.
 * Credentials are bound by the existing trusted server credential resolver.
 * Neither raw provider data nor a new provider permission is exposed to the model.
 */
export function makePreparationReader({store,credentialFor,makeArketaStudioTransport,makeReadAdapters,clock=Date.now,request,timeout}){
 if(typeof store?.authorize!=="function"||typeof store?.memory!=="function"||typeof credentialFor!=="function"||typeof makeArketaStudioTransport!=="function"||typeof makeReadAdapters!=="function")throw Error("invalid_preparation_reader");
 return async r=>{
  if(!lease(r)||!Number.isFinite(r.requestedAt))return denied();
  const k={accountId:r.accountId,jobId:r.jobId,leaseId:r.leaseId},c=r.call;
  const current=async()=>{try{return scope(await store.authorize(k),k,c)}catch{return false}};
  if(!await current())return denied();
  try{
   let studio;
   const transport={
    connection:async(action,args)=>{
     if(!["studio_bookings","studio_promotion"].includes(c.tool)||action!=="studio_promotion_snapshot"||!exact(args,[])||!await current())throw Error("preparation_source_denied");
     if(!studio){const credential=await credentialFor(k.accountId);if(credential?.accountId!==k.accountId||!await current())throw Error("preparation_source_denied");studio=makeArketaStudioTransport({accountId:k.accountId,credential,authorize:current,clock,...(request?{request}:{}),...(timeout?{timeout}:{})});}
     return studio.connection(action,args);
    },
    memoryRows:async()=>{
     if(c.tool!=="memory"||!await current())throw Error("preparation_memory_denied");
     const rows=await store.memory(k);
     if(!Array.isArray(rows)||rows.length>40||rows.some(n=>!exact(n,["category","content","updated_at"])||!["business","preference"].includes(n.category)||typeof n.content!=="string"||!n.content.trim()||n.content.length>400)||!await current())throw Error("preparation_memory_unavailable");
     return rows;
    }
   };
   const adapter=makeReadAdapters({accountId:k.accountId,turnId:k.jobId,transport,clock,authorizeCall:async x=>x.accountId===k.accountId&&x.turnId===k.jobId&&x.call?.tool===c.tool&&x.call?.window===c.window&&x.call?.instructor===c.instructor&&x.call?.day===c.day&&await current()});
   const result=await adapter({accountId:k.accountId,turnId:k.jobId,call:c,requestedAt:r.requestedAt});
   return await current()?result:denied();
  }catch{return denied();}
 };
}
