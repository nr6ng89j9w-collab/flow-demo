/* Flo: no offline cache, no private data in notifications. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 let payload={};try{payload=event.data?.json()||{};}catch{}
 const test=payload.type==='test';
 event.waitUntil(self.registration.showNotification('Flo',{body:test?'Your Flo notifications are working.':'Flo has something for you to review.',tag:test?'flo-test':'flo-attention',data:{route:'today'}}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
 const target=new URL('./',self.registration.scope).href;
 const list=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 for(const client of list){if(client.url.startsWith(target)){await client.focus();return;}}
 await self.clients.openWindow(target);
 })());
});
