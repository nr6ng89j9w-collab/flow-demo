function escapeIcs(s){return s.replace(/\\/g,"\\\\").replace(/;/g,"\\;").replace(/,/g,"\\,");}
function foldIcs(line){
 let result="",current="",bytes=0;
 for(const ch of line){const cp=ch.codePointAt(0),size=cp<128?1:cp<2048?2:cp<65536?3:4;if(bytes+size>75){result+=current+"\r\n";current=" ";bytes=1;}current+=ch;bytes+=size;}
 return result+current;
}
function calendarObject(uid,title,start,end,now){
 const stamp=x=>x.replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
 return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Flo//Calendar//EN","CALSCALE:GREGORIAN","BEGIN:VEVENT","UID:"+uid,"DTSTAMP:"+stamp(now),"DTSTART:"+stamp(start),...(end?["DTEND:"+stamp(end)]:[]),"SUMMARY:"+escapeIcs(title),"END:VEVENT","END:VCALENDAR"].map(foldIcs).join("\r\n")+"\r\n";
}
function allDayObject(uid,title,start,end,now){
 const stamp=x=>x.replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
 return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Flo//Calendar//EN","CALSCALE:GREGORIAN","BEGIN:VEVENT","UID:"+uid,"DTSTAMP:"+stamp(now),"DTSTART;VALUE=DATE:"+start.replaceAll("-",""),"DTEND;VALUE=DATE:"+end.replaceAll("-",""),"SUMMARY:"+escapeIcs(title),"TRANSP:TRANSPARENT","END:VEVENT","END:VCALENDAR"].map(foldIcs).join("\r\n")+"\r\n";
}

// The caller resolves the authenticated binding and a server-held, approved event.
// Calendar URLs and account identity are never taken from a model tool argument.
export async function putApprovedHomeEvent({calendar, credentials, event, accountId, authorize, verifyExisting=false, request=fetch}) {
  const base = new URL(calendar.url);
  if (calendar.name.trim().toLowerCase() !== "home" || base.protocol !== "https:" ||
      !/^(?:p[0-9]+-)?caldav\.icloud\.com$/.test(base.hostname) ||
      base.username || base.password || base.port || base.search || base.hash) throw Error("invalid_calendar");
  const {title,start,end} = event;
  const day = x => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) &&
    Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;
  const instant = x => typeof x === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(x) &&
    Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x;
  if (!accountId || !/^[a-f0-9]{64}$/.test(calendar.id) || !title?.trim() || title.length > 160 ||
      /[\x00-\x1f\x7f]/.test(title) || !(day(start)&&day(end)||instant(start)&&(end===null||instant(end))) ||
      end!==null && end <= start) throw Error("invalid_event");
  const eventSource = event.messageKey ?? title;
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([accountId,calendar.id,eventSource,start,end])));
  const uid = "flo-"+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  const url = new URL(uid+".ics",base);
  const auth = "Basic "+btoa(String.fromCharCode(...new TextEncoder().encode(credentials.email+":"+credentials.password)));
  const body = (day(start)?allDayObject:calendarObject)(uid,title,start,end,new Date().toISOString());
  if (!await authorize()) throw Error("permission_revoked");
  const result = await request(url,{method:"PUT",headers:{Authorization:auth,"Content-Type":"text/calendar; charset=utf-8","If-None-Match":"*"},
    redirect:"error",signal:AbortSignal.timeout(12000),body});
  await result.body?.cancel();
  if (result.status === 201) return {status:"created",uid};
  if(result.status===412&&verifyExisting){
    if(!await authorize())throw Error("permission_revoked");
    const existing=await request(url,{method:"GET",headers:{Authorization:auth},redirect:"error",signal:AbortSignal.timeout(8000)});
    if(existing.ok){
      const lines=(await existing.text()).replace(/\r?\n[ \t]/g,"").split(/\r?\n/);
      const expected=body.replace(/\r?\n[ \t]/g,"").split(/\r?\n/);
      const fields=lines.filter(s=>/^(UID|DTSTART|DTEND|SUMMARY)[:;]/.test(s));
      const wanted=expected.filter(s=>/^(UID|DTSTART|DTEND|SUMMARY)[:;]/.test(s));
      if(wanted.length===fields.length&&wanted.every(s=>fields.includes(s)))return {status:"verified",uid};
      // Two events in the same source can occupy exactly the same time slot.
      if(lines.includes("UID:"+uid)&&fields.some(s=>s.startsWith("SUMMARY:"))&&!fields.includes("SUMMARY:"+escapeIcs(title))&&!event.slotDisambiguated){
        return putApprovedHomeEvent({calendar,credentials,event:{...event,messageKey:eventSource+"|"+title,slotDisambiguated:true},accountId,authorize,verifyExisting,request});
      }
    }
  }
  if (result.status === 412) return {status:"existing_unverified",uid};
  throw Error("creation_unconfirmed");
}
