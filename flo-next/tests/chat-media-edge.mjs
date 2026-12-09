import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createMediaHandler} from "../backend/chat-media-handler.mjs";

const owner=crypto.randomUUID(),turn=crypto.randomUUID(),id=crypto.randomUUID();
const origin="https://flo.example",file=await readFile(new URL("./fixtures/sample-flyer.png",import.meta.url));
let saved=null,sealed=false;
const handler=createMediaHandler({origin,authorize:async token=>token==="signed-in"?owner:null,store:{
  async call(account,t,action,args){
    assert.equal(account,owner);assert.equal(t,turn);
    if(action==="put"){
      if(sealed)throw Error("media_sealed");
      if(saved)assert.deepEqual(args,saved);
      saved=args;
      return {id,name:args.name,mime:args.mime,size:file.length};
    }
    if(action==="read"&&args.id===id&&saved)return saved;
    throw Error("media_missing");
  }
}});
function upload(content=file,mime="image/png",token="signed-in"){
  const form=new FormData();form.set("id",id);form.set("turnId",turn);
  form.set("file",new Blob([content],{type:mime}),"flyer.png");
  return handler(new Request(origin,{method:"POST",body:form,headers:{Authorization:"Bearer "+token,Origin:origin}}));
}
assert.equal((await upload(file,"image/png","expired")).status,401);assert.equal(saved,null);
assert.equal((await upload(Buffer.from("plain text"))).status,415);assert.equal(saved,null);
assert.equal((await upload()).status,201);assert.equal((await upload()).status,201);
assert.deepEqual(Buffer.from(saved.base64,"base64"),file);
sealed=true;assert.equal((await upload()).status,200);
assert.equal((await upload(Buffer.concat([file,Buffer.from("different")]))).status,409);
const read=await handler(new Request(origin,{method:"POST",headers:{Authorization:"Bearer signed-in","Content-Type":"application/json"},body:JSON.stringify({action:"read",turnId:turn,id})}));
assert.equal(read.status,200);assert.deepEqual(Buffer.from(await read.arrayBuffer()),file);
console.log("PASS authorized multipart admission, actual bytes, same-content retries before/after turn admission, changed file rejection and private byte read");
