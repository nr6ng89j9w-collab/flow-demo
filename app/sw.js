/* Flo: no offline cache, no private data in notifications. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 let payload={};try{payload=event.data?.json()||{};}catch{}
 const test=payload.type==='test';
 const morning=payload.type==='morning';
 event.waitUntil(self.registration.showNotification('Flo',{body:test?'Your Flo notifications are working.':morning?'Good morning, boss. Open Flo to see what’s on your plate today.':'Flo has something for you to review.',tag:test?'flo-test':morning?'flo-morning':'flo-attention',data:{route:'today'}}));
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
