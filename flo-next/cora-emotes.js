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
  const idle = ["blink", "blink", "blink", "look", "thinking", "sleepy"];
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
  const cheeks = "M-24 -5 C-47 -11 -68 5 -68 26 C-68 58 -26 72 0 48 "+
    "C26 72 68 58 68 26 C68 5 47 -11 24 -5 M0 48 C4 41 5 28 0 19";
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

  function expression(svg, kind, inputPose) {
    const eyes = svg.querySelector(".coraEyes"), [left,right] = eyes.children;
    const mouth = svg.querySelector(".mouth"), oh = svg.querySelector(".oh");
    const rings = svg.querySelectorAll(":scope > circle:not(.oh)");
    const brow = path("M-7 2 Q0 -4 7 1");
    const lid = path("M-5 1 Q0 -3 5 1",{opacity:0});
    svg.append(brow);
    let back,highlight;
    if (kind==="cheeky") {
      back=document.createElementNS(svg.namespaceURI,"g");
      highlight=path(gloss,{class:"cheekGloss",fill:"white",stroke:"none"});
      back.append(path(cheeks,{fill:svg.getAttribute("fill")}),highlight);
      svg.append(back);
    }
    svg.append(lid);
    const winkAt = (x,y,amount) => {
      lid.setAttribute("transform",'translate('+x+' '+y+')');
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
    function turn(ms) {
      const glance = hold(ms,0,180,405,680);
      const peek = hold(ms,1120,1400,2090,2290);
      const wink = hold(ms,1860,1960,2030,2140);
      const wiggle = Math.max(0,Math.min(1,(ms-1350)/560));
      const sway = Math.sin(4*pi*wiggle) * hold(wiggle,0,.16,.84,1);
      const yaw = pi * hold(ms,370,1050,2210,2780) - .43*peek;
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      winkAt(82,35,wink);
      // As the front rolls out of view, foreshorten each dot according to
      // its depth. One eye peeks back round the edge for the last wink.
      for (const el of [left,right]) {
        const x = (el===left ? -16 : 15) + 6*glance, y = -12 - 2*glance;
        const z = Math.sqrt(46**2-x*x-y*y), depth = z*cos - x*sin;
        if (peek && el===right) {
          eye(el,93-11*peek,40-5*peek,.86*peek,(1-wink)*peek);
        } else {
          eye(el,50+x*cos+z*sin,50+y,Math.max(0,depth/z),ease(depth,0,6)*(1-.25*glance));
        }
      }
      eyebrow(peek ? 78 : 39, peek ? 25 : 27-3*glance, glance*(1-ease(ms,335,420))+peek*(1-wink));
      const grin = glance ? arc(3*glance,7*glance,36-8*glance,36-14*glance,60) : smile;
      mouth.setAttribute("d",project(grin,sin,cos));
      // Unfold from the receding edge, settle past the rim, then tuck away.
      // The face stays fixed while the two cheeks swing as a single shape.
      const reveal=hold(ms,660,1000,2250,2540);
      const pop=hold(ms,830,968,985,1140);
      const cx=50-31*sin+7*sway, cy=68+8*reveal-1.8*sway*sway;
      const w=reveal*(1+.045*pop-.035*peek+.025*sway*sway);
      const h=Math.sqrt(reveal)*(1+.02*pop-.025*sway*sway);
      // Tuck the lower rim out of sight behind the crease during the wiggle.
      for(const ring of rings)ring.setAttribute("transform","scale(1 "+(1-.056*reveal)+")");
      back.setAttribute("transform",'translate('+cx+' '+cy+') rotate('+(4*sway)+') scale('+w+' '+h+') translate(0 -26)');
      // Keep the reflection on the viewer's left as it slides against the turn.
      const x=-34+3*peek-2.6*sway, y=2.8-sway;
      highlight.setAttribute("transform",'translate('+x+' '+y+')');
      highlight.setAttribute("opacity",hold(ms,810,995,2250,2440)*(.84-.15*sway));
    }
    function draw(ms) {
      const t=ms/library[kind][1], peak=hold(t,0,.24,.67,1);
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
          const wink=hold(t,.13,.29,.53,.78);
          l=1-wink; winkAt(34,38,wink); tilt=-6*peak; slant=-5*peak; break;
        }
        case "news": {
          const wide=hold(t,0,.16,.78,1);
          width=l=r=1+.25*wide; y=-2*wide;
          mouth.style.opacity=1-wide; oh.style.display="block"; oh.style.opacity=wide;
          lift=3*hold(t,.06,.2,.22,.42); break;
        }
        case "brow":
          raise=peak; y=-1.5*peak; r-=.25*peak; height-=.45*peak; slant=6*peak; break;
        case "side":
          x=8*hold(t,.08,.23,.78,.94); tilt=-5*peak; raise=peak;
          l-=.28*peak; r-=.65*peak; height-=.88*peak; curve-=.37*peak; slant=-8*peak; break;
        case "slow":
          l=r=1-.89*hold(t,.08,.37,.64,.98); height-=.94*peak; curve-=.42*peak; lift=-2*peak; break;
        case "thinking":
          x=5*peak; y=-6*peak; r-=.18*peak; curve-=.62*peak; height-=.8*peak; slant=-9*peak; break;
        case "bounce": {
          const up=hold(t,.12,.32,.34,.51)+.48*hold(t,.54,.67,.69,.82);
          lift=6*up; squash=.045*(hold(t,0,.08,.12,.22)+hold(t,.42,.5,.53,.62)+.5*hold(t,.77,.82,.85,1))-.025*up;
          l=r=1-.83*hold(t,.13,.27,.64,.84); y=2*peak; tilt=4*up; break;
        }
        case "smug":
          l=r=1-.6*peak; height-=.5*peak; curve-=.21*peak; slant=-14*peak; tilt=-4*peak; lift=2*peak; break;
        case "sleepy":
          l=r=1-.89*hold(t,.06,.38,.64,.98)+.27*hold(t,.42,.48,.51,.61);
          y=3*peak; tilt=4*peak; lift=-2*peak; height-=.5*peak; break;
        case "look":
          x=-5*hold(t,0,.15,.33,.49)+5*hold(t,.33,.5,.8,1); y=-2*peak;
          l=r=1-.92*hold(t,.33,.39,.4,.46); break;
        case "tilt":
          tilt=12*peak-2*hold(t,.71,.88,.89,1); x=2*peak; y=-2*peak; break;
      }
      eye(left,34+x,38+y,width,l); eye(right,65+x,38+y,width,r);
      eyebrow(34+x,28+y-3*raise,raise);
      mouth.style.transform='rotate('+slant+'deg) scale('+curve+','+height+')'+
        (rest ? ' scale('+(1-.35*rest)+','+(1-.45*rest)+') rotate('+(-9*rest)+'deg)' : '');
      // Non-scaling stroke keeps even a flattened smile legible.
      if (height!==1) mouth.setAttribute("vector-effect","non-scaling-stroke");
      svg.style.transform='translateY('+(-lift)+'px) rotate('+tilt+'deg) scale('+(1+squash)+','+(1-squash)+')';
    }
    return draw;
  }

  // A single frame owner per portrait. App events can request ordinary reactions
  // through react(). Only an intentional gesture can enter the private path.
  function mount(host, {ready, privateReady, verify, settled, gallery=false}) {
    const svg=host.querySelector("svg");
    let animation, frame=0, generation=0, last="", taps=[], pending=false;
    const running=()=>!!animation || pending;
    function stop() {
      generation++; pending=false;
      cancelAnimationFrame(frame);
      if (animation) animation.surface.replaceWith(svg);
      animation=null;
      delete host.dataset.reaction;
    }
    function reset() { stop(); taps=[] }
    function start(kind) {
      const special=kind==="cheeky";
      if (!ready(kind) || special&&!privateReady()) return false;
      last=kind; host.dataset.reaction=kind;
      // Keep a pristine rest pose, including any future artwork attributes.
      const surface=svg.cloneNode(true);
      animation={surface,draw:expression(surface,kind,!!svg.closest('[data-pose="input"]'))};
      animation.draw(0);
      svg.replaceWith(surface);
      const begin=performance.now(), duration=library[kind][1];
      function emoteFrame(now) {
        const ms=Math.max(0,now-begin);
        if (ms>=duration || !ready(kind) || special&&!privateReady()) {
          stop(); settled(); return;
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
    return {running, reset, clear(){reset(); last=""}, react, tap, preview,
      idle(){return react(choose(idle,last))}};
  }
  return Object.freeze({mount, labels:Object.freeze(Object.fromEntries(
    Object.entries(library).map(([key,[label]])=>[key,label])))});
})();
