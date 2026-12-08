// Shared deterministic wall-time resolver. No conversational parsing.
export const REMINDER_ZONES=Object.freeze(["America/Chicago","America/Denver","America/New_York","America/Los_Angeles","America/Phoenix","America/Anchorage","Pacific/Honolulu","UTC"]);
export function resolveReminderWallTime(date,time,zone){
 if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||typeof time!=="string"||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)||!REMINDER_ZONES.includes(zone))throw Error("invalid_reminder_time");
 const wall=date+"T"+time+":00Z",base=Date.parse(wall);
 if(!Number.isFinite(base)||new Date(base).toISOString().slice(0,16)!==date+"T"+time)throw Error("invalid_reminder_time");
 const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
 const want=date+"T"+time,matches=[];
 // All supported contemporary US/UTC offsets are multiples of 15 minutes.
 // Enumerate possible instants to reject gaps AND ambiguous repeated wall times.
 for(let delta=-14*60;delta<=14*60;delta+=15){
  const instant=base+delta*60000;
  const parts=Object.fromEntries(fmt.formatToParts(new Date(instant)).map(p=>[p.type,p.value]));
  if(parts.year+"-"+parts.month+"-"+parts.day+"T"+parts.hour+":"+parts.minute===want)matches.push(instant);
 }
 if(matches.length!==1)throw Error(matches.length?"ambiguous_reminder_time":"nonexistent_reminder_time");
 return new Date(matches[0]).toISOString();
}
export function reminderTimeInRange(runAt,now){
 const at=Date.parse(runAt);return Number.isFinite(at)&&Number.isFinite(now)&&at>=now+30000&&at<=now+30*86400000;
}
