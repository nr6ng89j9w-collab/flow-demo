function quote(s:string){if(/[\x00-\x1f\x7f]/.test(s))throw Error("bad_input");return '"'+s.replace(/["\\]/g,"\\$&")+'"';}
function inboxCount(lines:string[]){
 const matches=lines.map(s=>/^\* (\d+) EXISTS$/i.exec(s)).filter((m):m is RegExpExecArray=>m!==null);
 if(!matches.length)return null;const n=Number(matches.at(-1)![1]);return Number.isSafeInteger(n)&&n>=0?n:null;
}

export async function checkInbox(c:{email:string,password:string}){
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
    lines.push(l);const m=/\{(\d+)\}$/.exec(l);
    if(m)literals.push({line:l,data:await exact(Number(m[1]))});
   }throw Error("response_limit");
  }
  if(!/^\* OK(?: |$)/i.test(await line()))throw Error("unexpected_greeting");
  stage="login";
  const login=await command("F01","LOGIN "+quote(c.email)+" "+quote(c.password));
  if(!login.ok)return {status:"authentication_failed"};
  stage="inbox";
  const inbox=await command("F02","EXAMINE INBOX"); // never SELECT, STORE, DELETE or FETCH
  if(!inbox.ok)return {status:"inbox_unavailable"};
  const count=inboxCount(inbox.lines);if(count===null)return {status:"inbox_unavailable"};
  return {status:"connected"};
 };
 try{return await Promise.race([task(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{expired=true;close();reject(Error("timeout"));},15000);})]);}
 catch{return {status:stage==="transport"?"transport_unavailable":stage==="login"?"authentication_unconfirmed":stage==="clearances"?"clearance_unavailable":"inbox_unavailable"};}
 finally{expired=true;if(timer!==undefined)clearTimeout(timer);close();}
}

