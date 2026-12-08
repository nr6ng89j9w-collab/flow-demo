const REPORTING_MCP="https://reporting-mcp.arketa.com/mcp";
class McpFailure extends Error {
  constructor(public step:string,public status:number|null=null){super(step);}
}
async function rpcMessage(res:Response,id:number,step:string):Promise<any>{
  const reader=res.body?.getReader();if(!reader)throw new McpFailure(step);
  const decoder=new TextDecoder();let size=0,buffer="";
  const sse=(res.headers.get("content-type")||"").includes("text/event-stream");
  try{
    while(true){
      const {done,value}=await reader.read();
      if(value){size+=value.byteLength;if(size>512000)throw new McpFailure("response_limit");buffer+=decoder.decode(value,{stream:true});}
      if(done)buffer+=decoder.decode();
      if(sse){
        buffer=buffer.replace(/\r\n/g,"\n");
        let boundary:number;
        while((boundary=buffer.indexOf("\n\n"))>=0){
          const event=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
          const data=event.split("\n").filter(x=>x.startsWith("data:")).map(x=>x.slice(5).trimStart()).join("\n");
          if(!data)continue;
          let msg:any;try{msg=JSON.parse(data);}catch{continue;}
          if(msg?.id===id)return msg;
        }
      }else if(done){const msg=JSON.parse(buffer);if(msg?.id===id)return msg;}
      if(done)throw new McpFailure(step);
    }
  }finally{try{await reader.cancel();}catch{}}
}
function reportPayload(result:any):{payload:unknown,format:string}{
 if(!result||result.isError===true)throw new McpFailure("tool_result_error");
 if(result.structuredContent!==undefined&&result.structuredContent!==null)return {payload:result.structuredContent,format:"structured"};
 if(Array.isArray(result.content)){
   const texts=result.content.filter((p:any)=>p?.type==="text"&&typeof p.text==="string");
   if(texts.length===1){try{return {payload:JSON.parse(texts[0].text),format:"json_text"};}catch{return {payload:null,format:"plain_text_not_exposed"};}}
   if(texts.length>1){try{return {payload:texts.map((t:any)=>JSON.parse(t.text)),format:"multiple_json_text"};}catch{return {payload:null,format:"mixed_text_not_exposed"};}}
 }
 return {payload:null,format:"unrecognized"};
}
const KPI_NAMES:Record<string,string>={
 grossrevenue:"Gross revenue",grosssales:"Gross sales",netrevenue:"Net revenue",netsales:"Net sales",
 bookings:"Bookings",totalbookings:"Bookings",bookingcount:"Bookings",
 attendance:"Attendance",totalattendance:"Attendance",visits:"Visits",attendancecount:"Attendance",
 newleads:"New leads",newclients:"New clients",newsubscriptions:"New subscriptions",
 introofferconversion:"Intro offer conversion",introofferconversionrate:"Intro offer conversion",
 introconversion:"Intro offer conversion",introconversionrate:"Intro offer conversion",
 totalrevenue:"Total revenue",totalsales:"Total sales"
};
const canonical=(s:unknown)=>typeof s==="string"?s.toLowerCase().replace(/[^a-z0-9]/g,""):"";
const scalar=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=1e12?v:null;
function reportDate(v:unknown):string|null {
 if(typeof v!=="string"||! /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(v)||!Number.isFinite(Date.parse(v)))return null;
 return v;
}

function reportedRange(p:any){
 return {start:reportDate(p?.startDate??p?.start??p?.from??p?.start_date),end:reportDate(p?.endDate??p?.end??p?.to??p?.end_date)};
}
export async function readFinancials(key:string){
 const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const args={startDate:day.slice(0,7)+"-01",endDate:day};
  let session:string|null=null,version="2025-11-25",sequence=0;
  const deadline=AbortSignal.timeout(12000);
  const headers=()=>({"X-API-KEY":key,"Accept":"application/json, text/event-stream","Content-Type":"application/json","MCP-Protocol-Version":version,...(session?{"MCP-Session-Id":session}:{})});
  const post=async(method:string,params:Record<string,unknown>,notification=false)=>{
    const id=++sequence;
    const res=await fetch(REPORTING_MCP,{method:"POST",headers:headers(),redirect:"error",signal:deadline,body:JSON.stringify({jsonrpc:"2.0",...(notification?{}:{id}),method,params})});
    if(!res.ok){await res.body?.cancel().catch(()=>{});throw new McpFailure(method,res.status);}
    if(method==="initialize"){const s=res.headers.get("mcp-session-id");if(s&&s.length<=512)session=s;}
    if(notification){await res.body?.cancel().catch(()=>{});return null;}
    const msg=await rpcMessage(res,id,method);
    if(msg.error||!msg.result)throw new McpFailure(method);
    return msg.result;
  };
  try{
    let modern=false;
    try{
      const init=await post("initialize",{protocolVersion:version,capabilities:{},clientInfo:{name:"Flo reporting discovery",version:"0.36"}});
      if(!["2025-03-26","2025-06-18","2025-11-25"].includes(init.protocolVersion))throw new McpFailure("unsupported_protocol");
      version=init.protocolVersion;
      await post("notifications/initialized",{},true);
    }catch(e){
      if(!(e instanceof McpFailure)||e.step!=="initialize"||![null,400,404,405,422].includes(e.status))throw e;
      version="2026-07-28";session=null;modern=true;
    }
    const meta=modern?{_meta:{"io.modelcontextprotocol/protocolVersion":version,"io.modelcontextprotocol/clientInfo":{name:"Flo reporting discovery",version:"0.15"},"io.modelcontextprotocol/clientCapabilities":{}}}:{};
    const result=await post("tools/call",{...meta,name:"studio_kpis",arguments:{...args,context:"Studio owner dashboard. Aggregate financial metrics only."}});
 const payload:any=reportPayload(result).payload;
 if(!Array.isArray(payload?.metrics))throw Error("unavailable");
 const period=reportedRange(payload.period);
 const metrics=payload.metrics.slice(0,30).flatMap((m:any)=>{
  const label=KPI_NAMES[canonical(m?.key)]||KPI_NAMES[canonical(m?.label)],value=scalar(m?.value);
  return value!==null&&["Gross revenue","Gross sales","Net revenue","Net sales","Total revenue","Total sales"].includes(label)?[{label,value}]:[];
 });
 if(!metrics.length)throw Error("unavailable");
 return {period,metrics,currency:/^[A-Z]{3}$/.test(payload.currency)?payload.currency:null};
 }finally{
  if(session){try{const r=await fetch(REPORTING_MCP,{method:"DELETE",headers:headers(),redirect:"error",signal:AbortSignal.timeout(1500)});await r.body?.cancel();}catch{}}
 }
}

