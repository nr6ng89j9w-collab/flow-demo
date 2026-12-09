import {findDocuments} from "./mail-document.mjs";
function quote(s:string){if(/[\x00-\x1f\x7f]/.test(s))throw Error("bad_input");return '"'+s.replace(/["\\]/g,"\\$&")+'"';}
function inboxCount(lines:string[]){
 const matches=lines.map(s=>/^\* (\d+) EXISTS$/i.exec(s)).filter((m):m is RegExpExecArray=>m!==null);
 if(!matches.length)return null;const n=Number(matches.at(-1)![1]);return Number.isSafeInteger(n)&&n>=0?n:null;
}

function mailHeaders(raw:string){
 const out:Record<string,string>={};
 for(const line of raw.replace(/\r?\n[ \t]+/g," ").split(/\r?\n/)){
  const m=/^([A-Za-z-]+):\s*(.*)$/.exec(line);
  if(m&&!Object.hasOwn(out,m[1].toLowerCase()))out[m[1].toLowerCase()]=m[2].trim().slice(0,800);
 }return out;
}
function decodeWords(s:string){
 return s.replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi,(_,charset,mode,data)=>{
  try{const bytes=mode.toLowerCase()==="b"?Uint8Array.from(atob(data),c=>c.charCodeAt(0)):Uint8Array.from(data.replace(/_/g," ").replace(/=([a-f0-9]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16))),c=>c.charCodeAt(0));return new TextDecoder(charset).decode(bytes);}catch{return "[encoded text]";}
 }).replace(/[\x00-\x1f\x7f]/g," ").trim();
}
function previewText(raw:Uint8Array,h:Record<string,string>,links?:Map<string,any>){
 const type=h["content-type"]||"text/plain";
 if(!/^text\/(?:plain|html)(?:\s*;|$)/i.test(type))return "";
 const charset=/charset\s*=\s*"?([a-z0-9_-]+)/i.exec(type)?.[1]||"utf-8";
 const encoding=(h["content-transfer-encoding"]||"7bit").toLowerCase();
 try{
  let bytes=raw;
  if(encoding==="base64"){const clean=new TextDecoder().decode(raw).replace(/\s+/g,"");bytes=Uint8Array.from(atob(clean.slice(0,clean.length-clean.length%4)),c=>c.charCodeAt(0));}
  else if(encoding==="quoted-printable"){const v=new TextDecoder("iso-8859-1").decode(raw).replace(/=\r?\n/g,"").replace(/=([a-f0-9]{2})/gi,(_,x)=>String.fromCharCode(parseInt(x,16)));bytes=Uint8Array.from(v,c=>c.charCodeAt(0)&255);}
  else if(!["7bit","8bit","binary"].includes(encoding))return "";
  let content=new TextDecoder(charset).decode(bytes);
  if(links)for(const doc of findDocuments(content))links.set(doc.url,doc);
  if(/^text\/html/i.test(type))content=content
   .replace(/<!--[^]*?(?:-->|$)/g," ").replace(/<(script|style|head)\b[^>]*>[^]*?(?:<\/\1\s*>|$)/gi," ")
   .replace(/<[^>]*(?:>|$)/g," ").replace(/&(amp|lt|gt|quot|nbsp|apos);/gi,(_,n)=>({amp:"&",lt:"<",gt:">",quot:'"',nbsp:" ",apos:"'"}[n.toLowerCase()]||" "))
   .replace(/\s+/g," ");
  return content.replace(/[\x00-\x08\x0b-\x1f\x7f]/g," ").slice(0,1600).trim();
 }catch{return "";}
}
function inboxEpoch(lines:string[]){
 const epochs=[...new Set(lines.flatMap(line=>{const m=/\[UIDVALIDITY (\d+)\]/i.exec(line);return m?[m[1]]:[];}))];
 return epochs.length===1&&Number(epochs[0])>0?epochs[0]:null;
}
async function messageKey(email:string,epoch:string,uid:string){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["icloud",email.toLowerCase(),"INBOX",epoch,uid])));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join("");
}

