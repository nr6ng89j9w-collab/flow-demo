// Audio is volatile. Only an editable draft or a normal, account-bound chat
// turn can survive this session. No saved "mic on" flag or background resume.
function createCoraVoice({identity,ready,send,track,token,url,key,expired}) {
 const $ = id => document.getElementById(id);
 const field = $("question"), panel = $("voicePanel"), open = $("voiceOpen");
 const portrait = document.querySelector("#chat .chat-bar .friend");
 const reduced = matchMedia("(prefers-reduced-motion: reduce)");
 const stage=$("voiceStage"), face=$("voiceFace"), start=$("voiceStart"), mute=$("voiceMute");
 face.append($("character").content.cloneNode(true));
 const mouth=face.querySelector(".mouth"), smile=mouth.getAttribute("d");
 function meter(amount) {
  if (!stage.open || reduced.matches) return;
  const level=Math.min(1,Math.max(0,amount));
  stage.style.setProperty("--volume",level.toFixed(2));
  if (stage.dataset.state==="speaking") {
   // Narrow the smile and open the lips with the actual reply envelope.
   const inset=level*19, y=50+level*11;
   mouth.setAttribute("d",level<.035 ? smile :
    `M${14+inset} ${y}a${36-inset} ${36-15*level} 0 0 0 ${72-2*inset} 0a${36-inset} ${36-34*level} 0 0 1 ${-72+2*inset} 0`);
  }
 }
 function resetMeter(){
  stage.style.removeProperty("--volume");
  mouth.setAttribute("d",smile);
 }
 reduced.addEventListener("change",resetMeter);
 function showCall(state,text) {
  const muted=state==="resume"||!!current.muted;
  stage.dataset.state=state;
  resetMeter();
  const [label,hint,action]=({
   listening:["Listening","Pause to send or tap Cora","Send now"],
   waiting:["Thinking","",""],
   speaking:["Speaking",muted?"Mic off":current.overlap?"Speak or tap to interrupt":"Tap to interrupt","Interrupt Cora"],
   resume:[text||"Mic off","Tap Cora to keep talking","Continue conversation"],
   muted:["Mic off","Tap Cora to resume","Resume listening"],
   processing:[text==="Starting microphone…"?"Connecting…":text==="Getting ready to listen…"?"":"Thinking","",""]
  })[state];
  if ($("callStatus").textContent!==label) $("callStatus").textContent=label;
  const caption=state==="processing"||state==="speaking"||state==="resume"?current.caption:"";
  $("callHint").toggleAttribute("data-caption",!!caption);
  $("callHint").textContent=caption||hint;
  face.disabled=!action;
  face.setAttribute("aria-label",action||"Cora");
  mute.disabled=state==="resume";
  mute.setAttribute("aria-pressed",String(muted));
  mute.setAttribute("aria-label",state==="resume"?"Microphone off":muted?"Unmute microphone":"Mute microphone");
  if (!stage.open) stage.showModal();
 }
 const Audio = window.AudioContext || window.webkitAudioContext;
 const supported = !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia && Audio && window.AudioWorkletNode);
 const message = text => { $("voiceStatus").textContent = text; };
 let grant = null, current = null, replay = null;
 function update() {
  open.hidden = !(grant && $("send").disabled && !field.value);
  start.hidden = open.hidden;
  $("send").hidden = !open.hidden;
  $("voicePick").hidden = !grant;
 }
 function paint(state, text) {
  if (portrait) {
   if (current && state) portrait.dataset.voice = state;
   else delete portrait.dataset.voice;
   if (state !== "speaking") portrait.style.removeProperty("--cora-aperture");
  }
  const free=current?.mode==="talk";
  panel.hidden = !state || free;
  panel.dataset.state = state || "";
  open.setAttribute("aria-expanded",String(!!state&&!free));
  $("voiceOptions").hidden = state !== "choice";
  $("voiceFinish").hidden = state !== "listening";
  $("voiceInterrupt").hidden = state !== "speaking" || current?.mode !== "talk";
  $("voiceEnd").textContent = state === "choice" || state === "note" ? "Close" : current?.mode==="dictate" ? "Cancel" : "Stop";
  const dictating=current?.mode==="dictate" && state==="listening";
  open.setAttribute("aria-label",dictating ? "Finish dictation" : "Dictate message");
  open.disabled=!!current && !dictating;
  message(text);
  if (free) showCall(state,text);
  else if(stage.open) { stage.close(); resetMeter(); }
 }
 function valid(s) {
  return current === s && s.identity === identity() && !document.hidden && !s.controller.signal.aborted;
 }
 function disconnect(s) {
  clearTimeout(s.timeout);
  if (s.node) {
   s.node.port.onmessage = null;
   s.node.port.close();
   s.node.disconnect();
   s.source.disconnect();
   s.node = null;
  }
  for (const track of s.stream?.getTracks() || []) track.enabled = false;
 }
 function stop(note = "") {
  const s = current;
  current = null;
  $("callHint").textContent="";$("callHint").removeAttribute("data-caption");
  if (s) {
   cancelAnimationFrame(s.frame);
   clearTimeout(s.replyTimeout);
   closeLink(s);dropSound(s);
   s.controller.abort();
   disconnect(s);
   for (const track of s.stream?.getTracks() || []) track.stop();
   if (s.player) { s.player.onended = null; s.player.stop(); }
   if (s.audio) void s.audio.close().catch(()=>{});
   s.frames = [];
  }
  paint(note ? "note" : null, note);
 }
 function choose() {
  if (current || !panel.hidden) { stop(); return; }
  if (!grant || !identity()) return;
  if (!supported) { stop("This browser can’t use voice. You can still type."); return; }
  if (navigator.onLine === false) { stop("Reconnect to use voice."); return; }
  const available = ready() && !field.value;
  $("voiceTalk").disabled = !available;
  $("voiceReplay").hidden = !replay || !available;
  paint("choice",available ? "How would you like to talk?" : "Finish your draft or current chat turn before starting voice mode.");
 }
 // The renderer returns exactly two independently checked sentences. Fetch
 // chunks can divide a length field or include parts of both audio frames.
 async function pair(response,s) {
  const reader=response.body.getReader();
  const bytes=new Uint8Array(2160008);
  let offset=0,size=0;
  async function fill(end){
   if(end>bytes.length)throw Error();
   while(size<end){
    const {done,value}=await reader.read();
    if(done||!valid(s)||value.length>bytes.length-size)throw Error();
    bytes.set(value,size);
    size+=value.length;
   }
  }
  async function frame(last){
   try{
    await fill(offset+4);
    const length=new DataView(bytes.buffer).getUint32(offset);
    offset+=4;
    if(length<2400||length%2||(!last&&length>2160000-2400))throw Error();
    await fill(offset+length);
    const samples=new Int16Array(bytes.buffer,offset,length/2);
    offset+=length;
    if(last&&(size!==offset||!(await reader.read()).done))throw Error();
    return samples;
   } catch {
    void reader.cancel().catch(()=>{});
    throw Error("http_503");
   }
  }
  const lead=await frame(false);
  return {lead,tail:frame(true).catch(()=>null),cancel:()=>void reader.cancel().catch(()=>{})};
 }
 async function remote(s, action, body) {
  const access = await token();
  if (!valid(s)) throw Error();
  const playback = action === "speak" || action === "reply";
  const response = await fetch(url + "?voice=" + action + "-v1", {
   method:"POST",body,headers:{apikey:key,Authorization:"Bearer " + access,
    ...(action==="reply"?{Accept:"application/vnd.cora.pcm-pair"}:{}),
    "Content-Type":playback ? "application/json" : "application/octet-stream","X-Cora-Voice":grant},
   credentials:"omit",cache:"no-store",redirect:"error",
   signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(35000)])
  });
  if (!valid(s)) throw Error();
  if (response.status === 401) { expired(); throw Error(); }
  if (!response.ok) {
   if (response.status === 403) { grant = null; update(); }
   throw Error("http_"+response.status);
  }
  if (playback) {
   if(action==="reply"&&response.headers.get("content-type")==="application/vnd.cora.pcm-pair")return pair(response,s);
   if (response.headers.get("content-type") !== "application/octet-stream") throw Error();
   const bytes = await response.arrayBuffer();
   if (bytes.byteLength < 2400 || bytes.byteLength > 2160000 || bytes.byteLength % 2) throw Error();
   return new Int16Array(bytes);
  }
  const {text} = await response.json();
  if (typeof text !== "string" || !text.trim() || text.length > 2000) throw Error();
  return text.trim();
 }
 // A thinking pause is not the end of an utterance. The face still sends
 // immediately. Keep a short rolling lead-in until speech starts.
 const pauseFrames=24;
 // A steady fan above the normal silence threshold used to keep the mic
 // open for the whole 30 seconds. Count a quiet, steady floor only after
 // substantially louder speech. Preserve the full pause for soft speech.
 function settled(s,rms) {
  s.peak=Math.max(s.peak,rms);
  const levels=s.levels;
  levels.push(rms);
  if(levels.length>pauseFrames)levels.shift();
  if(levels.length<pauseFrames)return false;
  const high=Math.max(...levels),low=Math.min(...levels);
  return high<.019 && high*6<s.peak && high-low<.003;
 }
 // Local developer timings only. Retain one turn, without audio, text,
 // account IDs, network reporting or persistent storage.
 function elapsed(phase,from,to=performance.now()){
  try{
   const name="Cora voice "+phase;
   performance.clearMeasures(name);
   performance.measure(name,{start:from,end:to});
  }catch{}
 }
 // Only free voice opens this owner endpoint. The browser token goes in
 // the first encrypted frame, never in a URL, protocol or log.
 function closeLink(s){
  const l=s.link;
  s.link=null;
  if(!l)return;
  clearTimeout(l.timer);l.done(false);
  l.ws.onclose=l.ws.onerror=l.ws.onmessage=l.ws.onopen=null;
  try{l.ws.close()}catch{}
 }
 function dropSound(s){
  cancelAnimationFrame(s.frame);
  for(const source of s.sources||[]){
   source.onended=null;
   try{source.stop()}catch{}
  }
  s.sources?.clear();
 }
 function releaseTurn(s){
  if(!valid(s)||!s.streamed?.received||!s.streamed.ended||s.sources.size)return;
  clearTimeout(s.replyTimeout);
  const cut=s.streamed.cut;
  s.streamed=null;
  if(!cut||s.turns>=5)return resumeAfterSpeech(s);
  if(s.muted){closeLink(s);return}
  // The old audio has stopped locally. Only now can the next turn use
  // the wire, with the preceding turn acknowledged and in history.
  if(s.deferred){s.deferred=false;void sendCapture(s)}
  else if(s.node)flush(s);
 }
 // Schedule each PCM block against the audio clock, including blocks
 // received before the previous one finishes. Preserve a WebKit drain tail.
 function playPart(s,bytes,last=false){
  const t=s.streamed;
  if(!t||t.ended||!bytes.byteLength||bytes.byteLength%2||(t.bytes+=bytes.byteLength)>1447200)throw Error();
  if(last)t.ended=true;
  if(t.cut){releaseTurn(s);return}
  if(s.audio.state!=="running"||field.value)throw Error();
  const pcm=new Int16Array(bytes);
  const b=s.audio.createBuffer(1,pcm.length,24000),out=b.getChannelData(0);
  for(let i=0;i<pcm.length;i++)out[i]=pcm[i]/32768;
  const src=s.audio.createBufferSource();
  src.buffer=b;src.connect(s.audio.destination);
  const at=Math.max(s.audio.currentTime+(t.end?0:.045),t.end);
  t.end=at+b.duration;
  s.sources.add(src);
  src.onended=()=>{s.sources.delete(src);src.disconnect();releaseTurn(s)};
  monitorSpeech(s,out,at);
  if(!t.started){
   t.started=true;
   paint("speaking","Cora is speaking");
   elapsed("send to playback",s.sentAt);
   const draw=()=>{
    if(!valid(s)||s.streamed!==t||t.cut||reduced.matches)return;
    const now=s.audio.currentTime;
    while(t.levels.length&&now>t.levels[0].end)t.levels.shift();
    const level=t.levels[0]?.level||0;
    meter(level);
    portrait?.style.setProperty("--cora-aperture",level.toFixed(2));
    s.frame=requestAnimationFrame(draw);
   };
   draw();
  }
  let power=0;
  for(let i=0;i<out.length;i+=8)power+=out[i]*out[i];
  t.levels.push({end:t.end,level:Math.min(1,Math.sqrt(power*8/out.length)*6)});
  src.start(at);
 }
 function openLink(s){
  if(s.link||s.buffered||s.mode!=="talk"||!track||!window.WebSocket)return;
  if(url!=="https://imtxvyqiahgrnfjdnbma.supabase.co/functions/v1/flo-next-user")return;
  let ws;
  try{ws=new WebSocket("wss://imtxvyqiahgrnfjdnbma.supabase.co/functions/v1/flo-next-voice")}
  catch{return}
  const l=s.link={ws,ready:false,sent:0,committed:false};
  l.connected=new Promise(resolve=>{l.done=resolve});
  const live=()=>valid(s)&&s.link===l;
  const fail=(denied=false)=>{
   if(!live())return;
   closeLink(s);
   if(denied){stop("Voice access changed. Reopen chat.");return}
   // No duplicate transcription or chat submission after transmission.
   if(l.committed||l.sent>0)stop("Voice disconnected. Check chat before trying again.");
   else s.buffered=true;
  };
  l.timer=setTimeout(()=>fail(),6500);
  ws.binaryType="arraybuffer";
  ws.onclose=e=>fail(e.code===4003);
  ws.onerror=()=>{}; // close supplies the authorization status
  ws.onopen=async()=>{
   try{
    const access=await token();
    if(!live())return;
    if(!access||!grant)return fail(true);
    ws.send(JSON.stringify({type:"auth",token:access,grant}));
   }catch{fail(true)}
  };
  ws.onmessage=({data})=>{
   if(!live())return;
   try{
    if(data instanceof ArrayBuffer){
     if(!l.committed||!s.streamed)throw Error();
     playPart(s,data);return;
    }
    if(typeof data!=="string"||data.length>13000)throw Error();
    const r=JSON.parse(data);
    if(r.type==="denied")return fail(true);
    if(r.type==="timeout")return fail();
    if(r.type==="ready"&&!l.ready){
     l.ready=true;clearTimeout(l.timer);l.done(true);flush(s);return;
    }
    if(!l.ready||!l.committed)throw Error();
    if(r.type==="saved"){
     if(!s.streamed||r.turnId!==s.streamed.id||!s.streamed.started)throw Error();
     l.committed=false;l.sent=0;
     playPart(s,new ArrayBuffer(7200),true);return;
    }
    if(!ready()||field.value||s.pending||s.streamed||typeof r.question!=="string"||
       !r.question.trim()||r.question.length>2000)throw Error();
    s.transcribedAt=performance.now();
    elapsed("transcription",s.sentAt,s.transcribedAt);
    if(r.type==="handoff"){
     closeLink(s);
     submitSpeech(s,r.question);return;
    }
    if(r.type!=="admitted"||!r.turnId?.startsWith("voice_"+grant.replace(".","_")+"_")||
       !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(r.turnId.split("_").at(-1))||
       r.turnId.split("_").length!==4)throw Error();
    s.pending=r.turnId;
    s.streamed={id:r.turnId,bytes:0,end:0,levels:[]};
    track(r.turnId,r.question);
   }catch{fail()}
  };
 }
 function flush(s){
  const l=s.link;
  if(s.streamed||!l?.ready||!s.heard||l.committed||!valid(s))return;
  while(l.sent<s.frames.length){
   if(l.ws.readyState!==1||l.ws.bufferedAmount>1500000)throw Error();
   l.ws.send(encode([s.frames[l.sent++]],1200));
  }
 }
 function submitSpeech(s,text){
  if(!ready()||field.value||navigator.onLine===false){stop("Chat changed. Nothing was sent.");return}
  const id="voice_"+grant.replace(".","_")+"_"+crypto.randomUUID();
  s.pending=id;
  paint("waiting","Waiting for Cora");
  clearTimeout(s.timeout);
  s.timeout=setTimeout(()=>{if(valid(s))stop("Voice paused. Check chat for the reply.");},60000);
  send(id,text,s.refs.slice(-4));
 }
 function captureNode(s){
  if(s.node)return s.node;
  s.node = new AudioWorkletNode(s.audio,"cora-capture",{channelCount:1,channelCountMode:"explicit"});
  s.source.connect(s.node);
  // An output keeps WebKit processing the node. The worklet emits silence.
  s.node.connect(s.audio.destination);
  const node = s.node;
  node.onprocessorerror = () => { if (valid(s) && node === s.node) stop("Microphone interrupted."); };
  return node;
 }
 function watchMic(s){
  if(!s.overlap||s.muted||!valid(s)||s.node||s.track.readyState!=="live")return;
  const detector=s.overlap;
  detector.reset();
  try{
   const node=captureNode(s);
   node.port.onmessage=({data})=>{
    if(!valid(s)||s.muted||s.node!==node||s.overlap!==detector)return;
    const lead=detector.input(data,s.audio.currentTime);
    if(lead)interrupt(s,lead);
   };
   s.track.enabled=true;
  }catch{
   // Tap remains available on a device that cannot capture during playback.
   disconnect(s);s.overlap=null;
  }
 }
 function monitorSpeech(s,output,at){
  if(s.mode!=="talk"||s.turns+(s.pending?1:0)>=5)return;
  s.overlap??=coraInterruptionDetector();
  s.overlap.output(output,at);
  watchMic(s);
 }
 function listen(s,lead=[]) {
  if (!valid(s)) return;
  if (s.audio.state !== "running" || s.track.readyState !== "live") { stop("Microphone paused. Tap the mic to start again."); return; }
  if(s.muted) { pause(s); return; }
  if(!s.streamed)openLink(s);
  s.track.enabled = true;
  s.frames = [];
  s.loud = s.quiet = s.elapsed = 0;
  s.heard = false;
  s.peak=0;
  s.levels=[];
  s.startedReply=false;
  const node=captureNode(s);
  const consume=frame=>{
   if (!valid(s) || node !== s.node) return;
   let power = 0;
   for (const f of frame) power += f*f;
   const rms=Math.sqrt(power/frame.length), loud = rms > (s.heard ? 0.008 : 0.012);
   meter(rms*8);
   s.elapsed++;
   s.frames.push(frame);
   if(s.mode==="talk"&&!s.heard&&s.frames.length>12)s.frames.shift();
   s.loud = loud ? s.loud+1 : 0;
   s.quiet = loud ? 0 : s.quiet+1;
   if (!s.heard && s.loud >= 3) {
    s.heard=true;
    if(s.mode==="talk"){
     clearTimeout(s.timeout);
     s.timeout=setTimeout(()=>{if(valid(s))stop("Microphone timed out. Try again.");},32000);
    }
   }
   if(s.heard&&s.link){
    try{flush(s)}catch{stop("Voice disconnected. Try again.");return}
   }
   if (s.mode==="talk" && s.frames.length===500) $("callHint").textContent="Sending in 5 seconds";
   if (!s.heard && s.elapsed >= 200) {
    if(s.mode==="talk")hold(s);
    else stop("I didn’t hear you. Tap the mic to try again.");
    return;
   }
   // Worklet frames cover 50 ms each. Leave dictation entirely under user control.
   if (s.frames.length >= 600 || (s.mode === "talk" && s.heard && (settled(s,rms)||s.quiet >= pauseFrames))) void finish(s);
  };
  node.port.onmessage=({data})=>consume(data);
  s.timeout = setTimeout(()=>{ if (valid(s)) stop("Microphone timed out. Try again."); },32000);
  $("voiceFinish").textContent = s.mode === "talk" ? "Send now" : "Done";
  paint("listening",s.mode === "talk" ? "Listening · Pause to send" : "Dictating…");
  for(const frame of lead)consume(frame);
 }
 function pause(s) {
  if(!s.streamed)closeLink(s);
  s.deferred=false;
  disconnect(s);
  s.frames=[];
  paint("muted","Mic off");
  s.timeout=setTimeout(()=>{if(valid(s))stop("Voice mode ended while muted.");},60000);
 }
 // Pause the call without granting another upload or replay. Listening
 // resumes only from the user's gesture and never across a changed grant.
 function hold(s,showReply=false) {
  s.overlap=null;
  if(s.streamed){stop("Voice paused. Check chat for the reply.");return}
  closeLink(s);
  disconnect(s);
  s.frames=[];
  if(!showReply)s.caption="";
  s.prepared=s.audioFailure=null;
  paint("resume",showReply?"Mic off · Tap Cora to resume":"");
  s.timeout=setTimeout(()=>{if(valid(s))stop();},60000);
 }
 mute.onclick=()=>{
  const s=current;
  if(!s || !valid(s) || !stage.open)return;
  s.muted=!s.muted;
  mute.setAttribute("aria-pressed",String(s.muted));
  mute.setAttribute("aria-label",s.muted?"Unmute microphone":"Mute microphone");
  if(s.overlap){
   if(s.muted){disconnect(s);s.overlap.reset()}
   else watchMic(s);
   if(stage.dataset.state==="speaking")showCall("speaking");
   return;
  }
  if(s.node||s.deferred)pause(s);
  else if(stage.dataset.state==="muted"){clearTimeout(s.timeout);listen(s)}
 };
 // Resample only the short captured clip, independent of the device sample rate.
 function encode(frames,size=800) {
  const out = new Int16Array(frames.length * size);
  frames.forEach((samples,index)=>{
   for (let i=0;i<size;i++) {
    const start = Math.floor(i*samples.length/size), end = Math.floor((i+1)*samples.length/size);
    let sum = 0;
    for (let j=start;j<end;j++) sum += samples[j];
    out[index*size+i] = Math.round(Math.max(-1,Math.min(1,sum/(end-start)))*32767);
   }
  });
  return out.buffer;
 }
 async function finish(s) {
  if (!valid(s) || !s.node || s.overlap) return;
  s.sentAt=performance.now();
  disconnect(s);
  if (!s.heard || s.frames.length < 5) { stop("I didn’t catch that. Try again."); return; }
  paint("processing","Transcribing…");
  if(s.streamed){s.deferred=true;return}
  await sendCapture(s);
 }
 async function sendCapture(s) {
  if(!valid(s)||s.muted||s.streamed)return;
  try {
   // Retain a 300 ms tail for soft final consonants instead of uploading
   // the whole endpoint wait. Do not trim the user's editable dictation.
   if(s.mode==="talk" && s.quiet>=pauseFrames) s.frames.length-=s.quiet-6;
   if(s.link){
    // The same turn may finish while the authenticated socket is warming.
    const l=s.link;
    await l.connected;
    if(!valid(s))return;
    if(s.link===l){
     if(!ready()||field.value||l.committed)throw Error();
     flush(s);
     l.committed=true;
     l.ws.send(JSON.stringify({type:"commit"}));
     s.frames=[];
     s.replyTimeout=setTimeout(()=>{if(valid(s))stop("Voice paused. Check chat for the reply.");},60000);
     return;
    }
   }
   const data = encode(s.frames);
   s.frames = [];
   if (s.mode === "dictate") s.track.stop();
   const text = await remote(s,s.mode,data);
   if (!valid(s)) return;
   s.transcribedAt=performance.now();
   if(s.mode==="talk")elapsed("transcription",s.sentAt,s.transcribedAt);
   if (field.value !== s.draft) { stop("Your draft changed. Try again."); return; }
   if (s.mode === "dictate") {
    const prefix = s.draft && !/\s$/.test(s.draft) ? " " : "";
    const draft = s.draft + prefix + text;
    if (draft.length > field.maxLength) { stop("That would exceed the message limit. Try a shorter recording."); return; }
    stop();
    field.value = draft;
    field.dispatchEvent(new Event("input"));
    field.focus({preventScroll:true});
    return;
   }
   submitSpeech(s,text);
  } catch { if (valid(s)) stop("Couldn’t transcribe that. Try again or type."); }
 }
 // Drive the existing face from the sound being played, never from the mic.
 // A short window around the audio clock also handles silence and interruption.
 function animate(s,player,pcm,started) {
  if (!portrait || !valid(s) || s.player !== player || reduced.matches) return;
  const at = Math.floor(Math.max(0,s.audio.currentTime-started)*24000);
  let sum=0;
  for(let i=at;i<Math.min(at+720,pcm.length);i+=4)sum+=pcm[i]*pcm[i];
  const level=Math.min(1,Math.sqrt(sum/180)/5200);
  s.aperture=0.5*(s.aperture||0)+0.5*level;
  portrait.style.setProperty("--cora-aperture",s.aperture.toFixed(2));
  meter(s.aperture);
  s.frame=requestAnimationFrame(()=>animate(s,player,pcm,started));
 }
 // End the silent wait as soon as the server-checked answer is available.
 // A live acknowledgement carries just the turn ID. No second speech request
 // on network ambiguity, and replay still requires a deliberate tap.
 function caption(id,result) {
  const s=current;
  if(!s||!valid(s)||s.pending!==id||!speakable(result))return;
  if(s.streamed)return;
  s.answeredAt=performance.now();
  elapsed("chat",s.transcribedAt,s.answeredAt);
  s.caption=result.answer.replaceAll("**","");
  paint("processing","Getting Cora’s voice…");
 }
 async function accept(id,result) {
  const s=current;
  if(!s||!valid(s)||s.pending!==id||!speakable(result))return false;
  try {
   if(s.streamed)return false;
   const audio=await remote(s,"reply",JSON.stringify({turnId:id}));
   if(valid(s)&&s.pending===id)s.prepared=audio;
   return true;
  } catch(error) {
   if(valid(s)&&s.pending===id)s.audioFailure=error;
   return false;
  }
 }
 function speakable(result) {
  return ["answered","clarify"].includes(result?.status)&&typeof result.answer==="string"&&result.answer.trim()&&result.answer.length<=520&&
    !result.proposal&&!result.reaction&&!result.drafts?.length&&Array.isArray(result.sources)&&result.sources.every(x=>x&&!x.offeredDocument);
 }
 async function read(s,id) {
  paint("processing","Getting Cora’s voice…");
  try {
   if(s.audioFailure)throw s.audioFailure;
   const clip = s.prepared || await remote(s,"speak",JSON.stringify({turnId:id}));
   s.prepared=null;
   if (!valid(s)) return;
   if (s.audio.state !== "running" || field.value) throw Error();
   s.pair=clip.tail?clip:null;
   play(s,clip.lead||clip,!!clip.tail);
  } catch (e) {
   if (!valid(s)) return;
   if(s.mode==="talk"&&grant&&["http_429","http_502","http_503"].includes(e?.message)){
    hold(s,true);
    return;
   }
   const note=({http_422:"This reply is text only.",http_403:"Voice access changed. Reopen chat.",
    http_429:"Voice is busy. Try replay in a moment.",http_502:"Cora couldn’t connect to speech. Try replay."})[e?.message];
   if(e?.message==="http_422"||e?.message==="http_403")replay=null;
   stop((note||"Couldn’t play the audio. Try replay.")+" The reply is in chat.");
  }
 }
 function play(s,samples,more){
   // Let the output device drain before switching back to capture or
   // closing Web Audio. WebKit may signal ended before the last sound plays.
   const buffer = s.audio.createBuffer(1,samples.length+(more?0:3600),24000);
   const channel = buffer.getChannelData(0);
   for (let i=0;i<samples.length;i++) channel[i] = samples[i]/32768;
   const player = s.player = s.audio.createBufferSource();
   player.buffer = buffer;
   player.connect(s.audio.destination);
   player.onended = async () => {
    if (!valid(s) || player !== s.player) return;
    cancelAnimationFrame(s.frame);
    s.player = null;
    if(more){
     const pending=s.pair;
     paint("processing","Getting Cora’s voice…");
     const tail=await pending.tail;
     if(!valid(s)||s.pair!==pending)return;
     s.pair=null;
     if(!tail||s.audio.state!=="running"||field.value)return hold(s,true);
     try { play(s,tail,false); } catch { hold(s,true); }
    }else resumeAfterSpeech(s);
   };
   const started=s.audio.currentTime;
   monitorSpeech(s,channel,started);
   paint("speaking","Cora is speaking");
   player.start(started);
   if(s.mode==="talk"&&!s.startedReply){
    s.startedReply=true;
    if(s.answeredAt)elapsed("speech",s.answeredAt);
    elapsed("send to playback",s.sentAt);
   }
   animate(s,player,samples,started);
 }
 function resumeAfterSpeech(s,lead=[]) {
  s.overlap=null;
  if (s.mode !== "talk") { stop(); return; }
  if(s.turns>=5)return hold(s);
  s.caption="";
  paint("processing","Getting ready to listen…");
  listen(s,lead);
 }
 async function begin(mode,quick=false) {
  if (current || !grant || !identity() || document.hidden || (!quick && panel.dataset.state !== "choice")) return;
  if (!supported || navigator.onLine===false) { choose(); return; }
  if (mode !== "dictate" && (!ready() || field.value)) { stop("Finish your current message first."); return; }
  const s = current = {identity:identity(),mode,draft:field.value,sources:new Set(),refs:[],turns:0,controller:new AbortController()};
  try {
   paint("processing",mode === "replay" ? "Getting Cora’s voice…" : "Starting microphone…");
   // Resume on the user's gesture so later playback needs no hidden audio element.
   s.audio = new Audio();
   const resume = s.audio.resume();
   if (mode === "replay") {
    await resume;
    if (valid(s)) await read(s,replay);
    return;
   }
   const capture = navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})
    .then(stream=>{
     if (!valid(s)) { stream.getTracks().forEach(track=>track.stop()); return; }
     s.stream = stream;
     if(s.muted)for(const track of stream.getAudioTracks())track.enabled=false;
    });
   await Promise.all([resume,capture,s.audio.audioWorklet.addModule("../flo-next/cora-mic.js?v=1")]);
   if (!valid(s)) return;
   s.track = s.stream.getAudioTracks()[0];
   s.track.onended = ()=>{if (valid(s)) stop("Microphone disconnected.");};
   s.source = s.audio.createMediaStreamSource(s.stream);
   listen(s);
  } catch { if (valid(s)) stop("Couldn’t start the microphone. Check permission or type instead."); }
 }
 function delivered(id,result) {
  const s = current;
  if (!s || !valid(s) || s.pending !== id) return;
  if(s.streamed)clearTimeout(s.replyTimeout);
  else clearTimeout(s.timeout);
  s.pending = null;
  if (!speakable(result)) {
   stop("Check Cora’s reply in chat."); return;
  }
  s.turns++;
  s.refs=[...s.refs,id].slice(-4);
  replay = id;
  if(s.streamed){
   s.streamed.received=true;
   s.replyTimeout=setTimeout(()=>{if(valid(s))stop("Voice paused. Check chat for the reply.");},36000);
   releaseTurn(s);return;
  }
  void read(s,id);
 }
 open.onclick = ()=>{
  if(current?.mode==="dictate" && current.node) void finish(current);
  else if(!current) void begin("dictate",true);
 };
 start.onclick=()=>begin("talk",true);
 $("voiceHangup").onclick=()=>stop();
 stage.oncancel=e=>{e.preventDefault();stop()};
 stage.onclose=()=>{if(!stage.open && current?.mode==="talk")stop()};
 face.onclick=()=>{
  if(stage.dataset.state==="speaking")$("voiceInterrupt").click();
  else if(stage.dataset.state==="listening" && current)void finish(current);
  else if(stage.dataset.state==="resume" && current && valid(current)){
   if(!grant||!ready()||field.value){stop("Check chat before continuing.");return}
   clearTimeout(current.timeout);
   current.turns=0;
   current.caption="";
   current.muted=false;
   listen(current);
  }
  else if(stage.dataset.state==="muted")mute.click();
 };
 $("voicePick").onclick = ()=>{ $("attachmentSheet").close(); choose(); };
 $("voiceDictate").onclick = ()=>begin("dictate");
 $("voiceTalk").onclick = ()=>begin("talk");
 $("voiceReplay").onclick = ()=>begin("replay");
 $("voiceFinish").onclick = ()=>{ if (current) void finish(current); };
 $("voiceEnd").onclick = ()=>{ stop(); if (!open.hidden) open.focus({preventScroll:true}); };
 function interrupt(s,lead=[]){
  if(!s||!valid(s)||s.mode!=="talk")return;
  if(s.streamed){
   if(s.streamed.cut)return;
   s.streamed.cut=true;
   dropSound(s);
   if(s.turns+(s.pending?1:0)>=5){
    paint("processing","Finishing this turn…");
    releaseTurn(s);return;
   }
   releaseTurn(s);
  }else{
   if(!s.player&&!s.pair)return;
   s.pair?.cancel();
   s.pair=null;
   if(s.player){
    s.player.onended=null;
    s.player.stop();
    s.player=null;
   }
   cancelAnimationFrame(s.frame);
  }
  resumeAfterSpeech(s,lead);
 }
 $("voiceInterrupt").onclick=()=>interrupt(current);
 const close = ()=>{ if (current || !panel.hidden) stop(); };
 document.addEventListener("visibilitychange",()=>{if (document.hidden) close();});
 window.addEventListener("pagehide",close);
 window.addEventListener("offline",close);
 document.addEventListener("keydown",e=>{if (e.key === "Escape") close();});
 document.addEventListener("pointerdown",e=>{if (!stage.contains(e.target) && !panel.contains(e.target) && !open.contains(e.target)) close();},true);
 field.addEventListener("input",close);
 field.addEventListener("focus",close);
 return {
  update,close,delivered,caption,accept,
  leave(){ close(); replay = null; },
  access(value) {
   const next = typeof value === "string" && /^[1-9]\d*\.[1-9]\d*$/.test(value) ? value : null;
   if (next !== grant) { close(); replay = null; }
   grant = next;
   update();
  },
  failed(id){ if (current && current.pending === id) stop("Voice paused. Check chat to continue."); }
 };
}

