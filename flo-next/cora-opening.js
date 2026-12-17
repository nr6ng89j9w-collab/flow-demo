// The cover never owns a session or chooses a destination.
(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const cover = byId("welcomeFlo"), title = cover.querySelector("h1");
  const face = byId("welcomeFace").querySelector("svg"), tagline = cover.querySelector("p");
  const skip = byId("skipOpening"), replay = byId("replayOpening"), app = document.querySelector("main");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bounceEnd = 3040, hold = 500, fadeStart = bounceEnd + hold;
  const duration = fadeStart + 160;
  if (!face) return;

  // Arima Madurai Bold, from fonts/arima-700.ttf, in 1000-unit ems, y down.
  // Contours start with x,y, followed by quadratic control/end pairs. Matched
  // stem, bowl and terminal landmarks have the same indices in both cases.
  // Split curves retain the original outline. The R counter closes into its arm.
  const outlines = [
    [
      [[327,13,197,13,125,-81,53,-175,53,-348,53,-520,128,-615,202,-709,335,-709,389,-709,438,-695,487,-681,518,-656,548,-631,548,-598,548,-571,524,-553,500,-534,459,-535,443,-667,336,-667,175,-667,175,-348,175,-29,333,-29,388,-29,425,-67,462,-104,474,-177,479,-178,491,-178,522,-178,544,-164,566,-149,566,-121,566,-82,532,-51,498,-20,443,-4,388,13,327,13]]
    ],
    [
      [[329,13,193,13,123,-78,53,-168,53,-348,53,-528,123,-619,193,-709,329,-709,465,-709,536,-619,606,-528,606,-348,606,-168,536,-78,465,13,329,13],
       [277,13,164,13,102,-58,39,-129,39,-256,39,-384,102,-455,165,-526,277,-526,390,-526,453,-455,516,-384,516,-256,516,-129,453,-58,390,13,277,13]],
      [[329,-29,408,-29,446,-106,484,-182,484,-348,484,-513,446,-590,408,-667,329,-667,251,-667,213,-590,175,-513,175,-348,175,-183,213,-106,251,-29,329,-29],
       [277,-28,337,-28,368,-86,398,-144,398,-256,398,-369,368,-427,337,-485,277,-485,217,-485,187,-427,156,-369,156,-256,156,-144,187,-86,217,-28,277,-28]]
    ],
    [
      [[594,-84,602,-67,602,-52,602,-21,579,-5,555,12,530,12,496,12,475,-3,453,-17,438,-43,423,-68,405,-114,387,-162,368,-210,355,-243,344,-262,332,-281,311,-294,289,-307,253,-307,227,-307,201,-308,201,-262,201,-216,201,-171,201,-125,201,-52,217,-12,203,1,187,7,172,13,154,13,125,13,108,-3,90,-18,90,-45,90,-304,90,-564,90,-577,89,-593,88,-608,86,-625,84,-641,81,-656,78,-670,73,-683,87,-689,104,-694,122,-699,143,-702,164,-706,189,-707,214,-709,242,-709,387,-709,459,-666,495,-644,512,-608,530,-573,530,-524,530,-451,488,-401,446,-351,373,-332,408,-323,430,-301,452,-278,471,-241,494,-188,516,-136,529,-103,542,-89,554,-74,568,-73,584,-73,594,-84],
       [360,-333,356,-333,353,-333,349,-333,346,-334,339,-335,333,-337,328,-339,323,-342,319,-345,315,-349,326,-367,330,-382,334,-396,334,-415,334,-472,284,-472,244,-472,220,-414,208,-384,201,-340,195,-296,195,-238,195,-219,195,-200,195,-111,198,-78,201,-44,213,-14,203,-5,187,2,171,9,150,10,123,10,105,-7,86,-24,86,-53,86,-222,86,-391,86,-418,80,-431,73,-443,59,-443,40,-443,33,-429,20,-448,20,-467,20,-493,39,-510,58,-526,92,-526,133,-526,157,-498,181,-470,182,-415,201,-471,234,-499,267,-526,314,-526,369,-526,403,-497,420,-482,429,-462,437,-442,437,-417,437,-407,436,-399,434,-390,432,-383,429,-375,425,-368,421,-362,415,-356,404,-344,390,-339,377,-333,360,-333]],
      [[201,-350,218,-349,258,-349,328,-351,369,-397,409,-443,409,-516,409,-667,250,-667,213,-667,201,-666,201,-508,201,-350],
       [278,-485,278,-485,278,-485,278,-485,278,-485,278,-485,278,-485,278,-485,278,-485,278,-485,278,-485,278,-485,278,-485]]
    ],
    [
      [[576,-69,588,-32,605,-13,582,12,540,12,513,12,495,1,477,-10,472,-31,447,-121,421,-211,361,-211,301,-211,240,-211,180,-211,160,-139,140,-67,134,-41,134,-27,134,-9,142,1,113,12,82,12,50,12,35,2,20,-9,20,-33,20,-45,23,-61,26,-76,32,-94,76,-224,120,-355,128,-377,135,-400,137,-406,139,-413,142,-419,144,-426,146,-432,148,-439,150,-445,153,-451,155,-458,157,-464,159,-471,161,-477,163,-484,166,-490,168,-497,170,-503,181,-535,191,-566,202,-598,213,-630,223,-661,234,-693,279,-710,327,-710,379,-710,389,-672,445,-493,500,-314,529,-220,558,-127,561,-117,564,-108,567,-98,570,-88,573,-79,576,-69],
       [539,-89,551,-73,551,-52,551,-26,528,-8,505,10,469,10,420,10,395,-24,370,-57,369,-132,339,-67,287,-28,235,11,168,11,154,11,140,9,127,7,116,3,104,-1,94,-7,84,-13,75,-21,57,-36,48,-58,39,-79,39,-106,39,-169,87,-210,135,-251,210,-272,285,-293,363,-291,363,-303,363,-316,363,-403,339,-444,315,-485,259,-485,221,-485,198,-467,174,-449,174,-408,174,-385,183,-365,192,-345,213,-335,203,-324,187,-319,170,-313,152,-313,112,-313,88,-340,63,-366,63,-404,63,-463,117,-495,171,-526,266,-526,374,-526,425,-475,475,-423,475,-310,475,-218,475,-126,475,-73,509,-73,517,-73,526,-77,534,-81,539,-89]],
      [[403,-273,377,-365,351,-457,324,-549,298,-641,285,-595,273,-549,260,-503,248,-457,222,-365,197,-273,223,-273,249,-273,274,-273,300,-273,326,-273,352,-273,377,-273,403,-273],
       [343,-159,366,-203,366,-253,331,-255,295,-250,259,-244,233,-232,198,-217,179,-192,159,-166,159,-132,159,-102,174,-82,188,-62,218,-62,251,-62,286,-89,320,-115,343,-159]]
    ]
  ];
  const mix = (a,b,u) => a + (b-a)*u;
  function ease(t,a,b) {
    const u = Math.max(0,Math.min(1,(t-a)/(b-a)));
    return u*u*(3-2*u);
  }
  function curve(a,b,c,d,u) {
    const v = 1-u;
    return v*v*v*a + 3*u*v*(v*b + u*c) + u*u*u*d;
  }
  function outline(glyph,u) {
    return glyph.map(([from,to],loop) => {
      // Close the R counter before the stem forks. Drop the A counter ahead
      // of the upper terminal so its left edge stays inside the moving bowl.
      const arch = glyph===outlines[3] ? Math.sin(Math.PI*u) : 0;
      const amount = loop && glyph===outlines[2] ? 1-(1-u)**2 :
        loop ? u+.12*arch : u;
      const p = !to || !u ? from : u===1 ? to : from.map((n,i)=>Math.round(mix(n,to[i],amount)));
      if (arch && u<1 && !loop) {
        // Keep the crossbar above the counter while it curls into the bowl.
        for (let i=56;i<=76;i+=2) {
          const bow = arch*Math.sin(Math.PI*(i-56)/20);
          p[i]-=Math.round(51*bow);
          p[i+1]-=Math.round(46*bow);
        }
      }
      return "M"+p[0]+" "+p[1]+"Q"+p.slice(2).join(" ")+"Z";
    }).join("");
  }
  function vector(parent,tag,attrs={}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg",tag);
    for (const [key,value] of Object.entries(attrs)) element.setAttribute(key,value);
    parent.append(element);
    return element;
  }

  function lettering() {
    const stage = vector(title,"svg",{class:"letterStage","aria-hidden":"true",fill:"white"});
    const group = vector(stage,"g");
    // “Collective Operations” / “and Resource Assistant”. Advances include spaces.
    const origins = [-4798,-193,-3317,1121];
    const widths = [608,659,615,611], finalWidths = [608,555,457,559];
    const ends = [-1009.5,-441.5,73.5,490.5]; // original -.04em tracking
    const initials = outlines.map((glyph,i)=>vector(group,"path",{d:outline(glyph,0),"fill-rule":"evenodd"}));
    const previous = [0,0,0,0];
    const fragments = ["ollective","perations","esource","ssistant","and"].map((part,i)=>{
      const node = vector(group,"text",{"text-anchor":i===4?"end":"start"});
      node.textContent = part;
      return node;
    });
    const marker = document.createElement("span");
    marker.style.cssText = "display:inline-block;width:0;height:0";
    title.append(marker);
    let size,em,baseline;
    function layout() {
      em = parseFloat(getComputedStyle(title).fontSize);
      size = Math.min(29,cover.clientWidth*.073);
      baseline = marker.getBoundingClientRect().top-stage.getBoundingClientRect().top;
    }
    layout();
    let last = -1;
    function draw(t,force=false) {
      if (!force && ((t<1200 && last>=0) || (t>=2680 && last>=2680))) return;
      last = t;
      const settle = 1 + .021*(ease(t,2330,2460)-ease(t,2460,2680));
      group.setAttribute("transform","translate(0 "+(baseline-em*.35*(1-settle))+") scale("+settle+")");
      const top = -1.1*size, bottom = .23*size;
      fragments.forEach((node,i)=>{
        const at = i===4 ? 2 : i;
        const retract = ease(t,1200+at*20,1520+at*20);
        const x = (origins[at]+(i===4?-216:widths[at]))*size/1000;
        node.setAttribute("opacity",.78*(1-retract));
        node.setAttribute("transform","translate("+x+" "+(at<2?top:bottom)+") scale("+size/1000*(1-retract*.25)+" "+size/1000+")");
      });
      // The lower R sweeps under the O before the two rise onto one baseline.
      const u = ease(t,1350,2400);
      initials.forEach((node,i)=>{
        const v = ease(t,1340+35*i,2295+35*i);
        const change = i===0 ? 0 : ease(t,1660+i*65,2120+i*65);
        const scale = mix(size,em,ease(t,1480+38*i,2310+30*i));
        const x0 = size*(origins[i]+widths[i]/2)/1000, y0 = (i<2?top:bottom)-.348*size;
        const x1 = em*(ends[i]+finalWidths[i]/2)/1000, y1 = -em*(i===0?.348:.256);
        let x,y;
        switch (i) {
          case 0: x=curve(x0,x0+6,x1-35,x1,u); y=curve(y0,y0-2,y1+5,y1,v); break;
          case 1: x=curve(x0,x0-22,x1-17,x1,u); y=curve(y0,y0-10,y1-29,y1,u); break;
          case 2: x=curve(x0,mix(x0,x1,.46),x1+6,x1,u); y=curve(y0,11,13,y1,u); break;
          case 3: x=curve(x0,x0+19,x1+14,x1,v); y=curve(y0,3,y1+9,y1,v); break;
        }
        const shiftX = mix(widths[i],finalWidths[i],change)/2;
        const shiftY = mix(348,256,change);
        node.setAttribute("transform","translate("+x+" "+y+") scale("+scale/1000+") translate("+(-shiftX)+" "+shiftY+")");
        if (change!==previous[i]) {
          node.setAttribute("d",outline(outlines[i],change));
          previous[i]=change;
        }
      });
    }
    return {draw,layout,remove(){stage.remove();marker.remove()}};
  }

  function expression() {
    const eyes=face.querySelector(".coraEyes"), dots=eyes.querySelectorAll("circle");
    const smile=face.querySelector(".mouth"), oh=face.querySelector(".oh");
    const wink=vector(face,"path",{fill:"none","stroke-width":2.3,"stroke-linecap":"round",d:"M60 39 Q65 34 70 38"});
    function draw(t) {
      const pulse = (a,b,c,d) => ease(t,a,b)-ease(t,c,d);
      const glance = ease(t,20,240)-ease(t,2160,2510);
      const dx = -4.8*glance+9.5*ease(t,460,860)-8.5*ease(t,1260,1570)
        +7.5*ease(t,1580,2010)-8.5*ease(t,2050,2480);
      const blink = pulse(920,996,1014,1110), wide = pulse(1500,1760,2100,2340);
      const surprised = pulse(1570,1790,2120,2390);
      const winked = pulse(2490,2580,2690,2810);
      const hop = pulse(2630,2800,2810,bounceEnd);
      face.style.transform = "translateY("+(-4*hop)+"px) rotate("+(-3*winked)+"deg)";
      eyes.setAttribute("transform","translate("+dx+" "+(-5.6*glance+1.4*wide)+")");
      dots.forEach((dot,i)=>{
        const x=i?65:34, width=1+.22*wide;
        const height=width*(1-.93*blink)*(i?1-.97*winked:1);
        dot.setAttribute("transform","translate("+x+" 38) scale("+width+" "+height+") translate("+(-x)+" -38)");
      });
      dots[1].style.opacity=1-winked;
      wink.style.opacity=winked;
      smile.style.transform="scale("+(1-.69*surprised)+","+(1-.62*surprised)+")";
      smile.style.opacity=1-ease(surprised,.58,.91);
      oh.style.opacity=ease(surprised,.64,1);
      tagline.style.opacity=ease(t,2440,2950);
    }
    return {draw,remove(){
      wink.remove();
      for (const el of [eyes,...dots]) el.removeAttribute("transform");
      for (const el of [face,dots[1],smile,oh,tagline]) el.removeAttribute("style");
    }};
  }

  let running = null;
  function play(manual=false) {
    if (running || reduced.matches || document.hidden) return;
    running = finish;
    let type, portrait, start, frame, timer, dirty=false;
    const wasInert = app.inert;
    const resized = () => {dirty=true};
    const key = e => {if (e.key==="Escape") finish()};
    function finish() {
      if (running!==finish) return;
      running=null;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      removeEventListener("resize",resized);
      removeEventListener("keydown",key);
      removeEventListener("pagehide",finish);
      document.removeEventListener("visibilitychange",finish);
      reduced.removeEventListener("change",finish);
      skip.onclick=null;
      skip.hidden=true;
      cover.hidden=!cover.hasAttribute("data-loading");
      cover.removeAttribute("data-opening");
      cover.removeAttribute("data-revealing");
      cover.style.removeProperty("opacity");
      app.inert=wasInert;
      type?.remove();
      portrait?.remove();
      if (manual) replay.focus({preventScroll:true});
    }
    function openingTick(now) {
      if (running!==finish) return;
      start ??= now;
      const t=now-start;
      if (t>=duration) return finish();
      try {
        if (dirty) type.layout();
        type.draw(t,dirty);
        dirty=false;
        portrait.draw(t);
        if (t>fadeStart && !cover.hasAttribute("data-loading")) {
          if (!cover.hasAttribute("data-revealing")) {
            cover.setAttribute("data-revealing","");
            app.inert=wasInert;
          }
          cover.style.opacity=1-ease(t,fadeStart,duration);
        }
        frame=requestAnimationFrame(openingTick);
      } catch { finish() }
    }
    try {
      cover.hidden=false;
      cover.setAttribute("data-opening","");
      app.inert=true;
      skip.hidden=false;
      skip.onclick=finish;
      addEventListener("resize",resized);
      addEventListener("keydown",key);
      addEventListener("pagehide",finish);
      document.addEventListener("visibilitychange",finish);
      reduced.addEventListener("change",finish);
      portrait=expression();
      type=lettering();
      type.draw(0);
      portrait.draw(0);
      if (manual) skip.focus({preventScroll:true});
      const ready=()=>{if (running===finish && !frame) { dirty=true;frame=requestAnimationFrame(openingTick) }};
      // Preloaded local font. Never hold authentication or wait on the network.
      document.fonts.load('700 28px "Arima Madurai"').then(ready,finish);
      timer=setTimeout(ready,170);
    } catch { finish() }
  }
  if (document.currentScript?.hasAttribute("data-preview") ||
      ["localhost","127.0.0.1","[::1]"].includes(location.hostname) || location.protocol==="file:" ||
      location.pathname.includes("/flo-preview/")) {
    byId("openingDeveloper").hidden=false;
    const sync=()=>{replay.disabled=reduced.matches;byId("motionOff").hidden=!reduced.matches};
    reduced.addEventListener("change",sync);
    sync();
    replay.onclick=()=>play(true);
  }
  // One automatic start per new document. No pageshow, login or tab-change starts.
  const url=new URL(location.href);
  if (performance.getEntriesByType("navigation")[0]?.type!=="back_forward" &&
      !["code","error","open","reminder","setup","refresh"].some(key=>url.searchParams.has(key))) play();
})();
