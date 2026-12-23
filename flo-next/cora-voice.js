// Audio is volatile. Only an editable draft or a normal, account-bound chat
// turn can survive this session. No saved "mic on" flag or background resume.
function createCoraVoice({identity,ready,send,token,url,key,expired}) {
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
   speaking:["Speaking","Tap Cora to interrupt","Interrupt Cora"],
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
   s.live?.cancel();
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
 // Halo returns big-endian frame lengths and little-endian mono PCM. Audio
 // can cross HTTP chunk boundaries. Require a final zero and clean EOF
 // before starting a new recording, even after the speaker drains.
 async function playLive(s,body){
  const reader=body.getReader(),pending=new Map();
  let next=0,finished=false,stopped=false,received=0,buffer=new Uint8Array(0);
  const active=()=>!stopped&&valid(s)&&s.live===live;
  const live=s.live={cancel(){
   stopped=true;
   void reader.cancel().catch(()=>{});
   cancelAnimationFrame(s.frame);
   for(const node of pending.keys()){node.onended=null;node.stop()}
   pending.clear();
   s.live=s.player=null;
  }};
  function drain(){
   if(!active()||!finished||pending.size)return;
   s.live=s.player=null;
   cancelAnimationFrame(s.frame);
   resumeAfterSpeech(s);
  }
  function schedule(bytes,last=false){
   if(!active()||s.audio.state!=="running"||field.value)throw Error();
   const samples=new Int16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2);
   const audio=s.audio.createBuffer(1,samples.length,24000);
   const channel=audio.getChannelData(0);
   for(let i=0;i<samples.length;i++)channel[i]=samples[i]/32768;
   const node=s.audio.createBufferSource();
   node.buffer=audio;
   node.connect(s.audio.destination);
   const at=Math.max(s.audio.currentTime+(next?0:0.06),next);
   next=at+audio.duration;
   const focus=()=>{
    s.player=node;
    cancelAnimationFrame(s.frame);
    animate(s,node,samples,at);
   };
   pending.set(node,focus);
   node.onended=()=>{
    if(!active())return;
    pending.delete(node);
    if(pending.size)pending.values().next().value();
    else {s.player=null;resetMeter();drain()}
   };
   if(pending.size===1)focus();
   node.start(at);
   if(!last&&!s.startedReply){
    s.startedReply=true;
    paint("speaking","Cora is speaking");
    if(s.answeredAt)elapsed("speech",s.answeredAt);
    elapsed("send to playback",s.sentAt);
   }
  }
  try{
   let terminal=false;
   while(active()){
    const {done,value}=await reader.read();
    if(!active())return;
    if(done){
     if(!terminal||buffer.length||received<2400)throw Error();
     schedule(new Uint8Array(7200),true);
     finished=true;
     drain();
     return;
    }
    if(terminal||value.length+buffer.length>2161000)throw Error();
    const joined=new Uint8Array(buffer.length+value.length);
    joined.set(buffer);joined.set(value,buffer.length);buffer=joined;
    while(buffer.length>=4){
     const length=new DataView(buffer.buffer,buffer.byteOffset,4).getUint32(0);
     if(length===0){
      if(buffer.length!==4||!received)throw Error();
      terminal=true;buffer=buffer.subarray(4);break;
     }
     if(length%2||length<2400||length+received>2160000)throw Error();
     if(buffer.length<4+length)break;
     schedule(buffer.subarray(4,4+length));
     received+=length;buffer=buffer.subarray(4+length);
    }
   }
  }catch{
   if(!active())return;
   live.cancel();
   hold(s,true);
  }
 }
 async function remote(s, action, body) {
  const access = await token();
  if (!valid(s)) throw Error();
  const playback = action === "speak" || action === "reply";
  const response = await fetch(url + "?voice=" + action + "-v1", {
   method:"POST",body,headers:{apikey:key,Authorization:"Bearer " + access,
    ...(action==="reply"?{Accept:"application/vnd.cora.halo-pcm"}:{}),
    "Content-Type":playback ? "application/json" : "application/octet-stream","X-Cora-Voice":grant},
   credentials:"omit",cache:"no-store",redirect:"error",
   signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(action==="reply"?55000:35000)])
  });
  if (!valid(s)) throw Error();
  if (response.status === 401) { expired(); throw Error(); }
  if (!response.ok) {
   if (response.status === 403) { grant = null; update(); }
   throw Error("http_"+response.status);
  }
  if (playback) {
   if(action==="reply"&&response.headers.get("content-type")==="application/vnd.cora.halo-pcm"&&response.body)return {body:response.body};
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
 function listen(s) {
  if (!valid(s)) return;
  if (s.audio.state !== "running" || s.track.readyState !== "live") { stop("Microphone paused. Tap the mic to start again."); return; }
  if(s.muted) { pause(s); return; }
  s.track.enabled = true;
  s.frames = [];
  s.loud = s.quiet = s.elapsed = 0;
  s.heard = false;
  s.peak=0;
  s.levels=[];
  s.startedReply=false;
  s.node = new AudioWorkletNode(s.audio,"cora-capture",{channelCount:1,channelCountMode:"explicit"});
  s.source.connect(s.node);
  // An output keeps WebKit processing the node. The worklet emits silence.
  s.node.connect(s.audio.destination);
  const node = s.node;
  node.onprocessorerror = () => { if (valid(s) && node === s.node) stop("Microphone interrupted."); };
  node.port.onmessage = ({data:frame}) => {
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
   if (s.mode==="talk" && s.frames.length===500) $("callHint").textContent="Sending in 5 seconds";
   if (!s.heard && s.elapsed >= 200) {
    if(s.mode==="talk")hold(s);
    else stop("I didn’t hear you. Tap the mic to try again.");
    return;
   }
   // Worklet frames cover 50 ms each. Leave dictation entirely under user control.
   if (s.frames.length >= 600 || (s.mode === "talk" && s.heard && (settled(s,rms)||s.quiet >= pauseFrames))) void finish(s);
  };
  s.timeout = setTimeout(()=>{ if (valid(s)) stop("Microphone timed out. Try again."); },32000);
  $("voiceFinish").textContent = s.mode === "talk" ? "Send now" : "Done";
  paint("listening",s.mode === "talk" ? "Listening · Pause to send" : "Dictating…");
 }
 function pause(s) {
  disconnect(s);
  s.frames=[];
  paint("muted","Mic off");
  s.timeout=setTimeout(()=>{if(valid(s))stop("Voice mode ended while muted.");},60000);
 }
 // Pause the call without granting another upload or replay. Listening
 // resumes only from the user's gesture and never across a changed grant.
 function hold(s,showReply=false) {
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
  if(s.node)pause(s);
  else if(stage.dataset.state==="muted"){clearTimeout(s.timeout);listen(s)}
 };
 // Resample only the short captured clip, independent of the device sample rate.
 function encode(frames) {
  const out = new Int16Array(frames.length * 800);
  frames.forEach((samples,index)=>{
   for (let i=0;i<800;i++) {
    const start = Math.floor(i*samples.length/800), end = Math.floor((i+1)*samples.length/800);
    let sum = 0;
    for (let j=start;j<end;j++) sum += samples[j];
    out[index*800+i] = Math.round(Math.max(-1,Math.min(1,sum/(end-start)))*32767);
   }
  });
  return out.buffer;
 }
 async function finish(s) {
  if (!valid(s) || !s.node) return;
  s.sentAt=performance.now();
  disconnect(s);
  if (!s.heard || s.frames.length < 5) { stop("I didn’t catch that. Try again."); return; }
  paint("processing","Transcribing…");
  try {
   // Retain a 300 ms tail for soft final consonants instead of uploading
   // the whole endpoint wait. Do not trim the user's editable dictation.
   if(s.mode==="talk" && s.quiet>=pauseFrames) s.frames.length-=s.quiet-6;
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
   if (!ready() || field.value || navigator.onLine === false) { stop("Chat changed. Nothing was sent."); return; }
   const id = "voice_"+grant.replace(".","_")+"_"+crypto.randomUUID();
   s.pending = id;
   paint("waiting","Waiting for Cora");
   s.timeout = setTimeout(()=>{ if (valid(s)) stop("Voice paused. Check chat for the reply."); },60000);
   send(id,text,s.refs.slice(-4));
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
  s.answeredAt=performance.now();
  elapsed("chat",s.transcribedAt,s.answeredAt);
  s.caption=result.answer.replaceAll("**","");
  paint("processing","Getting Cora’s voice…");
 }
 async function accept(id,result) {
  const s=current;
  if(!s||!valid(s)||s.pending!==id||!speakable(result))return false;
  try {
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
   if(clip.body)return await playLive(s,clip.body);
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
   paint("speaking","Cora is speaking");
   const started=s.audio.currentTime;
   player.start(started);
   if(s.mode==="talk"&&!s.startedReply){
    s.startedReply=true;
    if(s.answeredAt)elapsed("speech",s.answeredAt);
    elapsed("send to playback",s.sentAt);
   }
   animate(s,player,samples,started);
 }
 function resumeAfterSpeech(s) {
  if (s.mode !== "talk") { stop(); return; }
  if(s.turns>=5)return hold(s);
  s.caption="";
  paint("processing","Getting ready to listen…");
  listen(s);
 }
 async function begin(mode,quick=false) {
  if (current || !grant || !identity() || document.hidden || (!quick && panel.dataset.state !== "choice")) return;
  if (!supported || navigator.onLine===false) { choose(); return; }
  if (mode !== "dictate" && (!ready() || field.value)) { stop("Finish your current message first."); return; }
  const s = current = {identity:identity(),mode,draft:field.value,refs:[],turns:0,controller:new AbortController()};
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
  clearTimeout(s.timeout);
  s.pending = null;
  if (!speakable(result)) {
   stop("Check Cora’s reply in chat."); return;
  }
  s.turns++;
  s.refs=[...s.refs,id].slice(-4);
  replay = id;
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
 $("voiceInterrupt").onclick = ()=>{
  const s = current;
  if (!s||!valid(s))return;
  if(s.live&&s.startedReply){s.live.cancel();resumeAfterSpeech(s);return}
  if(!s.player)return;
  s.pair?.cancel();
  s.pair=null;
  s.player.onended=null;
  s.player.stop();
  s.player=null;
  cancelAnimationFrame(s.frame);
  resumeAfterSpeech(s);
 };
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
