import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const read=path=>readFile(new URL(path,import.meta.url),"utf8");
const html=await read("../../flo-preview/index.html");
assert.doesNotMatch(html,/<iframe\b|legacyFrame|openFloTab\(/i);
assert.match(html,/frame-src 'none'/);
for(const tab of ["today","schedule","studio","payroll","ask"])assert.match(html,new RegExp('data-flo-tab="'+tab+'"'));
assert.equal(await read("../../flo-next/index.html"),html,"Installed Flo Next must ship the same five-tab app");
const mediaScript = html.match(/<script src="\.\/chat-media\.js\?v=([^"]+)"><\/script>/);
assert.ok(mediaScript, "Installed pages must version the media module");
assert.equal(await read("../../flo-next/chat-media.js"), await read("../../flo-preview/chat-media.js"), "Both entry points must ship the same media controls");
assert.doesNotMatch(await read("../../flo-next/full.html"),/<iframe/i);
assert.match(await read("../../flo-next/full.html"),/location.replace/);
assert.match(await read("../../app/full.html"),/src="\.\.\/flo-preview\//);
const payroll=await read("../../flo-preview/payroll.js");
assert.doesNotMatch(payroll,/fetch\(|XMLHttpRequest|localStorage|sessionStorage|FLO_BUILD/);
console.log("Preview isolation and both installed launch routes passed.");

assert.doesNotMatch(html,/smogvhihlxcdnmhbttqx\.supabase\.co(?!\/auth\/v1\/token)/);
