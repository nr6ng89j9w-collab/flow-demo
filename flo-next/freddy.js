// A separate browser identity. This page never reads Flo sessions or sends credentials in URLs.
(async()=>{
 const $=id=>document.getElementById(id), state=$("state");
 const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,"0")).join("");
 let key;
 try{
  key=localStorage.getItem("freddy-browser-v1");
  if(!key){key=hex(crypto.getRandomValues(new Uint8Array(32)));localStorage.setItem("freddy-browser-v1",key)}
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));
  $("code").textContent=hex(new Uint8Array(hash)).slice(0,32).match(/.{4}/g).join(" ");
 }catch{state.textContent="This browser needs secure storage to pair.";return}
 const node=(name,text)=>{const el=document.createElement(name);el.textContent=text;return el};
 function card(row){
  const article=node("article",""),form=node("form","");
  article.append(node("small","Requested "+new Date(row.created).toLocaleString()),node("h2",row.question));
  for(const [name,label,type,max] of [["source","Source report or dashboard","text",100],["start","Period start","date"],["end","Period end","date"],["findings","Findings, units and limitations","textarea",1200]]){
   const l=node("label",label),field=node(type==="textarea"?"textarea":"input","");
   field.name=name;field.required=true;if(max)field.maxLength=max;
   if(type==="textarea")field.rows=5;else field.type=type;
   l.append(field);form.append(l);
  }
  form.append(node("button","Submit for review"));
  form.onsubmit=event=>{
   event.preventDefault();
   const data=Object.fromEntries(new FormData(form));
   if(data.end<data.start){state.textContent="Check the report dates.";return}
   refresh({id:row.id,...data});
  };
  article.append(form);article.dataset.id=row.id;return article;
 }
 let busy=false;
 async function refresh(body){
  if(busy)return;
  busy=true;document.querySelectorAll("button").forEach(b=>b.disabled=true);
  state.textContent=body?"Submitting…":"Checking requests…";
  try{
   const res=await fetch("https://imtxvyqiahgrnfjdnbma.supabase.co/rest/v1/rpc/flo_next_freddy",{method:"POST",headers:{apikey:"sb_publishable_awP_kZNQyF04BXqGgpJYLQ_gk-vBFCo","Content-Type":"application/json"},credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),body:JSON.stringify({p_key:key,p_action:body?"submit":"list",p_body:body||{}})});
   const data=await res.json();
   if(data?.message==="unpaired"){
    $("items").replaceChildren();$("pair").hidden=false;state.textContent="This browser isn’t paired.";return
   }
   if(!res.ok||!Array.isArray(data?.items))throw Error();
   $("pair").hidden=true;
   const previous=new Map([...$("items").children].map(el=>[el.dataset.id,el]));
   $("items").replaceChildren(...data.items.map(row=>previous.get(row.id)||card(row)));
   state.textContent=(body?"Submitted for owner review. ":"Connected. ")+(data.items.length?data.items.length+" pending.":"No open requests.");
  }catch{state.textContent=body?"Submission unconfirmed. Check dates and refresh before retrying.":"Couldn’t reach Flo. Try again."}
  finally{busy=false;document.querySelectorAll("button").forEach(b=>b.disabled=false)}
 }
 $("refresh").onclick=()=>refresh();await refresh();
})();
