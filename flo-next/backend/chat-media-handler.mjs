const fileLimit=4*1024*1024;
const turnPattern=/^[a-zA-Z0-9_-]{1,100}$/;
const uuidPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const allowedTypes=new Set(["image/png","image/jpeg","image/webp","application/pdf"]);

async function readBody(req,limit) {
  if(Number(req.headers.get("Content-Length"))>limit)throw Error("too_large");
  const reader=req.body?.getReader();
  if(!reader)throw Error("invalid_media");
  let total=0;const chunks=[];
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>limit){await reader.cancel();throw Error("too_large")}
      chunks.push(value);
    }
  } finally {reader.releaseLock()}
  return new Blob(chunks,{type:req.headers.get("Content-Type")||"application/octet-stream"});
}
function matchesType(bytes,type) {
  const starts=(...signature)=>signature.every((b,i)=>bytes[i]===b);
  const text=(from,len)=>String.fromCharCode(...bytes.subarray(from,from+len));
  if(type==="image/png")return starts(137,80,78,71,13,10,26,10);
  if(type==="image/jpeg")return starts(255,216,255);
  if(type==="image/webp")return text(0,4)==="RIFF"&&text(8,4)==="WEBP";
  return type==="application/pdf"&&text(0,5)==="%PDF-";
}
function base64(bytes) {
  let encoded="";
  // Divisible by three so intermediate chunks need no padding.
  for(let offset=0;offset<bytes.length;offset+=24576)
    encoded+=btoa(String.fromCharCode(...bytes.subarray(offset,offset+24576)));
  return encoded;
}
const statuses={invalid_media:400,unauthorized:401,media_denied:403,media_missing:404,media_expired:410,
  media_sealed:409,media_conflict:409,too_large:413,unsupported_type:415,media_count:422,media_quota:429};
export function createMediaHandler({origin,authorize,store}) {
  const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",Vary:"Origin",
    "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
  const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,"Content-Type":"application/json"}});
  return async req=>{
    if(req.headers.get("Origin")&&req.headers.get("Origin")!==origin)return json({error:"media_denied"},403);
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return json({error:"Use POST."},405);
    try{
      const bearer=/^Bearer ([^\s]{1,8192})$/i.exec(req.headers.get("Authorization")||"");
      if(!bearer)throw Error("unauthorized");
      const account=await authorize(bearer[1]);
      if(!account)throw Error("unauthorized");
      const contentType=req.headers.get("Content-Type")||"";
      if(/^multipart\/form-data(?:;|$)/i.test(contentType)){
        const blob=await readBody(req,fileLimit+32768);
        const form=await new Response(blob,{headers:{"Content-Type":contentType}}).formData().catch(()=>{throw Error("invalid_media")});
        const turn=form.get("turnId"),id=form.get("id"),file=form.get("file");
        if([...form.keys()].length!==3||typeof turn!=="string"||!turnPattern.test(turn)||typeof id!=="string"||
          !uuidPattern.test(id)||!(file instanceof Blob)||!file.size||typeof file.name!=="string"||
          !file.name.trim()||file.name.length>200||/[\u0000-\u001f\u007f]/.test(file.name))throw Error("invalid_media");
        if(file.size>fileLimit)throw Error("too_large");
        if(!allowedTypes.has(file.type))throw Error("unsupported_type");
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(!matchesType(bytes,file.type))throw Error("unsupported_type");
        const payload={id,name:file.name,mime:file.type,base64:base64(bytes)};
        try{return json(await store.call(account,turn,"put",payload),201)}
        catch(error){
          if(error.message!=="media_sealed")throw error;
          const existing=await store.call(account,turn,"read",{id});
          if(existing.name!==payload.name||existing.mime!==payload.mime||existing.base64!==payload.base64)throw Error("media_conflict");
          return json({id,name:file.name,mime:file.type,size:file.size});
        }
      }
      if(!/^application\/json(?:;|$)/i.test(contentType))throw Error("unsupported_type");
      const blob=await readBody(req,2048);
      const body=await new Response(blob).json().catch(()=>{throw Error("invalid_media")});
      if(!body||typeof body.turnId!=="string"||!turnPattern.test(body.turnId)||!["list","read","remove"].includes(body.action)||
        Object.keys(body).length!==(body.action==="list"?2:3)||body.action!=="list"&&!uuidPattern.test(body.id||""))throw Error("invalid_media");
      const result=await store.call(account,body.turnId,body.action,body.action==="list"?{}:{id:body.id});
      if(body.action!=="read")return json(result);
      if(!allowedTypes.has(result.mime))throw Error("invalid_media");
      const content=Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0));
      return new Response(content,{headers:{...headers,"Content-Type":result.mime,"Content-Length":String(content.length)}});
    }catch(error){
      const code=Object.hasOwn(statuses,error?.message)?error.message:"media_unavailable";
      return json({error:code},statuses[code]||503);
    }
  };
}
