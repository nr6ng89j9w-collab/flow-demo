function orgText(parent,tag,text,className){
 const node=document.createElement(tag);if(className)node.className=className;node.textContent=text;parent.append(node);return node;
}
function okcDay(offset=0){
 const p=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const day=p.find(x=>x.type==='year').value+'-'+p.find(x=>x.type==='month').value+'-'+p.find(x=>x.type==='day').value;
 return new Date(Date.parse(day+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
}
let payAllowed=false,payDev=false,paySeq=0,payBook=null,paySheetRows=null,payDraft=null,payApproved=false,payIsSample=false;
const payMoney=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
function payCents(value){
 const t=String(value??'').trim();if(!/^\$?(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(t))return null;
 const n=Number(t.replace(/[$,]/g,''));const c=Math.round(n*100);return Number.isSafeInteger(c)&&c>=0&&c<=99999999999?c:null;
}
function payCSV(text){
 if(text.length>8*1024*1024)throw Error('Report is too large.');
 const rows=[];let row=[],cell='',quoted=false,afterQuote=false;
 for(let i=0;i<text.length;i++){
  const ch=text[i];if(i===0&&ch==='\uFEFF')continue;
  if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;afterQuote=true;}}else cell+=ch;}
  else if(ch===','){row.push(cell);cell='';afterQuote=false;}
  else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';afterQuote=false;}
  else if(ch==='"'&&!cell&&!afterQuote){quoted=true;}
  else{if(afterQuote||ch==='"')throw Error('CSV quoting is invalid. Export again.');cell+=ch;}
  if(rows.length>20000||row.length>100||cell.length>100000)throw Error('Report exceeds import limits.');
 }
 if(quoted)throw Error('CSV ended inside a quoted field.');
 if(cell||row.length||afterQuote){row.push(cell);rows.push(row);}return rows;
}
function payZip(bytes){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);const u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
 if(bytes.length<22)throw Error('Invalid Excel file.');
 let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){end=i;break;}}
 if(end<0||u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))throw Error('Unsupported Excel archive.');
 const count=u16(end+10),offset=u32(end+16),length=u32(end+12);if(count>2000||offset+length>end)throw Error('Invalid Excel directory.');
 let p=offset;const entries=new Map(),dec=new TextDecoder('utf-8',{fatal:true});
 for(let i=0;i<count;i++){
  if(p+46>offset+length||u32(p)!==0x02014b50)throw Error('Invalid Excel archive.');
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),size=u32(p+24),n=u16(p+28),extra=u16(p+30),comment=u16(p+32),local=u32(p+42),next=p+46+n+extra+comment;
  if(next>offset+length||size>16*1024*1024||compressed>bytes.length||flags&1)throw Error('Unsupported Excel entry.');
  const name=dec.decode(bytes.subarray(p+46,p+46+n));if(entries.has(name))throw Error('Duplicate Excel entry.');
  entries.set(name,{method,crc,compressed,size,local});p=next;
 }
 const read=async(name,limit=8*1024*1024)=>{
  const e=entries.get(name);if(!e)throw Error('Excel report is missing required data.');
  if(e.size>limit||e.local+30>offset||u32(e.local)!==0x04034b50)throw Error('Excel entry exceeds import limits.');
  const start=e.local+30+u16(e.local+26)+u16(e.local+28);if(start+e.compressed>offset)throw Error('Invalid Excel entry size.');
  const data=bytes.subarray(start,start+e.compressed);let out;
  if(e.method===0)out=data;
  else if(e.method===8){
   let stream;try{stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));}catch{throw Error('This device cannot open Excel files. Export CSV instead.');}
   const reader=stream.getReader(),parts=[];let n=0;
   try{while(true){const part=await reader.read();if(part.done)break;n+=part.value.length;if(n>limit||n>e.size){await reader.cancel();throw Error('Excel entry is too large.');}parts.push(part.value);}}finally{reader.releaseLock();}
   out=new Uint8Array(n);let at=0;for(const part of parts){out.set(part,at);at+=part.length;}
  }else throw Error('Unsupported Excel compression.');
  if(out.length!==e.size)throw Error('Excel file is incomplete.');
  let crc=0xffffffff;for(const v of out){crc^=v;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}if(((crc^0xffffffff)>>>0)!==e.crc)throw Error('Excel file is damaged.');
  return dec.decode(out);
 };
 return {read,has:name=>entries.has(name)};
}
function payXML(text){
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('Unsupported Excel XML.');
 const x=new DOMParser().parseFromString(text,'application/xml');if(x.getElementsByTagNameNS('*','parsererror').length)throw Error('Excel report contains invalid XML.');return x;
}
const payElements=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
async function payXlsx(bytes){
 const zip=payZip(bytes),work=payXML(await zip.read('xl/workbook.xml')),rels=payXML(await zip.read('xl/_rels/workbook.xml.rels')),lookup=new Map();
 for(const rel of payElements(rels,'Relationship')){const target=rel.getAttribute('Target')||'';if(rel.getAttribute('TargetMode')==='External')continue;const path=target.startsWith('/')?target.slice(1):target.startsWith('xl/')?target:'xl/'+target.replace(/^\.\//,'');if(/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path))lookup.set(rel.getAttribute('Id'),path);}
 const sheets=payElements(work,'sheet').map(n=>({name:n.getAttribute('name')||'Sheet',path:lookup.get(n.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')||n.getAttribute('r:id'))})).filter(x=>x.path);
 if(!sheets.length||sheets.length>50)throw Error('No readable Excel summary sheets.');
 let shared=[];if(zip.has('xl/sharedStrings.xml')){const doc=payXML(await zip.read('xl/sharedStrings.xml',16*1024*1024));shared=payElements(doc,'si').map(n=>payElements(n,'t').map(t=>t.textContent).join(''));if(shared.length>250000)throw Error('Excel report exceeds import limits.');}
 return {sheets,load:async i=>{
  if(!sheets[i])throw Error('Choose a report sheet.');
  const doc=payXML(await zip.read(sheets[i].path,16*1024*1024)),rows=[];
  for(const row of payElements(doc,'row')){
   const index=Number(row.getAttribute('r'))-1;if(!Number.isInteger(index)||index<0||index>=20000)throw Error('Unsupported row number.');
   const cells=[];for(const c of payElements(row,'c')){
    const ref=/^([A-Z]+)\d+$/.exec(c.getAttribute('r')||'');if(!ref)throw Error('Invalid Excel cell.');
    let col=0;for(const char of ref[1])col=col*26+char.charCodeAt(0)-64;col--;if(col>=100)continue;
    const t=c.getAttribute('t'),v=payElements(c,'v')[0]?.textContent??'';
    if(t==='s'){const j=Number(v);if(!Number.isInteger(j)||j<0||j>=shared.length)throw Error('Invalid Excel text index.');cells[col]=shared[j];}
    else if(t==='inlineStr')cells[col]=payElements(c,'t').map(n=>n.textContent).join('');
    else if(t==='e'||t==='b'||(payElements(c,'f').length&&!v))cells[col]='[unavailable]';
    else cells[col]=v;
   }
   rows[index]=cells;
  }
  return rows;
 }};
}
function payReconcileRows(rows,header,nameCol,amountCol,expected){
 if(!Number.isInteger(header)||header<0||header>=rows.length||nameCol===amountCol||nameCol<0||amountCol<0||expected===null)throw Error('Choose the correct columns and enter the report total.');
 const payments=[],seen=new Set();let total=0,declared=null;
 for(let i=header+1;i<rows.length;i++){
  const row=rows[i]||[],name=String(row[nameCol]??'').trim(),amount=String(row[amountCol]??'').trim();
  if(!name&&!amount){if(row.some(v=>String(v??'').trim()))throw Error('Unexpected content on row '+(i+1)+'. Choose the instructor summary sheet.');continue;}
  const cents=payCents(amount);
  if(/^(grand total|total|overall total)$/i.test(name)){
   if(declared!==null||cents===null)throw Error('Invalid or repeated report total on row '+(i+1)+'.');
   declared=cents;continue;
  }
  if(declared!==null)throw Error('Unexpected row after the report total.');
  if(!name||name.length>120||/[\u0000-\u001f\u007f]/.test(name)||cents===null)throw Error('Check instructor or final pay on row '+(i+1)+'.');
  const key=name.normalize('NFKC').replace(/\s+/g,' ').toLowerCase();if(seen.has(key))throw Error('Repeated instructor on row '+(i+1)+'. Use one final total per instructor.');
  seen.add(key);if(cents>0){payments.push({name,cents});total+=cents;}
  if(seen.size>100||!Number.isSafeInteger(total))throw Error('Report exceeds payroll limits.');
 }
 if(!payments.length)throw Error('No positive instructor payments were found.');
 if(total!==expected||declared!==null&&declared!==total)throw Error('Totals do not reconcile. Imported '+payMoney(total)+'; report total '+payMoney(expected)+'.');
 return {payments,total,reported:expected};
}
function payValidDate(s){return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;}

function payHeaderKind(row){
 const labels=(row||[]).map(x=>String(x??'').trim().toLowerCase().replace(/[\s_-]+/g,' '));
 const names=['instructor','instructor name','staff name','staff member','team member','team member name','teacher','teacher name'];
 const amounts=['adjusted payout','adjusted total payout','final payout','final pay','total adjusted payout','adjusted compensation'];
 const ns=labels.flatMap((x,i)=>names.includes(x)?[i]:[]),ps=labels.flatMap((x,i)=>amounts.includes(x)?[i]:[]);
 if(ns.length!==1||ps.length!==1)return null;
 if(labels.some(x=>['class date','session date','start time','session start','class id','session id','class name','session name','appointment id','service date','class start time','unadjusted payout per session'].includes(x)))return null;
 return {nameCol:ns[0],amountCol:ps[0]};
}
function payAutoSummary(rows){
 const headers=[];
 for(let i=0;i<Math.min(50,rows.length);i++){const h=payHeaderKind(rows[i]);if(h)headers.push({...h,header:i});}
 if(headers.length!==1)return null;
 const h=headers[0];let sum=0,declared=null;
 const clean=rows.map(row=>row?Array.from(row):[]);
 for(let i=h.header+1;i<clean.length;i++){
  const row=clean[i],n=String(row[h.nameCol]??'').trim(),a=String(row[h.amountCol]??'').trim();
  if(!n&&!a)continue;
  const c=payCents(a);if(c===null)return null;
  if(/^(grand total|total|overall total)$/i.test(n)){if(declared!==null)return null;declared=c;}
  else {if(!n)return null;sum+=c;}
 }
 try{const result=payReconcileRows(clean,h.header,h.nameCol,h.amountCol,declared===null?sum:declared);return {...result,reported:declared,header:h.header};}catch{return null;}
}
function payDateToken(token){
 const t=String(token||'').trim();if(payValidDate(t))return t;
 const m=/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(t);
 if(!m)return null;const d=m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0');return payValidDate(d)?d:null;
}
function payExtractPeriod(rows,header){
 const found=new Set(),pattern=/(\d{4}-\d{2}-\d{2}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4})\s*(?:to|through|–|—|-)\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/i;
 for(const row of rows.slice(0,header)){
  const text=(row||[]).map(x=>String(x??'')).join(' ');
  const m=pattern.exec(text);if(!m)continue;
  const a=payDateToken(m[1]),b=payDateToken(m[2]);if(a&&b&&a<=b)found.add(a+'|'+b);
 }
 if(found.size!==1)return {start:'',end:''};const [start,end]=[...found][0].split('|');return {start,end};
}

function payArketaHeader(rows,detail=false){
 const required=['id','teacher first name','teacher last name','adjusted payout',...(detail?['session name','start date']:['number of classes','total hours','commissions','totaltips','tips','salary compensation','amountregularhours','amountovertimehours'])];
 const matches=[];
 for(let i=0;i<Math.min(rows.length,50);i++){
  const labels=(rows[i]||[]).map(x=>String(x??'').trim().toLowerCase());
  if(required.every(k=>labels.filter(x=>x===k).length===1))matches.push({index:i,cols:Object.fromEntries(required.map(k=>[k,labels.indexOf(k)]))});
 }
 return matches.length===1?matches[0]:null;
}
function payArketaPeriod(rows,header){
 const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
 const found=[];
 for(const row of rows.slice(0,header)){
  if(String(row?.[0]??'').trim().toLowerCase()!=='period:')continue;
  const m=/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s*(?:–|—|-|to)\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/i.exec(String(row[1]??'').trim());
  if(!m)throw Error('Could not read the Arketa report period.');
  const date=(mon,day,year)=>year+'-'+String(months.indexOf(mon.slice(0,3).toLowerCase())+1).padStart(2,'0')+'-'+day.padStart(2,'0');
  const start=date(m[1],m[2],m[3]),end=date(m[4],m[5],m[6]);if(!payValidDate(start)||!payValidDate(end)||start>end)throw Error('Invalid report period.');
  found.push({start,end});
 }
 if(found.length!==1)throw Error('Report period is missing or repeated.');
 return found[0];
}
function payArketaDraft(summary,detail){
 const h=payArketaHeader(summary),d=payArketaHeader(detail,true);if(!h||!d)throw Error('Arketa report columns have changed. No check drafts prepared.');
 const period=payArketaPeriod(summary,h.index),other=payArketaPeriod(detail,d.index);
 if(period.start!==other.start||period.end!==other.end)throw Error('Summary and detail periods differ.');
 const people=new Map(),names=new Set(),payments=[];let total=0,skipped=0;
 const cell=(row,header,key)=>String(row[header.cols[key]]??'').trim();
 const entries=(rows,index)=>rows.slice(index+1).filter(r=>r?.some(v=>String(v??'').trim()));
 for(const row of entries(summary,h.index)){
  const id=cell(row,h,'id'),first=cell(row,h,'teacher first name'),last=cell(row,h,'teacher last name'),name=first+' '+last,cents=payCents(cell(row,h,'adjusted payout'));
  if(!id||!first||!last||name.length>120||/[\u0000-\u001f\u007f]/.test(name)||cents===null||people.has(id))throw Error('Invalid or duplicate instructor in Summary.');
  const key=name.normalize('NFKC').replace(/\s+/g,' ').toLowerCase();if(names.has(key))throw Error('Duplicate instructor name in Summary.');names.add(key);
  for(const field of ['commissions','totaltips','tips','salary compensation','amountregularhours','amountovertimehours']){
   const v=cell(row,h,field);
   if(v&&payCents(v)!==0)throw Error('This report contains separate compensation in '+field+'. Confirm how that amount should be paid before preparing checks.');
  }
  people.set(id,{name,cents,detail:0,count:0});if(cents){payments.push({name,cents});total+=cents;}else skipped++;
 }
 if(!payments.length||people.size>100||!Number.isSafeInteger(total))throw Error('No valid positive instructor payments.');
 let detailTotal=0;
 for(const row of entries(detail,d.index)){
  const id=cell(row,d,'id'),person=people.get(id),cents=payCents(cell(row,d,'adjusted payout'));
  const name=cell(row,d,'teacher first name')+' '+cell(row,d,'teacher last name');
  if(!person||name!==person.name||cents===null)throw Error('A session does not match an instructor in Summary.');
  person.detail+=cents;person.count++;detailTotal+=cents;
 }
 if(detailTotal!==total||[...people.values()].some(p=>!p.count||p.detail!==p.cents))throw Error('Summary payouts do not match the session detail.');
 return {...period,payments,total,reported:null,detailVerified:true,skipped,automatic:true};
}

async function payFindAuto(book,active){
 const summaryIndex=book.sheets.findIndex(x=>x.name.trim().toLowerCase()==='summary'),detailIndex=book.sheets.findIndex(x=>x.name.trim().toLowerCase()==='detail');
 if(summaryIndex>=0&&detailIndex>=0){const rows=await book.load(summaryIndex);if(!active())return null;if(!payArketaHeader(rows))throw Error('Arketa Summary opened, but its expected headers do not match. No checks prepared.');const detail=await book.load(detailIndex);if(!active())return null;return payArketaDraft(rows,detail);}

 if(book.sheets.length>15)return null;
 const candidates=[];
 for(let i=0;i<book.sheets.length;i++){
  if(!active())return null;
  if(/(?:^|[\s_-])(?:detail|details|sessions|transactions)(?:$|[\s_-])/i.test(book.sheets[i].name))continue;
  const rows=await book.load(i);if(!active())return null;
  const draft=payAutoSummary(rows);
  if(draft)candidates.push({...draft,...payExtractPeriod(rows,draft.header),sheet:book.sheets[i].name});
 }
 if(candidates.length!==1)return null;
 return candidates[0];
}
function payReviewDateValid(){
 if(!payDraft)return false;
 const start=$('payReviewStart').value,end=$('payReviewEnd').value;
 return payValidDate(start)&&payValidDate(end)&&start<=end&&end<=okcDay();
}
function payUpdateApprove(){
 $('payApprove').disabled=!payDraft||!$('payApproveConfirm').checked||!payReviewDateValid();
}

function resetPayrollDraft(keepFile=false){
 payClearProof();
 paySeq++;payBook=null;paySheetRows=null;payDraft=null;payApproved=false;payIsSample=false;
 if(!keepFile){$('payFile').value='';$('payFileName').textContent='';}$('payFile').disabled=false;$('payOpenFile').disabled=!$('payFile').files?.length;$('paySheet').replaceChildren();$('payHeaderRow').value='1';$('payNameColumn').replaceChildren();$('payAmountColumn').replaceChildren();
 for(const id of ['payStart','payEnd','payExpected','payReviewStart','payReviewEnd'])$(id).value='';$('payReviewDates').hidden=true;$('payReviewRange').textContent='';$('payReviewRange').hidden=true;$('payReviewDateFields').hidden=false;
 for(const id of ['payFinalConfirm','payApproveConfirm'])$(id).checked=false;
 for(const id of ['payImportStatus','payMapStatus','payActionStatus','payReviewPeriod','payReviewTotal','payReviewCount','payReconcile','payApprovedText'])$(id).textContent='';
 $('payReviewRows').replaceChildren();$('payrollPrintProof').replaceChildren();$('payrollPrintProof').hidden=true;document.body.classList.remove('pay-printing');
 $('payrollImport').hidden=false;$('payManualOptions').open=false;$('payMap').hidden=true;$('payReviewPanel').hidden=true;$('payApprovedPanel').hidden=true;$('payApprove').disabled=true;$('payReview').disabled=false;
}
function resetPayroll(){payAllowed=false;payDev=false;resetPayrollDraft();$('payrollWork').hidden=true;$('payrollAccessNote').hidden=true;$('paySample').hidden=true;}
function enableLocalPayroll(){payDev=false;payAllowed=true;$('payrollWork').hidden=false;$('payrollAccessNote').hidden=true;$('paySample').hidden=true;}
function payFillColumns(){
 const index=Number($('payHeaderRow').value)-1,header=paySheetRows?.[index]||[];
 for(const id of ['payNameColumn','payAmountColumn']){const el=$(id);el.replaceChildren(new Option('Choose column',''));for(let i=0;i<header.length;i++){const name=String(header[i]??'').trim();if(name)el.append(new Option(name.slice(0,100),String(i)));}}
 const norm=x=>String(x??'').trim().toLowerCase().replace(/\s+/g,' ');
 const names=header.map(norm),a=names.findIndex(x=>['instructor','instructor name','staff name','team member','staff member'].includes(x)),b=names.findIndex(x=>['adjusted payout','adjusted total payout','final payout','final pay','total compensation','adjusted compensation'].includes(x));
 if(a>=0)$('payNameColumn').value=String(a);if(b>=0)$('payAmountColumn').value=String(b);
 $('payFinalConfirm').checked=false;
}
async function payLoadSheet(){
 const g=epoch,seq=++paySeq,book=payBook;paySheetRows=null;$('payReview').disabled=true;$('payMapStatus').textContent='Reading summary sheet…';
 try{const rows=await book.load(Number($('paySheet').value));if(g!==epoch||seq!==paySeq||!payAllowed)return;paySheetRows=rows;$('payHeaderRow').value='1';payFillColumns();$('payMapStatus').textContent='Read '+rows.filter(r=>r?.some(v=>String(v??'').trim())).length+' rows from the selected sheet. Final pay amounts have not been verified.';}
 catch(e){if(g===epoch&&seq===paySeq){$('payMapStatus').textContent=e.message||'Could not read sheet.';$('payImportStatus').textContent='Report opened, but the selected sheet could not be read.';}}
 finally{if(g===epoch&&seq===paySeq)$('payReview').disabled=!paySheetRows;}
}
async function payOpenBook(book,sample=false){
 payBook=book;payIsSample=sample;const g=epoch,seq=paySeq,active=()=>g===epoch&&seq===paySeq&&payAllowed&&payBook===book;
 $('payImportStatus').textContent='Preparing instructor payments…';
 let found=null;
 try{found=await payFindAuto(book,active);}catch(e){if(active()){$('payMap').hidden=true;$('payImportStatus').textContent=e.message||'Could not verify report. No checks prepared.';}return;}
 if(!active())return;
 if(found){
  payDraft={...found,sample,automatic:true};
  if(sample){payDraft.start='2026-11-20';payDraft.end='2026-12-03';}
  payBook=null;paySheetRows=null;$('payFile').value='';$('payOpenFile').disabled=true;$('payFile').disabled=false;
  payRenderReview();if(screen==='payroll')$('payReviewPanel').scrollIntoView({block:'start',behavior:'auto'});return;
 }
 $('paySheet').replaceChildren();book.sheets.forEach((x,i)=>$('paySheet').append(new Option(x.name,String(i))));
 const summaryIndex=book.sheets.findIndex(x=>/summary|instructor totals|staff totals/i.test(x.name));if(summaryIndex>=0)$('paySheet').value=String(summaryIndex);
 $('payMap').hidden=false;$('payManualOptions').open=false;$('payImportStatus').textContent='File received. This report format needs setup.';
 await payLoadSheet();
 if(payBook===book&&payAllowed&&paySheetRows&&screen==='payroll')$('payMap').scrollIntoView({block:'start',behavior:'auto'});
}
function payPeriodLabel(draft){
 const fmt=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 return [draft.start,draft.end].map(d=>fmt.format(new Date(d+'T00:00:00Z'))).join(' to ');
}
function payRenderReview(){
 payClearProof();
 $('payReviewPeriod').textContent=(payDraft.sample?'Sample · ':'')+'2 · Review payroll';$('payReviewStart').value=payDraft.start||'';$('payReviewEnd').value=payDraft.end||'';$('payReviewDates').hidden=false;
 const verifiedPeriod=payDraft.detailVerified===true&&payReviewDateValid();$('payReviewRange').hidden=!verifiedPeriod;$('payReviewDateFields').hidden=verifiedPeriod;
 if(verifiedPeriod){const fmt=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});$('payReviewRange').textContent=fmt.format(new Date(payDraft.start+'T00:00:00Z'))+' – '+fmt.format(new Date(payDraft.end+'T00:00:00Z'));}else $('payReviewRange').textContent='';
 $('payReviewTotal').textContent=payMoney(payDraft.total);$('payReviewCount').textContent=payDraft.payments.length+' instructor payment'+(payDraft.payments.length===1?'':'s');
 $('payReconcile').textContent=payDraft.detailVerified?'Summary matches session detail for every instructor.'+(payDraft.skipped?' '+payDraft.skipped+' zero-dollar payout'+(payDraft.skipped===1?'':'s')+' excluded.':''):payDraft.automatic?(payDraft.reported===null?'Sum of final payout rows. No separate report total found; verify against Arketa.':'Matches the report total.'):'Matches the entered Arketa total.';$('payReviewRows').replaceChildren();
 for(const x of payDraft.payments){const row=document.createElement('div');row.className='pay-row';const who=document.createElement('div');orgText(who,'span',x.name);orgText(who,'p','Unsigned check draft','caption');row.append(who);orgText(row,'strong',payMoney(x.cents));$('payReviewRows').append(row);}
 $('payrollImport').hidden=true;$('payMap').hidden=true;$('payReviewPanel').hidden=false;$('payApprovedPanel').hidden=true;$('payApproveConfirm').checked=false;$('payApprove').disabled=true;payApproved=false;
}
function payReadFile(file){
 return new Promise((resolve,reject)=>{
  let done=false;const reader=new FileReader();
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);if(error)reject(error);else resolve(value);};
  const timer=setTimeout(()=>{finish(Error('Reading the file timed out. Save a local copy in Files and try again.'));try{reader.abort();}catch{}},25000);
  reader.onload=()=>{if(reader.result instanceof ArrayBuffer)finish(null,new Uint8Array(reader.result));else finish(Error('No readable file data.'));};
  reader.onerror=()=>finish(Error('iPhone could not read this file. Download a local copy in Files and try again.'));
  reader.onabort=()=>finish(Error('File reading was cancelled.'));
  try{reader.readAsArrayBuffer(file);}catch{finish(Error('Could not read the selected file.'));}
 });
}
async function payImportSelected(){
 if(!session||!payAllowed||$('payFile').disabled)return;
 const file=$('payFile').files?.[0];if(!file){$('payImportStatus').textContent='Choose the report in Files first.';return;}
 resetPayrollDraft(true);
 const g=epoch,seq=++paySeq,active=()=>g===epoch&&seq===paySeq&&payAllowed&&!!session;
 $('payFileName').textContent=file.name||'Selected report';$('payFile').disabled=true;$('payOpenFile').disabled=true;$('payImportStatus').textContent='Reading your report…';
 try{
  if(file.size>12*1024*1024)throw Error('Report exceeds 12 MB.');
  if(file.size===0)throw Error('The selected file is empty. Download the actual report and try again.');
  const bytes=await payReadFile(file);if(!active())return;
  $('payImportStatus').textContent='Checking report format…';
  const isZip=bytes.length>=4&&bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4;
  const isOle=bytes.length>=4&&bytes[0]===0xd0&&bytes[1]===0xcf&&bytes[2]===0x11&&bytes[3]===0xe0;
  let book;
  if(isZip)book=await payXlsx(bytes);
  else if(isOle)throw Error('This is an older .xls workbook. Save or export it as .xlsx or CSV.');
  else if(/\.csv$/i.test(file.name)||file.type==='text/csv'){
   const rows=payCSV(new TextDecoder('utf-8',{fatal:true}).decode(bytes));book={sheets:[{name:'CSV report'}],load:async()=>rows};
  }else throw Error('Not a readable Excel or CSV report. Choose the original Arketa export.');
  if(!active())return;
  $('payImportStatus').textContent='Report opened · '+book.sheets.length+' sheet'+(book.sheets.length===1?'':'s')+'.';
  await payOpenBook(book);
 }catch(e){if(active()){$('payImportStatus').textContent=e.message||'Could not open this report.';$('payMap').hidden=true;}}
 finally{
  // Opening a sheet advances paySeq. Do not let a prior upload modify a newer selection.
  if(g===epoch&&payAllowed&&$('payFile').files?.[0]===file){$('payFile').disabled=false;$('payOpenFile').disabled=false;}
 }
}

let payProofBlob=null,payProofFile=null,payProofUrl=null,payProofSeq=0;
function payClearProof(){
 payProofSeq++;if(payProofUrl){URL.revokeObjectURL(payProofUrl);payProofUrl=null;}
 payProofBlob=null;payProofFile=null;$('payProofPreview').replaceChildren();$('payPrint').disabled=true;$('paySavePDF').disabled=true;$('payActionStatus').textContent='';
}
function payPdfHex(value){
 const extra='€\u0000‚ƒ„…†‡ˆ‰Š‹Œ\u0000Ž\u0000\u0000‘’“”•–—˜™š›œ\u0000žŸ';
 let hex='';
 for(const ch of String(value).normalize('NFC')){
  let n=ch.codePointAt(0);
  if(n>=32&&n<=126||n>=160&&n<=255){}
  else{const i=extra.indexOf(ch);if(i<0||n===0)throw Error('A payee name contains a character this PDF proof cannot print. No proof was generated.');n=128+i;}
  hex+=n.toString(16).padStart(2,'0');
 }
 return '<'+hex+'>';
}
function payPdfWrap(value,limit=39){
 const out=[];let line='';for(const word of String(value).split(/\s+/)){
  if(line&&line.length+1+word.length>limit){out.push(line);line='';}
  let rest=word;while(rest.length>limit){out.push(rest.slice(0,limit));rest=rest.slice(limit);}
  if(rest)line+=(line?' ':'')+rest;
 }
 if(line)out.push(line);return out;
}
function payBuildProofPdf(draft){
 if(!draft||!Array.isArray(draft.payments)||draft.payments.length<1||draft.payments.length>100||!payValidDate(draft.start)||!payValidDate(draft.end)||draft.start>draft.end)throw Error('Invalid approved draft.');
 const total=draft.payments.reduce((a,x)=>a+x.cents,0);
 if(total!==draft.total||draft.payments.some(x=>!x.name||x.name.length>120||!Number.isSafeInteger(x.cents)||x.cents<=0))throw Error('Approved amounts are invalid.');
 const objs=['<< /Type /Catalog /Pages 2 0 R >>','','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'],kids=[];
 const pages=Math.ceil(draft.payments.length/2);
 for(let i=0;i<pages;i++){
  let stream='0.12 g\n';
  const t=(x,y,size,txt,bold=false)=>{stream+='BT /'+(bold?'F2':'F1')+' '+size+' Tf 1 0 0 1 '+x+' '+y+' Tm '+payPdfHex(txt)+' Tj ET\n';};
  t(48,750,17,'THE PILATES COLLECTIVE',true);t(48,728,11,'Payroll check proofs | '+payPeriodLabel(draft));
  t(48,710,11,'NOT NEGOTIABLE - PLAIN PAPER ONLY',true);
  for(let j=0;j<2;j++){
   const x=draft.payments[2*i+j];if(!x)break;
   const y=680-j*312;
   stream+='0.65 G 0.7 w 48 '+(y-262)+' 516 262 re S\n0.12 g\n';
   t(64,y-24,11,'VOID - PRINT PROOF',true);
   if(draft.sample)t(345,y-24,10,'FICTIONAL SAMPLE',true);
   t(64,y-48,10,'PAY TO THE ORDER OF');
   const lines=payPdfWrap(x.name);if(lines.length>5)throw Error('Payee name is too long for the proof.');
   lines.forEach((v,k)=>t(64,y-69-k*14,13,v,true));
   t(64,y-148,21,payMoney(x.cents),true);
   t(64,y-175,11,'Period: '+payPeriodLabel(draft));
   t(64,y-202,10,'Unsigned proof - not a valid check.');
   stream+='0.55 G 330 '+(y-216)+' m 548 '+(y-216)+' l S\n0.12 g\n';
   t(330,y-231,9,'Signature not authorized');
  }
  t(48,42,10,'Total batch: '+payMoney(draft.total));t(440,42,10,'Page '+(i+1)+' of '+pages);
  const page=objs.length+1,contents=page+1;kids.push(page+' 0 R');
  objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+contents+' 0 R >>');
  objs.push('<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream');
 }
 objs[1]='<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+pages+' >>';
 let pdf='%PDF-1.4\n',offsets=[0];
 for(let i=0;i<objs.length;i++){offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+objs[i]+'\nendobj\n';}
 const xref=pdf.length;pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
 pdf+='trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return pdf;
}
function payPrepareProof(){
 payClearProof();
 const preview=$('payProofPreview');
 try{
  const content=payBuildProofPdf(payDraft);
  payProofBlob=new Blob([content],{type:'application/pdf'});
  try{payProofFile=new File([payProofBlob],'flo-payroll-proof-'+payDraft.end+'.pdf',{type:'application/pdf'});}catch{payProofFile=null;}
  payProofUrl=URL.createObjectURL(payProofBlob);
  for(const x of payDraft.payments){
   const el=document.createElement('div');el.className='pay-proof-mini';
   orgText(el,'p','VOID · CHECK PROOF','pay-proof-tag');
   const row=document.createElement('div');row.className='pay-proof-mini-row';orgText(row,'span',x.name);orgText(row,'strong',payMoney(x.cents));el.append(row);
   if(payDraft.sample)orgText(el,'p','Fictional sample','caption');
   preview.append(el);
  }
  $('payPrint').disabled=false;$('paySavePDF').disabled=false;
 }catch(e){payClearProof();$('payActionStatus').textContent=e.message||'Could not prepare the PDF.';}
}
function payProofAvailable(){return !!(session&&payAllowed&&payApproved&&payDraft&&payProofUrl&&payProofBlob);}
function paySaveProof(){
 if(!payProofAvailable())return;
 const link=document.createElement('a');link.href=payProofUrl;link.download='flo-payroll-proof-'+payDraft.end+'.pdf';link.rel='noopener';document.body.append(link);
 try{link.click();$('payActionStatus').textContent='PDF save requested. Open the PDF in Files to print.';}catch{$('payActionStatus').textContent='PDF could not be opened on this device.';}finally{link.remove();}
}
async function payShareProof(){
 if(!payProofAvailable())return;
 const seq=payProofSeq;
 let supported=false;
 try{supported=!!(payProofFile&&navigator.share&&navigator.canShare&&navigator.canShare({files:[payProofFile]}));}catch{}
 if(!supported){paySaveProof();return;}
 try{
  await navigator.share({files:[payProofFile]});
  if(seq===payProofSeq&&payProofAvailable())$('payActionStatus').textContent='Share sheet closed. Printing is not confirmed.';
 }catch(e){
  if(seq!==payProofSeq||!payProofAvailable())return;
  if(e?.name==='AbortError')$('payActionStatus').textContent='';
  else $('payActionStatus').textContent='Share menu unavailable. Use Save PDF, then open it in Files and choose Print.';
 }
}

