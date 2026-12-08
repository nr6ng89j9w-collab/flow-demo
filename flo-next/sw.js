/* Flo Next push reception candidate. Not registered until authorized notification release.
 * No cache, credentials, arbitrary routes, or private reminder text in notifications. */
const SCOPE="/flow-demo/flo-next/";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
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
 const body=test?"Your Flo Next notifications are working.":reminder?"A reminder from Flo is ready.":p.type==="preparation_ready"?"I've prepared something for you.":"Flo has something for you to review.";
 const tag=test?"flo-next-test":reminder?"flo-next-reminder-"+p.id:"flo-next-update";
 e.waitUntil(self.registration.showNotification("Flo Next",{body,tag,data:{type:reminder?"reminder":"review",...(reminder?{id:p.id}:{})}}));
});
self.addEventListener("notificationclick",e=>{
 e.notification.close();
 e.waitUntil((async()=>{
  const scope=new URL(self.registration.scope);
  if(scope.pathname!==SCOPE)return;
  const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
  const client=windows.find(w=>ownWindow(w.url));
  const data=e.notification.data;
  const message={type:"flo_next_notification_open",...(data?.type==="reminder"&&UUID.test(data.id??"")?{reminderId:data.id}:{})};
  if(client){await client.focus();client.postMessage(message);return}
  if(message.reminderId)scope.searchParams.set("reminder",message.reminderId);
  await self.clients.openWindow(scope.href);
 })());
});
