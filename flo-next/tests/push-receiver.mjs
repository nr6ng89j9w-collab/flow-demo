import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../sw.js",import.meta.url),"utf8");
async function testPush(source,URLImpl){
 const checks=[],events={},notifications=[],opened=[],focused=[],messages=[];
 let windows=[];
 const scope="https://nr6ng89j9w-collab.github.io/flow-demo/flo-next/";
 const self={registration:{scope,showNotification:async(title,options)=>notifications.push({title,options})},clients:{matchAll:async()=>windows,openWindow:async u=>opened.push(u),claim:async()=>{}},skipWaiting:async()=>{},addEventListener:(n,f)=>events[n]=f};
 new Function("self","URL",source)(self,URLImpl);
 const check=(ok,name)=>{if(!ok)throw Error(name);checks.push(name)};
 async function fire(n,attrs){let work;events[n]({...attrs,waitUntil:p=>{work=p}});await work;}
 const id="12345678-1234-4234-8234-123456789abc";
 await fire("push",{data:{json:()=>({type:"reminder",id,body:"Private text",url:"https://example.com"})}});
 check(notifications[0].options.tag==="flo-next-reminder-"+id,"Stable tag per reminder");
 check(!JSON.stringify(notifications[0]).includes("Private text")&&!JSON.stringify(notifications[0]).includes("example.com"),"Private text and arbitrary routes never displayed");
 await fire("push",{data:{json:()=>{throw Error("bad payload")}}});
 check(notifications.length===2&&notifications[1].options.body.length>0,"Malformed push still displays a generic notice");
 await fire("push",{data:{json:()=>({type:"test"})}});
 check(notifications[2].options.tag==="flo-next-test","Test notification supported");
 windows=[{url:"https://nr6ng89j9w-collab.github.io/flow-demo/app/",focus:async()=>focused.push("original"),postMessage:m=>messages.push(m)}];
 let closed=false;await fire("notificationclick",{notification:{close:()=>closed=true,data:{type:"reminder",id,url:"https://example.com"}}});
 check(closed&&opened[0]===scope&&focused.length===0,"Never focuses the original Flo app");
 windows.push({url:scope+"?v=9.2",focus:async()=>focused.push("next"),postMessage:m=>messages.push(m)});
 await fire("notificationclick",{notification:{close:()=>{},data:{type:"reminder",id}}});
 check(focused.join()==="next"&&messages[0].reminderId===id&&opened.length===1,"Existing Flo Next window receives only opaque reminder reference");
 await fire("notificationclick",{notification:{close:()=>{},data:{type:"reminder",id:"not-a-uuid",url:"https://example.com"}}});
 check(!Object.hasOwn(messages[1],"reminderId")&&!Object.hasOwn(messages[1],"url"),"Invalid IDs and routes stripped");
 self.registration.scope="https://nr6ng89j9w-collab.github.io/flow-demo/app/";
 await fire("notificationclick",{notification:{close:()=>{},data:{type:"review"}}});
 check(focused.length===2&&opened.length===1,"Wrong registration scope fails closed");
 return checks;
}
const checks=await testPush(source,URL);for(const c of checks)console.log("PASS "+c);console.log(checks.length+" push-receiver checks passed");
