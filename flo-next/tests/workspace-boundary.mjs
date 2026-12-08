import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const read=path=>readFile(new URL(path,import.meta.url),"utf8");
const html=await read("../../flo-preview/index.html");
assert.doesNotMatch(html,/<iframe\b|legacyFrame|openFloTab\(|smogvhihlxcdnmhbttqx/i);
assert.match(html,/frame-src 'none'/);
for(const tab of ["today","schedule","studio","payroll","ask"])assert.match(html,new RegExp('data-flo-tab="'+tab+'"'));
for(const home of ["app","flo-next"]){
 const launch=await read("../../"+home+"/full.html");
 assert.match(launch,/src="\.\.\/flo-preview\/\?build=/);
}
const payroll=await read("../../flo-preview/payroll.js");
assert.doesNotMatch(payroll,/fetch\(|XMLHttpRequest|localStorage|sessionStorage|FLO_BUILD/);
console.log("Preview isolation and both installed launch routes passed.");