function setupPayroll(){
 
 $('payChooseAnother').addEventListener('click',()=>{resetPayrollDraft();$('payrollImport').scrollIntoView({block:'start'});});
 $('payFile').addEventListener('change',()=>{
  if(!session||!payAllowed)return;
  const file=$('payFile').files?.[0];$('payFileName').textContent=file?file.name||'Selected report':'No file selected';$('payOpenFile').disabled=!file;
  if(file)void payImportSelected();else $('payImportStatus').textContent='Choose the report in Files.';
 });
 $('payOpenFile').addEventListener('click',()=>void payImportSelected());
 $('paySample').addEventListener('click',async()=>{
  if(!session||!payDev)return;resetPayrollDraft();
  await payOpenBook({sheets:[{name:'Sample summary'}],load:async()=>[['Instructor','Adjusted payout'],['Sample Instructor A','120.00'],['Sample Instructor B','150.50'],['Grand Total','270.50']]},true);
  if(!payAllowed||!payIsSample||payDraft)return;$('payStart').value='2026-11-20';$('payEnd').value='2026-12-03';$('payExpected').value='270.50';
 });
 $('paySheet').addEventListener('change',()=>void payLoadSheet());$('payHeaderRow').addEventListener('change',payFillColumns);
 for(const id of ['payNameColumn','payAmountColumn'])$(id).addEventListener('change',()=>{$('payFinalConfirm').checked=false;});
 $('payReview').addEventListener('click',()=>{
  if(!session||!payAllowed||!paySheetRows)return;
  try{
   const start=$('payStart').value,end=$('payEnd').value,n=$('payNameColumn').value,a=$('payAmountColumn').value;
   if(!payValidDate(start)||!payValidDate(end)||start>end||end>okcDay())throw Error('Enter a completed report period.');
   if(!n||!a||!$('payFinalConfirm').checked)throw Error('Choose the instructor and final pay columns, then confirm.');
   const draft=payReconcileRows(paySheetRows,Number($('payHeaderRow').value)-1,Number(n),Number(a),payCents($('payExpected').value));
   payDraft={...draft,start,end,sample:payIsSample};payBook=null;paySheetRows=null;$('payFile').value='';$('paySheet').replaceChildren();$('payNameColumn').replaceChildren();$('payAmountColumn').replaceChildren();$('payMapStatus').textContent='';payRenderReview();
  }catch(e){$('payMapStatus').textContent=e.message||'Review not ready.';}
 });
 $('payApproveConfirm').addEventListener('change',payUpdateApprove);for(const id of ['payReviewStart','payReviewEnd'])$(id).addEventListener('change',()=>{$('payApproveConfirm').checked=false;payUpdateApprove();});
 $('payApprove').addEventListener('click',()=>{
  if(!session||!payAllowed||!payDraft||!$('payApproveConfirm').checked||!payReviewDateValid())return;
  payDraft.start=$('payReviewStart').value;payDraft.end=$('payReviewEnd').value;payApproved=true;$('payReviewPanel').hidden=true;$('payApprovedPanel').hidden=false;$('payApprovedText').textContent=(payDraft.sample?'Fictional sample · ':'')+'Approved for printing · '+payPeriodLabel(payDraft)+' · '+payDraft.payments.length+' unsigned check proof(s) · '+payMoney(payDraft.total);payPrepareProof();if(screen==='payroll')$('payApprovedPanel').scrollIntoView({block:'start',behavior:'auto'});
 });
 $('payBack').addEventListener('click',()=>{if(payDraft&&payAllowed)payRenderReview();});
 $('payStartOver').addEventListener('click',()=>{if(window.confirm('Discard this payroll draft?'))resetPayrollDraft();});
 $('payPrint').addEventListener('click',()=>void payShareProof());
 $('paySavePDF').addEventListener('click',paySaveProof);
}

