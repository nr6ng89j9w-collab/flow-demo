// The server owns sent files. Pending files use a tab-session key so a private
// unfinished upload can survive a reload without a readable on-disk file cache.
function createFloMedia({account, token, endpoint, publicKey, changed, removePending}) {
 const $=id=>document.getElementById(id);
 const limit=4*1024*1024, count=3, types=["image/jpeg","image/png","image/webp","application/pdf"];
 const autoQuestion="Please review the attached files.";
 let staged=[],issues=[],picking=false,generation=0,dbPromise=null;
 const files=new Map(), urls=new Map(), turns=new Map(), pendingReads=new Map(), transfers=new Set();
 const thumbLoaders=new WeakMap(),readControllers=new Set();
 const visiblePhotos=typeof IntersectionObserver==="undefined"?null:new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting&&entry.target.isConnected)continue;
   visiblePhotos.unobserve(entry.target);
   if(entry.target.isConnected)thumbLoaders.get(entry.target)?.();
   thumbLoaders.delete(entry.target);
  }
 },{rootMargin:"220px"});
 const keyName=()=>"flo-media-key:"+account();
 function node(tag,cls,label){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(label!==undefined)el.textContent=label;
  return el;
 }
 function button(label,handler,cls){
  const b=node("button",cls,label);b.type="button";b.onclick=handler;return b;
 }
 function descriptor(item){return {id:item.id,name:item.name,mime:item.mime,size:item.size}}
 function valid(item){return item&&/^[a-f\d-]{36}$/i.test(item.id)&&typeof item.name==="string"&&types.includes(item.mime)&&item.size>0&&item.size<=limit}
 function database(){
  return dbPromise??=new Promise((resolve,reject)=>{
   const open=indexedDB.open("flo-private-drafts-v1",1);
   open.onupgradeneeded=()=>open.result.createObjectStore("files",{keyPath:"id"});
   open.onsuccess=()=>resolve(open.result);
   open.onerror=()=>reject(open.error);
  });
 }
 async function storeOp(mode,fn){
  const db=await database();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction("files",mode),request=fn(tx.objectStore("files"));
   tx.oncomplete=()=>resolve(request.result);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
  });
 }
 async function sessionKey(create){
  const name=keyName();
  let encoded=sessionStorage.getItem(name);
  if(!encoded&&create){encoded=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));sessionStorage.setItem(name,encoded)}
  if(!encoded)throw Error("The attachment draft has expired. Choose the file again.");
  return crypto.subtle.importKey("raw",Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),"AES-GCM",false,["encrypt","decrypt"]);
 }
 async function persist(item,blob){
  const owner=account(),gen=generation,iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await sessionKey(true),aad=new TextEncoder().encode(owner+":"+item.id);
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad},key,await blob.arrayBuffer());
  if(owner!==account()||generation!==gen)return;
  await storeOp("readwrite",s=>s.put({id:item.id,owner,iv,cipher,at:Date.now()}));
 }
 function evict(id){
  files.delete(id);
  if(urls.has(id)){URL.revokeObjectURL(urls.get(id));urls.delete(id)}
 }
 function forgetLocal(id){void storeOp("readwrite",s=>s.delete(id)).catch(()=>{})}
 async function loadBytes(item,turn){
  if(files.has(item.id))return files.get(item.id);
  const owner=account(),gen=generation;
  let bytes;
  if(owner){
   try{
    const row=await storeOp("readonly",s=>s.get(item.id));
    if(row&&row.owner===owner&&Date.now()-row.at<86400000){
     const key=await sessionKey(false);
     const decoded=await crypto.subtle.decrypt({name:"AES-GCM",iv:row.iv,additionalData:new TextEncoder().encode(owner+":"+item.id)},key,row.cipher);
     bytes=new Blob([decoded],{type:item.mime});
    }
   }catch{}
  }
  if(!bytes&&turn){
   const access=await token();
   if(owner!==account()||generation!==gen)throw Error("Your session changed.");
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
   readControllers.add(controller);
   try{
    const r=await fetch(endpoint,{method:"POST",credentials:"omit",cache:"no-store",redirect:"error",
     headers:{Authorization:"Bearer "+access,apikey:publicKey,"Content-Type":"application/json"},
     body:JSON.stringify({action:"read",turnId:turn,id:item.id}),signal:controller.signal});
    if(!r.ok)throw Error(r.status===404?"This file is no longer available.":"Couldn’t load this file. Try again.");
    bytes=await r.blob();
    if(bytes.size!==item.size||bytes.type.split(";")[0]!==item.mime)throw Error("Couldn’t verify this file.");
   }finally{clearTimeout(timer);readControllers.delete(controller)}
  }
  if(!bytes)throw Error("Reselect this file from your phone to send it.");
  if(owner!==account()||generation!==gen)throw Error("Your session changed.");
  files.set(item.id,bytes);return bytes;
 }
 async function content(item,turn){
  if(!pendingReads.has(item.id)){
   const task=loadBytes(item,turn);
   pendingReads.set(item.id,task);
   task.then(()=>pendingReads.delete(item.id),()=>pendingReads.delete(item.id));
  }
  return pendingReads.get(item.id);
 }
 function objectUrl(id,blob){
  if(!urls.has(id))urls.set(id,URL.createObjectURL(blob));
  return urls.get(id);
 }
 async function preview(item,turn){
  const dialog=$("mediaPreview"),body=$("mediaPreviewBody"),gen=generation;
  const ticket=crypto.randomUUID();dialog.dataset.ticket=ticket;
  $("mediaPreviewTitle").textContent=item.name;body.replaceChildren(node("p","media-hint","Opening…"));
  if(!dialog.open)dialog.showModal();
  try{
   const blob=await content(item,turn);
   if(!dialog.open||dialog.dataset.ticket!==ticket||gen!==generation)return;
   const url=objectUrl(item.id,blob);
   if(item.mime.startsWith("image/")){
    const img=new Image();img.src=url;img.alt=item.name;body.replaceChildren(img);
   }else{
    const type=node("span","doc-mark","PDF");
    const launch=node("a","open-document","Open PDF");launch.href=url;launch.target="_blank";launch.rel="noopener";
    const save=node("a","save-document","Save file");save.href=url;save.download=item.name;
    body.replaceChildren(type,node("p","document-title",item.name),launch,save);
   }
  }catch(e){if(gen===generation&&dialog.dataset.ticket===ticket)body.replaceChildren(node("p","media-hint",e.message),button("Try again",()=>preview(item,turn),"quiet"))}
 }
 function tile(item,turn,onRemove){
  const el=node("div","media-tile "+(item.mime.startsWith("image/")?"photo-tile":"file-tile"));
  const open=button("",()=>preview(item,turn),"media-open");open.setAttribute("aria-label","Preview "+item.name);
  if(item.mime.startsWith("image/")){
   const img=new Image();img.alt=item.name;open.append(img);
   const load=()=>content(item,turn).then(blob=>{if(img.isConnected)img.src=objectUrl(item.id,blob)}).catch(()=>{if(img.isConnected)img.replaceWith(node("span","media-unavailable","Open photo"))});
   if(!turn||files.has(item.id)||!visiblePhotos)load();
   else{thumbLoaders.set(img,load);visiblePhotos.observe(img)}
  }else{
   open.append(node("span","doc-mark","PDF"));
   const meta=node("span","doc-meta");meta.append(node("strong",null,item.name),node("small",null,"PDF document"));open.append(meta);
  }
  el.append(open);
  if(onRemove){
   const remove=button("×",onRemove,"media-remove");remove.setAttribute("aria-label","Remove "+item.name);el.append(remove);
  }
  return el;
 }
 function paintStage(){
  const tray=$("mediaTray");
  tray.replaceChildren(...staged.map(item=>tile(item,null,()=>{
   staged=staged.filter(x=>x.id!==item.id);forgetLocal(item.id);evict(item.id);paintStage();changed();
  })));
  const problems=$("mediaIssues");problems.replaceChildren();
  for(const issue of issues){
   const row=node("div","media-issue");row.append(node("span",null,issue));
   const x=button("×",()=>{issues=issues.filter(i=>i!==issue);paintStage()},"media-dismiss");x.setAttribute("aria-label","Dismiss attachment issue");row.append(x);problems.append(row);
  }
  if(picking)problems.append(node("span","media-hint","Preparing selection…"));
  tray.hidden=!staged.length;problems.hidden=!problems.childElementCount;
 }
 function render(p,id,question){
  if(!p||!id)return;
  const items=turns.get(id)||[],old=p.querySelector(".sent-media");
  if(!items.length){old?.remove();return}
  const media=old||node("div","sent-media");
  media.replaceChildren(...items.map(item=>tile(item,id,removePending(id)?()=>removeFailedItem(id,item.id):null)));
  media.dataset.count=String(items.length);if(!old)p.prepend(media);
  const body=p.querySelector(".message-body");
  if(!body)return;
  const caption=[...body.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent===autoQuestion);
  if(caption){
   body.dataset.attachmentOnly="true";caption.remove();
   if(!body.childNodes.length)body.hidden=true;
  }
 }
 function register(turn,items){if(Array.isArray(items)&&items.length)turns.set(turn,items.filter(valid).slice(0,count).map(descriptor))}
 async function canonical(file){
  if(!file.size)throw Error("This file is empty.");
  if(file.name.length>200)throw Error("Rename this file to 200 characters or fewer.");
  if(/[\u0000-\u001f\u007f]/.test(file.name))throw Error("Remove control characters from the filename.");
  const ext=file.name.split(".").pop()?.toLowerCase();
  const fallback={heic:"image/heic",heif:"image/heif",pdf:"application/pdf",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp"};
  const reported=file.type.toLowerCase();
  const mime=reported==="image/jpg"||reported==="image/pjpeg"?"image/jpeg":!reported||reported==="application/octet-stream"?fallback[ext]||"":reported;
  const heic=["image/heic","image/heif","image/heic-sequence","image/heif-sequence"].includes(mime);
  if(!heic&&!types.includes(mime))throw Error("Choose a JPEG, PNG, WebP photo or PDF.");
  if(mime==="application/pdf"){
   if(file.size>limit)throw Error("This PDF exceeds 4 MB.");
   if(!(await file.slice(0,5).text()).startsWith("%PDF-"))throw Error("This file has no readable PDF header.");
   return new File([file],file.name,{type:mime});
  }
  if(file.size>24*1024*1024)throw Error("Choose a photo under 24 MB.");
  const image=new Image(),src=URL.createObjectURL(file.type===mime?file:file.slice(0,file.size,mime));
  try{
   image.src=src;
   try{await image.decode()}catch{throw Error(heic?"This device couldn’t convert HEIC. Export it as JPEG or choose a screenshot.":"This image couldn’t be opened. Try a JPEG or PNG copy.")}
   const width=image.naturalWidth,height=image.naturalHeight;
   if(!width||!height)throw Error("This image has no readable dimensions.");
   if(!heic&&file.size<=limit&&width*height<=20000000)return new File([file],file.name,{type:mime});
   const scale=Math.min(1,3000/Math.max(width,height));
   const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
   const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.85));
   canvas.width=canvas.height=1;
   if(!blob||blob.size>limit)throw Error("The converted image exceeds 4 MB. Choose a smaller copy.");
   return new File([blob],file.name.replace(/\.[^.]+$/,"").slice(0,195)+".jpg",{type:"image/jpeg"});
  }finally{URL.revokeObjectURL(src)}
 }
 async function picked(input){
  const selection=[...input.files],gen=generation;
  input.value="";
  if(!selection.length||picking||!account())return;
  picking=true;issues=[];paintStage();changed();
  try{
   for(const file of selection){
    if(gen!==generation)break;
    if(staged.length>=count){issues.push(file.name+": up to three attachments per message.");continue}
    try{
     const blob=await canonical(file);
     if(gen!==generation)break;
     const item={id:crypto.randomUUID(),name:blob.name,mime:blob.type,size:blob.size};
     files.set(item.id,blob);staged.push(item);
     try{await persist(item,blob)}catch{if(gen===generation)issues.push(file.name+": keep Cora open until this upload finishes; draft storage is unavailable.")}
    }catch(e){if(gen===generation)issues.push(file.name+": "+e.message)}
   }
  }finally{
   if(gen===generation){
    picking=false;paintStage();changed();
    $("attachmentAnnouncement").textContent=staged.length?staged.length+(staged.length===1?" attachment ready.":" attachments ready."):"";
   }
  }
 }
 function pruneDrafts(){
  // A killed tab may never run logout. Expire orphaned ciphertext on later opens.
  void storeOp("readwrite",store=>{
   const cursor=store.openCursor(),cutoff=Date.now()-86400000;
   cursor.onsuccess=()=>{const row=cursor.result;if(!row)return;if(row.value.at<cutoff)row.delete();row.continue()};
   return cursor;
  }).catch(()=>{});
 }
 function bind(){
  pruneDrafts();
  const sheet=$("attachmentSheet");
  function positionSheet(){
   if(!sheet.open)return;
   const rect=$("addMedia").getBoundingClientRect(),vp=window.visualViewport,top=vp?.offsetTop||0,left=vp?.offsetLeft||0;
   const width=vp?.width||innerWidth,height=vp?.height||innerHeight;
   sheet.style.maxHeight=Math.max(130,height-24)+"px";
   sheet.style.left=Math.max(left+8,Math.min(rect.left,left+width-sheet.offsetWidth-8))+"px";
   sheet.style.top=Math.max(top+8,Math.min(rect.top-sheet.offsetHeight-8,top+height-sheet.offsetHeight-8))+"px";
  };
  window.visualViewport?.addEventListener("resize",positionSheet);
  window.visualViewport?.addEventListener("scroll",positionSheet);
  $("addMedia").onclick=()=>{if(sheet.open){sheet.close();return}sheet.showModal();positionSheet()};
  sheet.onclick=e=>{if(e.target===sheet)sheet.close()};
  $("cancelMedia").onclick=()=>sheet.close();
  for(const [button,input] of [["libraryPick","libraryInput"],["cameraPick","cameraInput"],["filesPick","filesInput"]]){
   $(button).onclick=()=>{sheet.close();$(input).click()};
   $(input).onchange=()=>picked($(input));
  }
  $("closeMediaPreview").onclick=()=>$("mediaPreview").close();
  $("mediaPreview").onclose=()=>{$("mediaPreviewBody").replaceChildren();delete $("mediaPreview").dataset.ticket};
 }
 let removeFailedItem=()=>{};
 async function upload(turn,items,onProgress){
  const gen=generation,access=await token(),total=items.reduce((n,it)=>n+it.size,0);
  let done=0;
  for(const item of items){
   const blob=await content(item,turn);
   if(gen!==generation)throw Error("Your session changed.");
   const data=new FormData();data.append("turnId",turn);data.append("id",item.id);data.append("file",blob,item.name);
   await new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();xhr.open("POST",endpoint);xhr.timeout=60000;
    transfers.add(xhr);xhr.onloadend=()=>transfers.delete(xhr);
    xhr.setRequestHeader("apikey",publicKey);xhr.setRequestHeader("Authorization","Bearer "+access);
    xhr.upload.onprogress=e=>{if(gen===generation&&e.lengthComputable)onProgress(Math.floor((done+item.size*e.loaded/e.total)/total*100))};
    xhr.onerror=xhr.onabort=()=>reject(Error("Upload interrupted. Reconnect and retry."));
    xhr.ontimeout=()=>reject(Error("Upload timed out. Try again."));
    xhr.onload=()=>{
     let result={};try{result=JSON.parse(xhr.responseText)}catch{}
     if(xhr.status>=200&&xhr.status<300&&result.id===item.id){resolve();return}
     const fileErrors={media_quota:"Your 24-hour chat file limit is full. Try again as earlier attachments expire.",media_count:"You can attach up to three files per message.",media_missing:"This attachment is no longer available. Choose it again.",media_conflict:"This attachment has changed. Remove it and choose it again."};
     const detail=fileErrors[result.error]||(xhr.status===401||xhr.status===403?"Sign in again to upload this file.":xhr.status===413?"File exceeds the upload limit.":xhr.status===415?"Unsupported file format.":"Couldn’t upload this file. Retry or remove it.");
     reject(Error(item.name+": "+detail));
    };
    xhr.send(data);
   });
   done+=item.size;
  }
 }
 async function drop(turn,fileId){
  const items=(turns.get(turn)||[]).filter(i=>i.id!==fileId);turns.set(turn,items);
  forgetLocal(fileId);evict(fileId);
  try{
   const access=await token();
   await fetch(endpoint,{method:"POST",credentials:"omit",redirect:"error",headers:{apikey:publicKey,Authorization:"Bearer "+access,"Content-Type":"application/json"},body:JSON.stringify({action:"remove",turnId:turn,id:fileId}),signal:AbortSignal.timeout(8000)});
  }catch{}
 }
 function reset(clear){
  generation++;
  visiblePhotos?.disconnect();
  for(const controller of readControllers)controller.abort();
  readControllers.clear();
  for(const xhr of transfers)xhr.abort();
  transfers.clear();
  if(clear&&account()){
   try{sessionStorage.removeItem(keyName())}catch{}
   for(const item of [...staged,...[...turns.values()].flat()])forgetLocal(item.id);
  }
  for(const url of urls.values())URL.revokeObjectURL(url);
  urls.clear();files.clear();pendingReads.clear();turns.clear();staged=[];issues=[];picking=false;
  $("attachmentAnnouncement").textContent="";
  for(const id of ["attachmentSheet","mediaPreview"]){const dlg=$(id);if(dlg?.open)dlg.close()}
  paintStage();
 }
 return {bind,render,register,upload,drop,reset,autoQuestion,descriptor,
  get busy(){return picking},get stage(){return staged},
  description(turn){return (turns.get(turn)||[]).map(item=>item.name).join(", ")},
  setFailedRemove(fn){removeFailedItem=fn},
  restore(items){staged=(Array.isArray(items)?items:[]).filter(valid).slice(0,count);paintStage()},
  consume(turn){const items=staged;register(turn,items);staged=[];issues=[];paintStage();return items},
  sent(items){for(const item of items||[])forgetLocal(item.id)}
 };
}
