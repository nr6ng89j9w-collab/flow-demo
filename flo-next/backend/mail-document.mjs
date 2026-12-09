// Keep document destinations and signed URLs out of chat and durable history.
const schoolHosts = new Set(["westminsterschool.org", "www.westminsterschool.org"]);
function schoolDocument(raw) {
  try {
    const url = new URL(raw.replaceAll("&amp;", "&"));
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !schoolHosts.has(url.hostname) || !url.pathname.toLowerCase().endsWith(".pdf")) return null;
    url.hash = "";
    return url;
  } catch { return null; }
}

export function findDocuments(body) {
  const links = new Map();
  for (const match of body.matchAll(/https:\/\/[^\s<>"']+(?=[\s<>"']|$)/gi)) {
    const url = schoolDocument(match[0].replace(/[).,;]+$/, ""));
    if (!url) continue;
    const label = decodeURIComponentSafe(url.pathname.split("/").pop()).replace(/[_-]+/g, " ").slice(0,90);
    links.set(url.href, {url:url.href,label});
    if (links.size === 4) break;
  }
  return [...links.values()];
}
function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}
export async function documentId(messageKey,url) {
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(messageKey+"\n"+url));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
}

export async function readDocument(raw, extract, request=fetch) {
  const url = schoolDocument(raw);
  if (!url) throw Error("unsupported_document");
  const timeout = AbortSignal.timeout(12000);
  let target = url;
  for (let i=0;i<4;i++) {
    const response = await request(target,{redirect:"manual",credentials:"omit",signal:timeout});
    if ([301,302,303,307,308].includes(response.status)) {
      const next = response.headers.get("location");
      await response.body?.cancel();
      if (!next) break;
      const redirected = schoolDocument(new URL(next,target).href);
      if (!redirected) break;
      target = redirected;
      continue;
    }
    const limit = 2*1024*1024;
    if (!response.ok || !response.body || Number(response.headers.get("content-length"))>limit) {
      await response.body?.cancel(); break;
    }
    const reader = response.body.getReader(), chunks=[];
    let size=0;
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      size+=value.length;
      if (size>limit) { await reader.cancel(); throw Error("document_too_large"); }
      chunks.push(value);
    }
    const bytes=new Uint8Array(size);
    let offset=0;
    for(const chunk of chunks){ bytes.set(chunk,offset);offset+=chunk.length; }
    if(new TextDecoder().decode(bytes.subarray(0,5))!=="%PDF-")break;
    const text=await extract(bytes);
    if(typeof text!=="string"||!text.trim()||text.length>14000)throw Error("document_unreadable");
    return text.trim();
  }
  throw Error("document_unavailable");
}
