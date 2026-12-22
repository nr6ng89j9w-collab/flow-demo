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
 function card(row,pair){
  const article=node("article",""),form=node("form","");
  if(pair)article.append(node("h2","New finding"),node("p","Aggregate studio information only. Leave out names, personal details, account credentials and links. The owner reviews this before Cora can use it."));
  else article.append(node("small","Requested "+new Date(row.created).toLocaleString()),node("h2",row.question));
  const fields=[["source","Source report or dashboard","text",100],["start","Period start","date"],["end","Period end","date"],["findings","Findings, units and limitations","textarea",1200]];
  if(pair)fields.unshift(["question","Question for Cora","text",400]);
  for(const [name,label,type,max] of fields){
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
   if(pair){
    for(const k of Object.keys(data))data[k]=data[k].trim().replace(/\s+/g," ");
    if(Object.values(data).some(s=>!s)){state.textContent="Complete all fields.";return}
    refresh({id:row.id,pair,...data},"finding");
   }else refresh({id:row.id,...data});
  };
  article.append(form);article.dataset.id=row.id;return article;
 }
 function renderReviews(data){
  const section=$("findings"),reviews=$("reviews"),rows=data?.reviews,pair=data?.expires;
  reviews.replaceChildren();reviews.hidden=true;
  if(!Array.isArray(rows)||!pair){
   section.hidden=true;section.replaceChildren();delete section.dataset.pair;return;
  }
  if(section.dataset.pair!==pair||rows.some(r=>r.id===section.querySelector("article")?.dataset.id)){
   section.dataset.pair=pair;section.hidden=false;
   const open=node("button","Share a finding");
   open.onclick=()=>{
    const article=card({id:crypto.randomUUID()},pair),cancel=node("button","Cancel");
    cancel.onclick=()=>section.replaceChildren(open);
    article.append(cancel);section.replaceChildren(article);article.querySelector("input").focus();
   };
   section.replaceChildren(open);
  }
  if(!rows.length)return;
  reviews.hidden=false;reviews.append(node("h2","Your findings"));
  for(const row of rows){
   const item=node("article","");
   item.append(node("small",row.status==="shared"?"Owner replied":row.status==="approved"?"Approved for Cora":"Awaiting owner review"),node("h3",row.question));
   if(row.status==="shared"&&typeof row.reply==="string")item.append(node("p",row.reply));
   reviews.append(item);
  }
 }
 function salesCard(period){
  const article=node("article",""),form=node("form","");
  article.dataset.id="sales-"+period.end;
  article.append(node("h2","Daily Arketa sales"),node("p","Use Sales by Payment Type, Creation Date, Central time. Enter exact USD amounts without dollar signs or commas. Only submit when both periods are available. Enter refunds as positive amounts. This updates Studio Health directly."));
  for(const [prefix,start,end] of [["",period.start,period.end],["prior",period.priorStart,period.priorEnd]]){
   form.append(node("h3",start+" to "+end));
   for(const [name,label] of [["gross","Gross Amount"],["refunds","Refunds"],["net","Net After Refunds"]]){
    const l=node("label",label),input=node("input","");
    input.type="number";input.step="0.01";input.required=true;
    if(name!=="net")input.min="0";
    input.name=prefix?prefix+name[0].toUpperCase()+name.slice(1):name;
    l.append(input);form.append(l);
   }
  }
  form.append(node("button","Update Studio Health"));
  form.onsubmit=event=>{event.preventDefault();refresh({...Object.fromEntries(new FormData(form)),through:period.end,currency:"USD"},"sales")};
  article.append(form);return article;
 }
 function monthlyCard(missing){
  const article=node("article",""),form=node("form",""),field=node("textarea","");
  article.dataset.id="months-"+missing.join("-");
  article.append(node("h2","One-time Arketa sales history"),node("p","After the daily update, use Sales by Payment Type, Creation Date, Central time. Full calendar months only. Enter USD totals directly from Arketa. Skip unavailable months and exclude ClassPass payouts. No names, transactions, exports or commentary."),node("small","Still needed · "+missing.join(", ")));
  const label=node("label","One line per month · YYYY-MM, Gross Amount, Refunds (positive), Net After Refunds");
  field.name="months";field.required=true;field.rows=6;field.maxLength=2000;
  label.append(field);form.append(label,node("p","Use plain numbers without currency signs or thousands separators. You may submit in batches."),node("button","Import completed months"));
  form.onsubmit=event=>{
   event.preventDefault();
   const seen=new Set(),rows=[];
   for(const line of field.value.trim().split(/\r?\n/)){
    const parts=line.trim().split(/[,\t]/).map(s=>s.trim()),[month,gross,refunds,net]=parts;
    if(parts.length!==4||!missing.includes(month)||seen.has(month)||parts.slice(1).some(n=>!/^-?\d{1,9}(\.\d{1,2})?$/.test(n))||Number(gross)<0||Number(refunds)<0||Number(net)>Number(gross)){
     state.textContent="Check month and amounts on line "+(rows.length+1)+". Nothing submitted.";return
    }
    seen.add(month);rows.push({month,gross,refunds,net});
   }
   refresh({currency:"USD",rows},"months");
  };
  article.append(form);return article;
 }
 function membershipCard(period){
  const article=node("article",""),form=node("form","");
  article.dataset.id="membership-"+period.from;
  article.append(node("h2","Weekly membership counts"),node("p","After daily sales, use Arketa membership reports. "+period.from+" through "+period.through+" inclusive, Central time. Report rows only. No customer details. If any figure is unavailable, leave this request open."));
  for(const [name,title] of [["active","Active Memberships · current count today"],["joins","First Time Members · purchase dates in this week"],["cancellations","Canceled Memberships · Cancel At dates in this week"]]){
   const label=node("label",title),input=node("input","");
   input.type="number";input.min="0";input.max="100000";input.step="1";input.name=name;input.required=true;
   label.append(input);form.append(label);
  }
  form.append(node("button","Submit weekly counts"));
  form.onsubmit=e=>{e.preventDefault();refresh({...period,...Object.fromEntries(new FormData(form))},"members")};
  article.append(form);return article;
 }
 let busy=false;
 async function refresh(body,action=body?"submit":"list"){
  if(busy)return;
  busy=true;document.querySelectorAll("button").forEach(b=>b.disabled=true);
  state.textContent=body?"Submitting…":"Checking requests…";
  try{
   const res=await fetch("https://imtxvyqiahgrnfjdnbma.supabase.co/rest/v1/rpc/flo_next_freddy",{method:"POST",headers:{apikey:"sb_publishable_awP_kZNQyF04BXqGgpJYLQ_gk-vBFCo","Content-Type":"application/json"},credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),body:JSON.stringify({p_key:key,p_action:action,p_body:body||{}})});
   const data=await res.json();
   if(data?.message==="unpaired"){
    renderReviews(null);$("items").replaceChildren();$("pair").hidden=false;state.textContent="This browser isn’t paired.";return
   }
   if(!res.ok||!Array.isArray(data?.items))throw Error();
   $("pair").hidden=true;
   const previous=new Map($("items").dataset.pair===data.expires?[...$("items").children].map(el=>[el.dataset.id,el]):[]);
   $("items").dataset.pair=data.expires;
   const cards=data.items.map(row=>previous.get(row.id)||card(row));
   if(data.membership)cards.unshift(previous.get("membership-"+data.membership.from)||membershipCard(data.membership));
   if(data.missingMonths?.length)cards.unshift(previous.get("months-"+data.missingMonths.join("-"))||monthlyCard(data.missingMonths));
   if(data.sales)cards.unshift(previous.get("sales-"+data.sales.end)||salesCard(data.sales));
   $("items").replaceChildren(...cards);
   renderReviews(data);
   if(action==="finding"&&!data.reviews?.some(row=>row.id===body.id))throw Error();
   state.textContent=(action==="members"?"Weekly counts updated. ":action==="months"?"Monthly totals imported. ":action==="sales"?"Studio Health updated. ":body?"Submitted for owner review. ":"Connected. ")+(cards.length?cards.length+" pending.":"No open requests.");
  }catch{
   $("reviews").hidden=true;$("reviews").replaceChildren();
   state.textContent=body?"Submission unconfirmed. Check dates and refresh before retrying.":"Couldn’t reach Cora. Try again.";
  }
  finally{busy=false;document.querySelectorAll("button").forEach(b=>b.disabled=false)}
 }
 $("refresh").onclick=()=>refresh();
 const check=()=>{
  if(document.hidden){
   $("reviews").hidden=true;
   return;
  }
  // A refresh preserves forms only for requests still open in the same pairing.
  if($("findings").dataset.pair||!document.querySelector("#items form,#findings form"))refresh();
 };
 document.addEventListener("visibilitychange",check);
 setInterval(check,300000);
 await refresh();
})();
