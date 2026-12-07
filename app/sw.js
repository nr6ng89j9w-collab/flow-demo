/* Flo: no offline cache, no private data in notifications. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 let payload={};try{payload=event.data?.json()||{};}catch{}
 const test=payload.type==='test';
 const morning=payload.type==='morning';
 const jobReady=payload.type==='mail_job_ready',jobFailed=payload.type==='mail_job_failed';
 const studioReady=payload.type==='studio_job_ready',studioFailed=payload.type==='studio_job_failed';
 const combinedReady=payload.type==='assignment_job_ready',combinedFailed=payload.type==='assignment_job_failed';
 const assignment=jobReady||jobFailed||studioReady||studioFailed||combinedReady||combinedFailed;
 const options={body:test?'Your Flo notifications are working.':morning?'Good morning, boss. Open Flo to see what’s on your plate today.':jobReady?'Your email review is ready. Tap to view it.':jobFailed?'I couldn’t finish your email review. Tap to see what happened.':studioReady?'Your studio booking review is ready. Tap to view it.':studioFailed?'I couldn’t finish your studio booking review. Tap to see what happened.':combinedReady?'Your review is ready. Tap to view it.':combinedFailed?'I couldn’t finish your review. Tap to see what happened.':'Flo has something for you to review.',tag:test?'flo-test':morning?'flo-morning':assignment?'flo-mail-job':'flo-attention',data:{route:assignment?'mail_job':'today'}};
 event.waitUntil(self.registration.showNotification('Flo',options));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
 const target=new URL('./',self.registration.scope).href;
 const list=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 for(const client of list){if(client.url.startsWith(target)){await client.focus();if(event.notification.data?.route==='mail_job')client.postMessage({type:'flo_mail_job_open'});return;}}
 await self.clients.openWindow(target);
 })());
});
