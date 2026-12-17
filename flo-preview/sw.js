/* Cora push reception. Only a short-lived opaque click inbox uses CacheStorage.
 * No page cache, credentials, arbitrary routes, or private reminder text in notifications. */
const SCOPE="/flow-demo/flo-preview/";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const UUID_PATTERN=UUID;
// Only opaque notification-click IDs and short-lived timestamps, never chat, credentials or reminder text.
const CLICK_CACHE="flo-preview-click-inbox-v1",CLICK_TTL=15*60*1000,CLICK_CAP=20;
function clickKey(scope,id){const u=new URL(scope);u.search="";u.hash="";u.searchParams.set("flo-click",id);return u.href;}
function clickId(scope,raw){
 try{const u=new URL(raw),s=new URL(scope),id=u.searchParams.get("flo-click");
  return u.origin===s.origin&&u.pathname===s.pathname&&UUID_PATTERN.test(id??"")&&u.href===clickKey(scope,id)?id:null;
 }catch{return null;}
}
async function readClickInbox(scope,cache,now=Date.now()){
 const rows=[];
 for(const req of await cache.keys()){
  const id=clickId(scope,req.url);
  const r=id?await cache.match(req):null,at=r?Number(await r.text()):NaN;
  if(!id||!Number.isSafeInteger(at)||at<now-CLICK_TTL||at>now+5000){await cache.delete(req);continue;}
  rows.push({id,at});
 }
 rows.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
 for(const row of rows.slice(0,Math.max(0,rows.length-CLICK_CAP)))await cache.delete(clickKey(scope,row.id));
 return rows.slice(-CLICK_CAP);
}
async function rememberClick(scope,id){
 if(!UUID.test(id??""))return false;
 try{const cache=await caches.open(CLICK_CACHE);
  await cache.put(clickKey(scope,id),new Response(String(Date.now()),{headers:{"Content-Type":"text/plain"}}));
  await readClickInbox(scope,cache);
  return true;
 }catch{return false;}
}
function ownWindow(value){
 try{const u=new URL(value),scope=new URL(self.registration.scope);
  return scope.pathname===SCOPE&&u.origin===scope.origin&&u.pathname.startsWith(SCOPE);
 }catch{return false}
}
self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("push",e=>{
 let p={};try{p=e.data?.json()||{}}catch{}
 const reminder=p.type==="reminder"&&typeof p.id==="string"&&UUID.test(p.id);
 const test=p.type==="test";
 const update=["brief","inbox","attention","hello"].includes(p.type)&&UUID.test(p.id??"");
 const body=update&&p.type==="hello"?"A little note from Cora.":update&&p.type==="attention"?"Something needs your attention.":p.type==="review"&&UUID.test(p.turnId??"")?"Your reply is ready.":update?(p.type==="brief"?"Your morning brief is ready.":"Your inbox update is ready."):test?"Your Cora notifications are working.":reminder?"A reminder from Cora is ready.":p.type==="preparation_ready"?"I've prepared something for you.":"Cora has something for you to review.";
 const tag=update?"flo-"+p.type+"-"+p.id:test?"flo-next-test":reminder?"flo-next-reminder-"+p.id:"flo-next-update";
 const refresh=reminder?"flo_reminder_arrived":update&&["attention","hello"].includes(p.type)?"flo_attention_arrived":null;
 e.waitUntil(Promise.all([self.registration.showNotification("Cora",{body,tag,data:update?{type:p.type,id:p.id}:{...(p.type==="review"&&UUID.test(p.turnId??"")?{turnId:p.turnId}:{}),type:reminder?"reminder":test?"test":p.type==="preparation_ready"?"preparation":"review",...(reminder?{id:p.id}:{})}}),refresh?self.clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
  for(const w of list)if(ownWindow(w.url))w.postMessage({type:refresh});
 }).catch(()=>{}):Promise.resolve()]));
});
self.addEventListener("notificationclick",e=>{
 e.notification.close();
 e.waitUntil((async()=>{
  const scope=new URL(self.registration.scope);
  if(scope.pathname!==SCOPE)return;
  const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
  const client=windows.find(w=>ownWindow(w.url));
  const data=e.notification.data;
  const update=["brief","inbox","attention","hello"].includes(data?.type)&&UUID.test(data.id??"");
  const destination=update?"today":data?.type==="review"?"ask":data?.type==="preparation"?"today":null;
  const at=Date.now();
  const target=update?{item:data.type,itemId:data.id}:destination==="ask"&&UUID.test(data?.turnId??"")?{turnId:data.turnId}:{};
  if(destination){
   // A suspended standalone window can miss postMessage. Keep only a short-lived route hint.
   try{
    const routes=await caches.open("flo-launch-hints-v1");
    await routes.put(new URL("notification-launch",scope).href,new Response(JSON.stringify({destination,at,...target})));
   }catch{}
  }
  const message={type:"flo_next_notification_open",...(destination?{destination,at,...target}:{}),...(data?.type==="reminder"&&UUID.test(data.id??"")?{reminderId:data.id}:{})};
  // Persist before trying to wake a suspended iOS app. postMessage is only a hint.
  const saved=message.reminderId?await rememberClick(scope.href,message.reminderId):false;
  if(client){
   if(message.reminderId&&!saved){
    // Storage unavailable: explicit navigation preserves the clicked ID, even if sign-in is needed.
    scope.searchParams.set("reminder",message.reminderId);
    try{const navigated=await client.navigate(scope.href);if(navigated){await navigated.focus();return}}catch{}
   }else{
    try{client.postMessage(message)}catch{}
    try{const focused=await client.focus();if(focused){try{focused.postMessage(message)}catch{}return}}catch{}
   }
  }
  if(message.reminderId)scope.searchParams.set("reminder",message.reminderId);
  if(destination){scope.searchParams.set("open",destination);scope.searchParams.set("at",String(at));if(update){scope.searchParams.set("item",target.item);scope.searchParams.set("id",target.itemId)}if(target.turnId)scope.searchParams.set("turn",target.turnId);}
  await self.clients.openWindow(scope.href);
 })());
});

// Home Screen launches can reuse the HTTP-cached HTML independently of Safari.
// Revalidate only app navigations. Push subscriptions and click receipts stay in their own scope.
self.addEventListener("fetch",event=>{
 const request=event.request,url=new URL(request.url),scope=self.registration.scope;
 if(request.mode==="navigate"&&request.method==="GET"&&url.origin===self.location.origin&&
    [scope,new URL("index.html",scope).href,new URL("full.html",scope).href].includes(url.origin+url.pathname)){
  event.respondWith(fetch(request,{cache:"reload"}));
 }
});