// The mic's native echo cancellation is the first line of defense. Compare
// what remains to the scheduled audio, allowing for device/speaker delay.
// No audio leaves this detector until the user takes the floor.
function coraInterruptionDetector(){
 const reference=[],lead=[],levels=[];
 // 4 kHz is enough for the short correlation test. Worklet frames are 50 ms.
 function downsample(samples,n){
  const a=new Float32Array(n);
  for(let i=0,j=0;i<n;i++){
   const start=j,end=Math.floor((i+1)*samples.length/n);
   for(;j<end;j++)a[i]+=samples[j];
   a[i]/=end-start;
  }
  return a;
 }
 function output(samples,start){
  const data=downsample(samples,Math.ceil(samples.length/6));
  reference.push({at:Math.round(start*4000),data});
 }
 function echo(frame,now){
  const end=Math.round(now*4000),begin=end-2000;
  while(reference.length&&reference[0].at+reference[0].data.length<begin)reference.shift();
  const ref=new Float32Array(end-begin);
  for(const {at,data} of reference){
   if(at>=end)break;
   if(at+data.length<=begin)continue;
   ref.set(data.subarray(Math.max(0,begin-at),end-at),Math.max(0,at-begin));
  }
  const mic=downsample(frame,200);
  let micPower=0,refPower=0;
  for(let i=0;i<mic.length;i++){
   micPower+=mic[i]*mic[i];refPower+=ref[i]*ref[i];
  }
  if(micPower<.005)return true;
  for(let j=0;j<=ref.length-mic.length;j++){
   if(refPower>.001){
    let dot=0;
    for(let i=0;i<mic.length;i++)dot+=mic[i]*ref[i+j];
    if(dot*dot>.27*micPower*refPower)return true;
   }
   if(j+mic.length<ref.length)refPower+=ref[j+mic.length]**2-ref[j]**2;
  }
  return false;
 }
 function reset(){levels.length=lead.length=0}
 function input(frame,now){
  let power=0;
  for(const x of frame)power+=x*x;
  const rms=Math.sqrt(power/frame.length);
  if(rms>=.012&&echo(frame,now)){reset();return null}
  lead.push(frame);
  if(lead.length>6)lead.shift();
  if(rms<.018){levels.length=0;return null}
  levels.push(rms);
  if(levels.length>5)levels.shift();
  // A click or a steady hum shouldn't end a reply. Keep the onset of a
  // word even though it takes several frames to recognize speech.
  return levels.length>=3&&Math.max(...levels)>1.12*Math.min(...levels)?lead.slice():null;
 }
 return {output,input,reset};
}