export async function checkInbox(c:{email:string,password:string},readRecent=false,includeLinks=false){
 let conn:Deno.TlsConn|null=null,expired=false,stage="transport";
 let timer:number|undefined;
 const close=()=>{try{conn?.close();}catch{}};
 const task=async()=>{
  const socket=await Deno.connectTls({hostname:"imap.mail.me.com",port:993});
  if(expired){socket.close();throw Error("timeout");}conn=socket;
  const decoder=new TextDecoder(),encoder=new TextEncoder();let pending=new Uint8Array(0),total=0;
  async function fill(){
   const buf=new Uint8Array(4096),n=await socket.read(buf);if(n===null||n===0)throw Error("closed");
   total+=n;if(total>700000)throw Error("too_large");
   const next=new Uint8Array(pending.length+n);next.set(pending);next.set(buf.subarray(0,n),pending.length);pending=next;
  }
  async function exact(n:number){
   if(!Number.isSafeInteger(n)||n<0||n>100000)throw Error("literal_limit");
   while(pending.length<n)await fill();
   const data=pending.slice(0,n);pending=pending.slice(n);return data;
  }
  async function line(){
   for(;;){for(let i=0;i+1<pending.length;i++)if(pending[i]===13&&pending[i+1]===10){
    const data=decoder.decode(pending.subarray(0,i));pending=pending.slice(i+2);return data;
   }if(pending.length>16000)throw Error("line_limit");await fill();}
  }
  async function command(tag:string,cmd:string){
   const bytes=encoder.encode(tag+" "+cmd+"\r\n");let offset=0;
   while(offset<bytes.length){const n=await socket.write(bytes.subarray(offset));if(n<1)throw Error("write_failed");offset+=n;}
   const lines:string[]=[],literals:{line:string,data:Uint8Array}[]=[];
   for(let i=0;i<300;i++){
    const l=await line();
    if(l.startsWith(tag+" "))return {ok:new RegExp("^"+tag+" OK(?: |$)","i").test(l),lines,literals};
    if(/^\* BYE(?: |$)/i.test(l)&&cmd!=="LOGOUT")throw Error("closed");
    if(literals.length&&/^\s+(?:UID \d+\b)/i.test(l))literals[literals.length-1].line+=" "+l.trim();
    lines.push(l);const m=/\{(\d+)\}$/.exec(l);
    if(m)literals.push({line:l,data:await exact(Number(m[1]))});
   }throw Error("response_limit");
  }
  if(!/^\* OK(?: |$)/i.test(await line()))throw Error("unexpected_greeting");
  stage="login";
  const login=await command("F01","LOGIN "+quote(c.email)+" "+quote(c.password));
  if(!login.ok)return {status:"authentication_failed"};
  stage="inbox";
  const inbox=await command("F02","EXAMINE INBOX"); // Read-only mailbox; content reads use BODY.PEEK.
  if(!inbox.ok)return {status:"inbox_unavailable"};
  const count=inboxCount(inbox.lines);if(count===null)return {status:"inbox_unavailable"};
  if(!readRecent)return {status:"connected"};
  if(count===0)return {status:"mail_preview",inbox_count:count,rows:[],header_count:0,preview_count:0};
  const epoch=inboxEpoch(inbox.lines);if(!epoch)throw Error("mailbox_identity_unavailable");
  const first=Math.max(1,count-19);
  const head=await command("F04","FETCH "+first+":"+count+" (UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE CONTENT-TYPE CONTENT-DISPOSITION CONTENT-TRANSFER-ENCODING)])");
  if(!head.ok)throw Error("header_fetch");
  const rows:any[]=[];
  for(const literal of head.literals){
   const uid=/\bUID (\d+)\b/i.exec(literal.line)?.[1];if(!uid||rows.some(r=>r.id===uid))continue;
   const h=mailHeaders(decoder.decode(literal.data)),subject=decodeWords(h.subject||"(No subject)").slice(0,240);
   // Exclude obvious authentication codes from the material sent for AI screening.
   if(/\b(?:verification code|security code|one.time (?:password|code)|sign.in code|password reset|login code|authentication code)\b/i.test(subject))continue;
   rows.push({id:uid,message_key:await messageKey(c.email,epoch,uid),subject,from:decodeWords(h.from||"Unknown sender").slice(0,180),date:(h.date||"").slice(0,100),preview:"",h});
  }
  if(!head.literals.length)throw Error("headers_missing");

  let n=0;
  for(const row of rows){
   const type=row.h["content-type"]||"text/plain";
   const links=new Map<string,any>();
   const parts:{part:string,meta:Record<string,string>}[]=[];
   if(/^multipart\//i.test(type)){
    const queue=["1"];
    if(includeLinks&&/^multipart\/alternative/i.test(type))queue.push("2");
    while(queue.length){
     const part=queue.shift()!;
     const mime=await command("F"+(100+n++),"UID FETCH "+row.id+" (BODY.PEEK["+part+".MIME])");
     if(!mime.ok||mime.literals.length!==1)continue;
     const meta=mailHeaders(decoder.decode(mime.literals[0].data));
     if(/attachment/i.test(meta["content-disposition"]||""))continue;
     if(includeLinks&&part==="1"&&/^multipart\/alternative/i.test(meta["content-type"]||""))queue.push("1.1","1.2");
     if(/^text\/(?:plain|html)(?:\s*;|$)/i.test(meta["content-type"]||""))parts.push({part,meta});
    }
   }else if(!/attachment/i.test(row.h["content-disposition"]||"")&&/^text\/(?:plain|html)(?:\s*;|$)/i.test(type))parts.push({part:"TEXT",meta:row.h});
   for(const {part,meta} of parts){
    const body=await command("F"+(100+n++),"UID FETCH "+row.id+" (BODY.PEEK["+part+"]<0."+(includeLinks?10000:4096)+">)");
    if(body.ok&&body.literals.length===1){
     const preview=previewText(body.literals[0].data,meta,includeLinks?links:undefined);
     if(!row.preview)row.preview=preview;
    }
   }
   if(includeLinks)row.documents=[...links.values()].slice(0,4);
  }
  if(!rows.length&&head.literals.some(l=>!(/\bUID \d+\b/i.test(l.line))))throw Error("unidentified_message");
  const clean=rows.map(({h,...row})=>row);
  return {status:"mail_preview",inbox_count:count,rows:clean,header_count:head.literals.length,preview_count:clean.filter(r=>r.preview).length};
 };
 try{return await Promise.race([task(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{expired=true;close();reject(Error("timeout"));},readRecent?35000:15000);})]);}
 catch{return {status:stage==="transport"?"transport_unavailable":stage==="login"?"authentication_unconfirmed":stage==="clearances"?"clearance_unavailable":"inbox_unavailable"};}
 finally{expired=true;if(timer!==undefined)clearTimeout(timer);close();}
}

