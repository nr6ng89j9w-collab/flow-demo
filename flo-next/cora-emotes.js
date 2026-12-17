// Animate one instance of the existing #character SVG. The outlines, palette,
// layout box and artwork used on other screens never change.
const CoraEmotes = (() => {
  "use strict";
  const library = {
    blink: ["Natural blink", 230],
    wink: ["Wink", 870],
    news: ["Surprised", 1230],
    brow: ["Raised eyebrow", 1180],
    side: ["Skeptical side-eye", 1470],
    slow: ["Unimpressed blink", 1540],
    thinking: ["Thoughtful", 1320],
    bounce: ["Celebration", 1090],
    smug: ["Smug smile", 1330],
    sleepy: ["Sleepy", 1980],
    look: ["Look around", 1850],
    tilt: ["Playful tilt", 1200],
    cheeky: ["Cheeky Cora", 2840]
  };
  const ordinary = Object.keys(library).filter(key => key !== "cheeky");
  const idle = ["blink", "blink", "look", "look", "thinking", "sleepy", "tilt", "tilt"];
  const quiet = ["blink","look"];
  const ease = (t, a, b) => {
    const v = Math.max(0, Math.min(1, (t - a) / (b - a)));
    return v * v * (3 - 2 * v);
  };
  const hold = (t,a,b,c,d) => ease(t,a,b) * (1 - ease(t,c,d));
  const choose = (list, previous) => {
    const pool = list.filter(name => name !== previous);
    return pool[Math.floor(Math.random() * pool.length)];
  };
  const path = (d, attrs = {}) => {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [key,value] of Object.entries({d,fill:"none","stroke-linecap":"round",...attrs}))
      p.setAttribute(key,value);
    return p;
  };
  const pi = Math.PI;
  // Draw on the surface of a sphere. Only the markings move around the limb,
  // so even a perfectly side-on turn leaves both circular outlines intact.
  const arc = (cx, cy, rx, ry, n) => Array.from({length:n+1}, (_,i) => {
    const x = cx - rx * Math.cos(i*pi/n), y = cy + ry * Math.sin(i*pi/n);
    return [x, y, Math.sqrt(46 ** 2 - x*x - y*y)];
  });
  const smile = arc(0, 0, 36, 36, 60);
  // Open upper edges blend into the same pink circle. Let the round forms
  // break its silhouette on the back only. The shared crease is one stroke.
  function cheeks(swing) {
    // The outside curves follow the turn a little later than the centre.
    const shift=3*swing, bend=5*swing;
    return `M-24 -5 C-47 -11 -68 5 -68 ${26-bend}
      C-68 ${58-bend} -26 ${72-shift} ${shift} 48
      C26 ${72+shift} 68 ${58+bend} 68 ${26+bend}
      C68 5 47 -11 24 -5 M${shift} 48 C${4+shift} 41 5 28 0 19`;
  }
  // One soft, tapered reflection and a pin of light, both from the upper left.
  const gloss = "M-22 15 C-20.5 8 -14 2 -8 1 C-5 .5 -4.5 4.6 -7.4 5.5 "+
    "C-13 7.1 -17 10.6 -19.2 16 C-20 18 -22.6 17.5 -22 15Z "+
    "M-20.5 21.5 a1.65 1.65 0 1 1 -3.3 0 a1.65 1.65 0 1 1 3.3 0";
  function project(points, sin, cos) {
    let d = "", visible = false;
    for (const [x,y,z] of points) {
      if (z*cos - x*sin < 0) { visible = false; continue }
      d += (visible ? "L" : "M") + (50+x*cos+z*sin).toFixed(2)+" "+(50+y).toFixed(2);
      visible = true;
    }
    return d;
  }

  function expression(svg, kind, inputPose, direction=1) {
    const eyes = svg.querySelector(".coraEyes"), [left,right] = eyes.children;
    const mouth = svg.querySelector(".mouth"), oh = svg.querySelector(".oh");
    const rings = svg.querySelectorAll(":scope > circle:not(.oh)");
    const brow = path("M-7 2 Q0 -4 7 1");
    const lid = path("M-6 1 Q0 -5 6 1",{opacity:0});
    svg.append(brow);
    let back,outline,highlight;
    if (kind==="cheeky") {
      back=document.createElementNS(svg.namespaceURI,"g");
      highlight=path(gloss,{class:"cheekGloss",fill:"white",stroke:"none"});
      outline=path(cheeks(0),{fill:svg.getAttribute("fill")});
      back.append(outline,highlight);
      svg.append(back);
    }
    svg.append(lid);
    const winkAt = (x,y,amount,angle=0) => {
      lid.setAttribute("transform",'translate('+x+' '+y+') rotate('+angle+')');
      lid.setAttribute("opacity",amount);
    };
    const eye = (el, x, y, width, height) => {
      const cx = el === left ? 34 : 65;
      el.setAttribute("transform", 'translate('+x+' '+y+') scale('+width+' '+height+') translate('+(-cx)+' -38)');
    };
    const eyebrow = (x,y,k) => {
      brow.setAttribute("transform", 'translate('+x+' '+y+') rotate(-10)');
      brow.setAttribute("opacity", k);
    };
    function pose(lift,tilt,squash) {
      svg.style.transform='translateY('+(-lift)+'%) rotate('+tilt+'deg) scale('+(1+squash)+','+(1-squash)+')';
    }
    function yawnMouth(open) {
      // Roll the ends of the smile up to meet in a circle. Keep a single
      // outline all the way through, including the half-open frames.
      const angle=open*pi/2, rx=36-26*open;
      const top=50+3*open, bottom=86-13*open;
      const ry=(bottom-top)/(1+Math.sin(angle)), dx=rx*Math.cos(angle);
      const arcTo=`A${rx} ${ry} 0 0 0 `;
      mouth.setAttribute("d",`M${50-dx} ${top}${arcTo}50 ${bottom}${arcTo}${50+dx} ${top}`);
    }
    function turn(ms) {
      const glance = hold(ms,0,145,340,560);
      const windup = hold(ms,185,325,345,500);
      const spring = hold(ms,340,555,580,855);
      const land = hold(ms,720,865,885,1030);
      const peek = hold(ms,1020,1280,2090,2260);
      const wink = hold(ms,1870,1950,2050,2150);
      const wiggle = Math.max(0,Math.min(1,(ms-1320)/600));
      const beat = 4*pi*wiggle, envelope = hold(wiggle,0,.13,.87,1);
      const sway = Math.sin(beat)*envelope;
      const trail = Math.sin(beat-.85)*envelope;
      const lift = sway*sway;
      const returnHop = hold(ms,2210,2390,2420,2620);
      const settle = hold(ms,2490,2630,2650,2785);
      const yaw = pi * hold(ms,345,974,2190,2660) - .43*peek - .12*windup + .07*settle;
      pose(-3*windup+7*spring+2*lift+5*returnHop-2*settle,
           -8*glance+13*spring-4*land+3*wink-10*returnHop+5*settle,
           .06*windup-.04*spring+.05*land-.035*returnHop+.043*settle);
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      const eyeX=93-16*peek-2*sway,eyeY=40-10*peek+1.6*trail;
      winkAt(eyeX,eyeY,wink,-12*wink);
      // As the front rolls out of view, foreshorten each dot according to
      // its depth. One eye peeks back round the edge for the last wink.
      for (const el of [left,right]) {
        const x = (el===left ? -16 : 15) + 10*glance, y = -12 - 4*glance;
        const z = Math.sqrt(46**2-x*x-y*y), depth = z*cos - x*sin;
        if (peek && el===right) {
          const wide=hold(ms,1110,1260,1350,1520)+.65*hold(ms,2080,2150,2160,2240);
          eye(el,eyeX,eyeY,(.96+.2*wide)*peek,(1+.24*wide)*(1-wink)*peek);
        } else {
          const blink=hold(ms,2520,2585,2610,2710);
          eye(el,50+x*cos+z*sin,50+y,Math.max(0,depth/z),ease(depth,0,6)*(1-.42*glance-.91*blink));
        }
      }
      eyebrow(peek ? eyeX-5 : 43, peek ? eyeY-10 : 27-5*glance,
        glance*(1-ease(ms,290,385))+ease(peek,.6,1)*(1-wink));
      const grin = glance ? arc(3*glance,7*glance,36-8*glance,36-14*glance,60) : smile;
      mouth.setAttribute("d",project(grin,sin,cos));
      // Unfold from the receding edge, settle past the rim, then tuck away.
      const reveal=hold(ms,635,940,2230,2450);
      const pop=hold(ms,790,918,955,1110);
      const cx=50-24*sin+13*sway, cy=68+8*reveal-2.7*lift;
      const w=reveal*(1+.075*pop-.035*peek+.035*lift);
      const h=Math.sqrt(reveal)*(1-.055*pop-.05*lift+.04*wink);
      // Tuck the lower rim out of sight behind the crease during the wiggle.
      for(const ring of rings)ring.setAttribute("transform","scale(1 "+(1-.056*reveal-.046*lift)+")");
      outline.setAttribute("d",cheeks(trail));
      back.setAttribute("transform",'translate('+cx+' '+cy+') rotate('+(7*sway-4*wink)+') scale('+w+' '+h+') translate(0 -26)');
      // Keep the reflection on the viewer's left as it slides against the turn.
      const x=-34+3*peek-3.5*sway, y=2.8-2*trail;
      highlight.setAttribute("transform",'translate('+x+' '+y+')');
      highlight.setAttribute("opacity",hold(ms,810,995,2250,2440)*(.84-.15*sway));
    }
    function draw(ms) {
      const t=ms/library[kind][1], peak=hold(t,0,.24,.67,1);
      const follow=hold(t,.085,.36,.72,1), recover=hold(t,.7,.87,.89,1);
      // Today sometimes rests in a little crooked smile (brief not ready).
      // Ease out of it and back, even when that pose is the starting frame.
      const rest=inputPose ? 1-hold(t,0,.12,.9,1) : 0;
      if (kind==="cheeky") {
        mouth.style.transform='scale('+(1-.35*rest)+','+(1-.45*rest)+') rotate('+(-9*rest)+'deg)';
        turn(ms); return;
      }
      let x=0, y=0, l=1, r=1, width=1, raise=0, height=1, curve=1, slant=0, tilt=0, lift=0, squash=0;
      switch (kind) {
        case "blink":
          l=r=1-.89*hold(t,0,.36,.46,1); break;
        case "wink": {
          const wink=hold(t,.13,.29,.53,.74);
          l=1-wink; r+=.2*wink;
          winkAt(34,38,wink,10*wink);
          tilt=-12*peak+4*recover; slant=-7*follow;
          lift=4*follow-2*recover; squash=.04*wink-.03*recover; break;
        }
        case "news": {
          const wide=hold(t,0,.16,.78,1);
          width=l=r=1+.32*wide; y=-3*wide;
          mouth.style.opacity=1-wide; oh.style.display="block"; oh.style.opacity=wide;
          lift=7*hold(t,.06,.2,.22,.42)+2*hold(t,.42,.5,.52,.66);
          squash=-.05*wide+.12*hold(t,.28,.41,.43,.56);
          tilt=-6*follow+4*recover; break;
        }
        case "brow":
          raise=peak; y=-2*peak; r-=.35*follow; height-=.5*peak; slant=8*follow;
          tilt=8*follow-3*recover; lift=3*hold(t,.08,.2,.26,.46); break;
        case "side":
          x=10*hold(t,.04,.18,.74,.88); tilt=-9*follow+3*recover; raise=follow;
          l-=.28*peak; r-=.65*peak; height-=.88*peak; curve-=.37*peak; slant=-8*peak; break;
        case "slow":
          l=r=1-.89*hold(t,.08,.37,.64,.98); height-=.94*peak; curve-=.42*peak;
          lift=-4*follow; tilt=5*follow; squash=.046*follow; break;
        case "thinking":
          x=7*peak-4*hold(t,.52,.64,.7,.87); y=-7*peak; r-=.23*peak;
          curve-=.62*peak; height-=.8*peak; slant=-9*peak; tilt=-8*follow; lift=2*peak; break;
        case "bounce": {
          const leap=hold(t,.12,.31,.34,.51), hop=hold(t,.52,.66,.69,.84);
          const landing=hold(t,0,.08,.12,.22)+hold(t,.42,.5,.53,.62)+.55*hold(t,.77,.84,.86,1);
          lift=10*leap+6*hop-3*landing; squash=.085*landing-.055*(leap+hop);
          l=r=1-.8*hold(t,.13,.27,.64,.84); y=3*peak;
          tilt=10*leap-9*hop+2*recover; break;
        }
        case "smug":
          l=r=1-.6*peak; height-=.5*peak; curve-=.21*peak; slant=-16*follow;
          tilt=-7*follow; lift=4*follow-2*recover; x=-4*peak; raise=.8*hold(t,.37,.49,.54,.69); break;
        case "sleepy": {
          const yawn=hold(t,.17,.42,.57,.78), nod=hold(t,.54,.73,.76,.88);
          l=r=1-.53*peak-.37*yawn-.36*nod+.15*recover;
          y=4*nod-4*yawn; tilt=9*follow-7*recover;
          lift=3*yawn-5*nod+2*recover; squash=.07*nod-.045*yawn;
          yawnMouth(yawn); break;
        }
        case "look": {
          const leftLook=hold(t,0,.1,.31,.44), rightLook=hold(t,.33,.46,.72,.86);
          x=direction*(-9*leftLook+9*rightLook); y=-4*leftLook+4*rightLook;
          tilt=direction*(-7*hold(t,.06,.24,.35,.54)+8*hold(t,.41,.59,.76,.95));
          lift=2*leftLook-2*rightLook;
          l=r=1-.92*hold(t,.32,.37,.39,.45); break;
        }
        case "tilt":
          tilt=15*peak-6*recover; x=4*peak; y=-3*peak;
          lift=3*peak-2*recover; l=r=1-.9*hold(t,.51,.59,.61,.71); break;
      }
      eye(left,34+x,38+y,width,l); eye(right,65+x,38+y,width,r);
      eyebrow(34+x,28+y-3*raise,raise);
      if (!quiet.includes(kind)) mouth.style.transform='translate('+(x*.47)+'px,'+(y*.35)+'px) rotate('+slant+'deg) scale('+curve+','+height+')'+
        (rest ? ' scale('+(1-.35*rest)+','+(1-.45*rest)+') rotate('+(-9*rest)+'deg)' : '');
      // Non-scaling stroke keeps even a flattened smile legible.
      if (height!==1) mouth.setAttribute("vector-effect","non-scaling-stroke");
      pose(lift,tilt,squash);
    }
    return draw;
  }

  // A single frame owner per portrait. App events can request ordinary reactions
  // through react(). Only an intentional gesture can enter the private path.
  function mount(host, {ready, privateReady=()=>false, verify, settled=()=>{}, gallery=false}) {
    const svg=host.querySelector("svg");
    let animation, frame=0, generation=0, last="", taps=[], pending=false;
    let previousIdle="", glance=1, yawnAfter=0;
    const running=()=>!!animation || pending;
    function stop() {
      generation++; pending=false;
      cancelAnimationFrame(frame);
      if (animation) animation.surface.replaceWith(svg);
      animation=null;
      delete host.dataset.reaction;
    }
    function reset() { stop(); taps=[] }
    function start(kind,ambient=false) {
      const special=kind==="cheeky";
      if (!ready(kind) || special&&!privateReady()) return false;
      last=kind; host.dataset.reaction=kind;
      // Keep a pristine rest pose, including any future artwork attributes.
      const surface=svg.cloneNode(true);
      const direction=ambient && kind==="look" ? glance : 1;
      if (ambient && kind==="look") glance*=-1;
      if (kind==="sleepy") yawnAfter=performance.now()+75000;
      animation={surface,ambient,draw:expression(surface,kind,!!svg.closest('[data-pose="input"]'),direction)};
      animation.draw(0);
      svg.replaceWith(surface);
      const begin=performance.now(), duration=library[kind][1];
      function emoteFrame(now) {
        const ms=Math.max(0,now-begin);
        if (ms>=duration || !ready(kind) || special&&!privateReady()) {
          stop(); settled(kind); return;
        }
        animation.draw(ms);
        frame=requestAnimationFrame(emoteFrame);
      }
      frame=requestAnimationFrame(emoteFrame);
      return true;
    }
    function react(kind) {
      if (running() || kind===last || !ordinary.includes(kind)) return false;
      return start(kind);
    }
    async function requestPrivate() {
      reset();
      const ticket=generation;
      pending=true;
      // Never play a delayed surprise after a slow or failed auth check.
      let timeout;
      const allowed=await Promise.race([verify().catch(()=>false),
        new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),2500)})]);
      clearTimeout(timeout);
      if (ticket!==generation) return;
      pending=false;
      if (allowed===true && start("cheeky")) return;
      if (!gallery && ready() && react(choose(ordinary,last))) return;
      settled();
    }
    function tap(event) {
      if (gallery || !event.isTrusted || !ready() || pending || host.dataset.reaction==="cheeky") return;
      // Taps take priority over a passing glance. Keep the five-tap count.
      if (animation?.ambient) stop();
      const now=performance.now();
      const eligible=privateReady();
      taps=eligible ? [...taps.filter(at=>now-at<=1350),now] : [];
      const rapid=taps.length===5;
      if (rapid) taps=[];
      if (last!=="cheeky" && eligible && (rapid || !running() && Math.random()<.05)) {
        void requestPrivate(); return;
      }
      if (!running()) react(choose(ordinary,last));
    }
    function preview(kind,event) {
      if (!gallery || !event.isTrusted || !ready() || !Object.hasOwn(library,kind)) return;
      reset();
      if (kind==="cheeky") { if (privateReady()) void requestPrivate() }
      else start(kind);
    }
    return {running, reset, clear(){reset(); last=previousIdle=""; glance=1; yawnAfter=0}, react, tap, preview,
      attentive(ambient=false){
        if (!ambient && animation?.ambient) stop();
        return !running() && start(last==="look"?"blink":"look",ambient);
      },
      idle(first){
        if (running()) return false;
        const pool=idle.filter(k=>k!==previousIdle && (k!=="sleepy" || performance.now()>=yawnAfter));
        const kind=first ? (last==="look" ? "tilt" : "look") : choose(pool,last);
        const previous=last;
        if (!start(kind,true)) return false;
        previousIdle=previous;
        return true;
      }};
  }
  return Object.freeze({mount, labels:Object.freeze(Object.fromEntries(
    Object.entries(library).map(([key,[label]])=>[key,label])))});
})();
