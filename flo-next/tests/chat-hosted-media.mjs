import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Materialize the same ESM filenames used by the hosted runtime. Older unchanged
// dependencies are versioned in the existing release bundle.
const backend = new URL('../backend/', import.meta.url);
const bundle = JSON.parse(readFileSync(new URL('core-beta9.3-conversation-acceptance.json', backend)));
const files = new Map(Object.entries(bundle.shared));
const localNames = ['studio-service','hosted-beta','chat-media-service','model','channel-aware-controller'];
for (const module of localNames) {
  const target = module === 'channel-aware-controller' ? 'controller' : module;
  files.set(target + '.mjs', readFileSync(new URL(module + '.mjs', backend),'utf8'));
}
const dir = await mkdtemp(join(tmpdir(), 'flo-chat-contract-'));
async function load(name) {
  return import(pathToFileURL(join(dir, name + '.mjs')).href);
}
try {
await Promise.all([...files].map(([filename, source]) => writeFile(join(dir, filename), source)));
const {makeStudioService} = await load('studio-service');
const {makeModel} = await load('model');
const {makeChatMedia} = await load('chat-media-service');
const {makeBetaHandlers} = await load('hosted-beta');
const accountId=crypto.randomUUID(),lease=crypto.randomUUID(),fileId=crypto.randomUUID(),token='synthetic';
const pic=readFileSync(new URL('./fixtures/sample-flyer.png', import.meta.url)),desc={id:fileId,mime:'image/png',name:'sample-flyer.png',size:pic.length};
const dataFile={mime:desc.mime,name:desc.name,base64:pic.toString('base64')};
const g={accountId,epoch:1,revision:1,enabled:true,background:true,notify:false,sources:{studio:true,memory:true},backgroundSources:{studio:true,memory:true}};
const db=new Map(),log=[],now=Date.now();
function row(t){return {turnId:t.turn.turnId,createdAt:new Date(now).toISOString(),question:t.turn.question,result:t.result};}
const query=async (sql,args)=>{
 assert.equal(args[0],accountId);const job=db.get(args[1]);let v;
 if(sql.includes('read_gate')||sql.includes('read_lease_gate'))v=g;
 else if(sql.includes('flo_next_rpc_reminder_user'))v={};
 else if(sql.includes('read_context')){const {refs}=JSON.parse(args[1]);v=[...db.values()].filter(t=>t.result&&(!refs||refs.includes(t.turn.turnId))).map(row);}
 else if(sql.includes('lease_turn')){if(job.result)v=null;else{job.leased=true;v={turn:job.turn,leaseId:lease}}}
 else if(sql.includes('finish_turn')){assert(job.leased);assert.equal(args[2],lease);job.result=JSON.parse(args[3]);v={accountId,turnId:args[1],committed:true}}
 else if(sql.includes('get_turn'))v={...row(job),state:'complete',seen:false};
 else throw Error('UNMOCKED SQL '+sql);
 return {rows:[{value:v}]};
};
const media=makeChatMedia('https://local.invalid','unit',async(url,req)=>{
 assert.match(url,/flo_next_chat_media$/);const {p_account:a,p_turn:t,p_action:op,p_args:b}=JSON.parse(req.body);assert.equal(a,accountId);let result;
 if(op==='claim'){
  const prev=db.get(t);if(prev)assert.deepEqual(prev.ids,b.ids);
  else db.set(t,{turn:b.request.payload,ids:b.ids,source: b.ids.length?t:b.refs.map(k=>db.get(k)).filter(x=>x?.source).at(-1)?.source});
  result={accountId,turnId:t,state:'queued'};
 }else if(op==='list'){result=db.get(t)?.ids.length?[desc]:[]}
 else if(op==='model'){
 assert.equal(b.lease,lease);const job=db.get(t);assert(job.leased);
 result={current:job.source===t,files:job.source?[dataFile]:[]};
 } else throw Error(op);
 return Response.json(result);
});
const model=makeModel({apiKey:'fixture',model:'fixture',request:async(url,req)=>{
 const j=JSON.parse(req.body);log.push(j.input);
 const plan={kind:'answer',answer:'Test receipt.',calls:[],proposal:null,after_read:null};
 return Response.json({status:'completed',output:[{type:'message',status:'completed',content:[{type:'output_text',text:JSON.stringify(plan)}]}]});
}});
const svc=makeStudioService({query,authenticate:async t=>t===token?{accountId}:null,credentialFor:async()=>({accountId}),model,media,clock:()=>now,sendNotification:async()=>({})});
const handlers=makeBetaHandlers({service:svc,clientOrigin:'https://mobile.invalid',workerKey:'p'.repeat(48),waitUntil:()=>{},kick:async()=>{}});
async function api(body){const r=await handlers.user(new Request('https://local.invalid/user',{method:'POST',headers:{Authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)}));return [r.status,await r.json()]}
const photo=crypto.randomUUID(),next=crypto.randomUUID(),legacy=crypto.randomUUID();
for(const [t,opts,q] of [[photo,{attachmentIds:[fileId],historyRefs:[]},'What time?'],[next,{historyRefs:[photo]},'What room?'],[legacy,{},'Hello.']]){
 const req={action:'submit',turnId:t,question:q,history:[],...opts};
 assert.equal((await api(req))[0],202);
 if(t===photo)assert.equal((await api(req))[0],202);
 const work=await svc.work({accountId,turnId:t});assert.equal(work.state,'complete');
 const [st,result]=await api({action:'status',turnId:t});assert.equal(st,200);
 assert.equal(result.result.answer,'Test receipt.');assert.equal(result.attachments.length,t===photo?1:0);
 assert.equal((await svc.work({accountId,turnId:t})).state,'not_claimed');
}
const [hst,h]=await api({action:'history'});assert.equal(hst,200);assert.deepEqual(h.turns[0].attachments,[desc]);assert.equal(log.length,3);
assert.equal(log[0][0].content[1].image_url,'data:image/png;base64,'+dataFile.base64);assert.equal(log[1][0].content[1].image_url,log[0][0].content[1].image_url);assert.equal(typeof log[2],'string');
const bad=await api({action:'submit',turnId:crypto.randomUUID(),question:'Bad',history:[],attachmentIds:[fileId,fileId]});assert.equal(bad[0],400);
console.log('Passed production HTTP → auth → claim → leased worker → model payload → status/history; duplicate, follow-up, legacy text and malformed attachment payload tested.');
} finally {
  await rm(dir, {recursive:true, force:true});
}
