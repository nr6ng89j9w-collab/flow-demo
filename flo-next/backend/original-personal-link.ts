import {discover,selectedWeek} from "./personal-week.ts";
const next="https://imtxvyqiahgrnfjdnbma.supabase.co";
const nextKey="sb_publishable_awP_kZNQyF04BXqGgpJYLQ_gk-vBFCo";
const headers={"Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(status:number,data:object)=>new Response(JSON.stringify(data),{status,headers});
Deno.serve(async req=>{
 if(req.method!=="POST")return reply(405,{});
 try{
  const auth=req.headers.get("X-Flo-Next-Authorization")||"";
  if(!/^Bearer [^\s]+$/.test(auth))return reply(401,{});
  const nh={Authorization:auth,apikey:nextKey,"Content-Type":"application/json"};
  const options={redirect:"error" as const,signal:AbortSignal.timeout(8000)};
  const [user,access]=await Promise.all([fetch(next+"/auth/v1/user",{headers:nh,...options}),fetch(next+"/functions/v1/flo-next-workspace",{method:"POST",headers:nh,body:'{"action":"access"}',...options})]);
  if(!user.ok||!access.ok||(await access.json()).localPayroll!==true)return reply(403,{});
  const uid=(await user.json()).id;
  const original=new URL(Deno.env.get("SUPABASE_URL")!).origin;
  if(original!=="https://smogvhihlxcdnmhbttqx.supabase.co")throw Error();
  const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const sh={apikey:service,...(service.startsWith("sb_secret_")?{}:{Authorization:"Bearer "+service}),"Content-Type":"application/json"};
  const table=original+"/rest/v1/flo_personal_calendar_links";
  const linkUrl=table+"?next_id=eq."+encodeURIComponent(uid);
  const body=await req.json();
  if(body.action==="unlink")return (await fetch(linkUrl,{method:"DELETE",headers:sh,...options})).ok?reply(200,{status:"unlinked"}):reply(503,{});
  if(!["read","link"].includes(body.action))return reply(400,{});
  const found=await fetch(linkUrl+"&select=original_id,calendar_id",{headers:sh,...options});
  if(!found.ok)throw Error();
  const [existing]=await found.json();
  let id=existing?.original_id;
  if(body.action==="link"){
   if(typeof body.proof!=="string"||body.proof.length>8192)return reply(400,{});
   const old=await fetch(original+"/auth/v1/user",{headers:{apikey:Deno.env.get("SUPABASE_ANON_KEY")!,Authorization:"Bearer "+body.proof},...options});
   if(!old.ok)return reply(403,{});
   id=(await old.json()).id;
   if(existing&&existing.original_id!==id)return reply(409,{});
  }else if(!existing)return reply(200,{status:"unlinked",events:[]});
  const profile=await fetch(original+"/rest/v1/flo_profiles?user_id=eq."+encodeURIComponent(id)+"&active=eq.true&display_name=eq.Chad&studio_role=eq.developer&select=user_id",{headers:sh,...options});
  if(!profile.ok||(await profile.json()).length!==1)return reply(403,{});
  const conn=JSON.parse(Deno.env.get("FLO_ICLOUD_CONNECTIONS")||"{}")[id];
  if(!conn)return reply(409,{error:"original_unconfigured"});
  if(body.action==="link"){
   const matches=(await discover(conn.email,conn.app_password)).filter(c=>c.name.trim().toLowerCase()==="personal");
   if(matches.length!==1)return reply(409,{error:"personal_calendar_unconfirmed"});
   if(existing)return existing.calendar_id===matches[0].id?reply(200,{status:"linked"}):reply(409,{});
   const write=await fetch(table,{method:"POST",headers:sh,body:JSON.stringify({next_id:uid,original_id:id,calendar_id:matches[0].id}),...options});
   return write.ok?reply(200,{status:"linked"}):reply(409,{});
  }
  const day=body.week,ms=typeof day==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(day)?Date.parse(day+"T00:00:00Z"):NaN;
  if(!Number.isFinite(ms)||new Date(ms).getUTCDay()!==1||Math.abs(ms-Date.now())>370*86400000)return reply(400,{});
  const report=await selectedWeek({...conn,calendar_ids:[existing.calendar_id]},day);
  const fresh=await fetch(linkUrl+"&select=calendar_id",{headers:sh,redirect:"error",signal:AbortSignal.timeout(8000)});
  if(!fresh.ok||(await fresh.json())[0]?.calendar_id!==existing.calendar_id)return reply(403,{});
  return reply(200,report);
 }catch{return reply(503,{});}
});
