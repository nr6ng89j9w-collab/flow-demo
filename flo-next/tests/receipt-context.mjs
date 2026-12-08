import {readFileSync} from "node:fs";
const bundle=JSON.parse(readFileSync(new URL("../backend/core-beta9.2-receipts.json",import.meta.url),"utf8"));

async function checkReceiptContext(bundle){
 const strip=s=>s.replace(/^import .*;\s*$/gm,"").replace(/\bexport\s+(?=(?:async\s+)?function|const|class)/g,"");
 const core=new Function(strip(bundle.shared["controller.mjs"])+"\nreturn {submitTurn};")();
 const store=new Function(strip(bundle.shared["queue-store.mjs"])+"\nreturn {makeQueueStore,makeWorkerScan};")();
 const load=new Function("submitTurn","makeQueueStore","makeWorkerScan","executeQueuedTurn","notifyUnseen","makeReadAdapters","makeArketaStudioTransport",strip(bundle.shared["studio-service.mjs"])+"\nreturn {makeStudioService,hydrateContext,reconciledProposal};");
 const {makeStudioService,hydrateContext,reconciledProposal}=load(core.submitTurn,store.makeQueueStore,store.makeWorkerScan,()=>{},()=>{},()=>{},()=>{});
 const accountId="12345678-1234-4234-8234-123456789abc",taskId="12345678-1234-4234-8234-123456789abd",turnId="12345678-1234-4234-8234-123456789abe",newId="12345678-1234-4234-8234-123456789abf";
 const p={kind:"assignment_update",title:"Synthetic supplies",owner:"devon",dueDate:"2026-12-11",status:"completed",taskId,revision:1};
 const current={state:"record_current",kind:"assignment",title:p.title,owner:p.owner,dueDate:p.dueDate,status:"completed",revision:2};
 const row={turnId,question:"Take the supplies off my list.",result:{answer:"I've prepared the update.",proposal:p,drafts:[]},createdAt:"2026-12-08T11:00:00Z",proposalState:current};
 const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label)};
 const msg=r=>hydrateContext([r],"Thanks.")[1].content;
 check(msg(row).includes("Server-verified current record")&&msg(row).includes('"status":"completed"')&&msg(row).includes("proposal is obsolete"),"Completed record replaces stale pending-approval context");
 check(msg({...row,proposalState:{...current,revision:1}}).includes("save not verified"),"Same revision cannot confirm completion");
 check(msg({...row,proposalState:{...current,status:"open",revision:3}}).includes('"status":"open"'),"Later verified record changes supersede the old proposal");
 check(msg({...row,proposalState:{state:"record_missing"}}).includes("no longer exists"),"Missing assignment cannot be reapproved");
 check(msg({...row,proposalState:{state:"not_verified"}}).includes("save not verified"),"Pending proposal retains uncertainty");
 check(msg({...row,proposalState:{...current,title:"x".repeat(401)}}).includes("save not verified"),"Malformed current record rejected");
 check(msg({...row,proposalState:{...current,dueDate:"2026-02-30"}}).includes("save not verified"),"Invalid current due date rejected");
 const mem={...row,result:{answer:"Review this note.",proposal:{kind:"memory_save",category:"preference",content:"Synthetic preference"}},proposalState:{state:"record_current",kind:"memory"}};
 check(msg(mem).includes('"kind":"memory"')&&!msg(mem).includes("save not verified"),"Stored memory existence resolves old approval");
 check(msg({...mem,proposalState:null}).includes("save not verified"),"Memory not confirmed when state unavailable");
 const create={...row,result:{answer:"Prepared assignment.",proposal:{kind:"assignment_create",title:"Synthetic task",owner:"devon",dueDate:null,status:"open",taskId:null,revision:null}},proposalState:{...current,status:"open",revision:1}};
 check(reconciledProposal(create)?.status==="open","Stable-ID creation reconciles persisted record");
 check(msg({...row,result:{answer:"Thanks!"},proposalState:current})==="Thanks!","Ordinary conversation unchanged");
 const long={...row,result:{...row.result,answer:"x".repeat(4000)}};
 check(msg(long).length<=2000&&msg(long).includes("Server-verified"),"History limit preserves reconciled state");
 const now=Date.parse("2026-12-08T12:00:00Z"),g={accountId,epoch:1,revision:1,enabled:true,background:true,notify:false,sources:{studio:true,memory:true},backgroundSources:{studio:true,memory:true}};
 let fixture=row,claimed=null;
 const service=makeStudioService({query:async(sql,args)=>{
  let value;
  if(sql.includes("read_gate"))value=g;
  else if(sql.includes("read_context")){if(args[0]!==accountId)throw Error("unexpected account");value=[fixture];}
  else if(sql.includes("claim_context_turn")){claimed=JSON.parse(args[3]);value={accountId,turnId:newId,state:"queued"};}
  else throw Error("Unexpected query "+sql);
  return {rows:[{value}]};
 },authenticate:async()=>({accountId}),credentialFor:async()=>({accountId}),model:async()=>{throw Error("not a live model test")},sendNotification:async()=>({}),request:async()=>{},clock:()=>now});
 const result=await service.submit("synthetic",{turnId:newId,question:"Thanks",history:[],historyRefs:[turnId],background:true});
 check(claimed?.payload?.history?.[1]?.content?.includes("Server-verified current record")&&claimed.payload.question==="Thanks","Actual service admission gives queued controller verified state without changing user message");
 const history=await service.history("synthetic");check(!Object.hasOwn(history[0].result,"proposal"),"History recovery omits obsolete approval card");
 fixture={...row,proposalState:{state:"not_verified"}};const pending=await service.history("synthetic");check(pending[0].result.proposal?.kind==="assignment_update","Unverified approval remains recoverable");
 return checks;
}

const checks=await checkReceiptContext(bundle);for(const c of checks)console.log("PASS "+c);console.log(checks.length+" receipt-context checks passed");
