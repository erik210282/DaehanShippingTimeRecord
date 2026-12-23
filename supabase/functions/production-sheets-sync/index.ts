const env=(n:string)=>Deno.env.get(n)||"";
const base=env("SUPABASE_URL")+"/rest/v1/";
const key=env("SUPABASE_SERVICE_ROLE_KEY");
const q="production_sheets_sync_queue";
const lock="production_sheets_sync_lock";
const id="1tKSlYgZQpz5YTdaFclOeCHsbs0X0IcLuwmHIrjhsEfg";
const b64=(a:Uint8Array)=>btoa(String.fromCharCode(...a)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const enc=(s:string)=>b64(new TextEncoder().encode(s));
async function request(url:string,options:RequestInit={}){const r=await fetch(url,{...options,signal:AbortSignal.timeout(15000)}); const t=await r.text();if(!r.ok)throw Error("HTTP "+r.status+" "+t.slice(0,300));return t?JSON.parse(t):null;}
async function db(path:string,method="GET",body?:unknown){return request(base+path,{method,headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=minimal"},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function token(){const a=JSON.parse(env("GOOGLE_SERVICE_ACCOUNT_JSON"));const now=Math.floor(Date.now()/1000);const h=enc(JSON.stringify({alg:"RS256",typ:"JWT"}));const c=enc(JSON.stringify({iss:a.client_email,scope:"https://www.googleapis.com/auth/spreadsheets",aud:"https://oauth2.googleapis.com/token",iat:now,exp:now+3600}));const pem=a.private_key.replace(/-----[^-]+-----/g,"").replace(/\s/g,"");const k=await crypto.subtle.importKey("pkcs8",Uint8Array.from(atob(pem),x=>x.charCodeAt(0)),{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);const sig=b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",k,new TextEncoder().encode(h+"."+c))));return (await request("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:h+"."+c+"."+sig})})).access_token;}
function col(s:string){return [...s].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;}
const blank=(v:unknown)=>v===null||v===undefined||v==="";
function buildSlotPlan(group,cols,times,raw,sheetId,row){
 const before=raw.map(v=>blank(v)?null:v), after=before.slice(), held=new Map(), entries=[];
 const same=(a,b)=>a===b;
 for(const j of group){
  if(j.state==="skipped")continue;
  if(j.cell_col){
   const idx=cols.indexOf(j.cell_col); if(j.sheet_id!==sheetId||idx<0)throw Error("Mapped sheet or column changed");
   if(j.removed&&j.state==="done"&&j.last_value===null)continue;
   if(held.has(idx))throw Error("Duplicate mapped slot");
   const current=before[idx];
   if(!same(current,j.last_value??null)&&!(j.last_value===null&&current===Number(j.quantity)&&!j.removed))throw Error("Mapped cell manually changed");
   held.set(idx,j.id); after[idx]=null;
  }
 }
 const sorted=group.filter(j=>j.state!=="skipped"&&!j.removed).sort((a,b)=>adjust(a)-adjust(b)||String(a.queued_at).localeCompare(String(b.queued_at))||String(a.id).localeCompare(String(b.id)));
 function adjust(j){return j.night&&j.local_minute<360?j.local_minute+1440:j.local_minute;}
 for(const j of sorted){
  const quantity=Number(j.quantity); if(!Number.isSafeInteger(quantity))throw Error("Quantity outside safe integer");
  const minute=adjust(j);const first=times.map((t,i)=>({i,d:Math.abs(t-minute)})).sort((a,b)=>a.d-b.d||a.i-b.i)[0].i;
  const at=after.findIndex((v,i)=>i>=first&&v===null);
  if(at<0)throw Error("No available report slot for time correction");
  after[at]=quantity; entries.push({id:j.id,revision:j.revision,target:cols[at],quantity});
 }
 for(const j of group.filter(j=>j.removed&&j.state!=="skipped"&&(j.state!=="done"||j.last_value!==null)))entries.push({id:j.id,revision:j.revision,target:null,quantity:null});
 return {sheetId,row,cols,before,after,entries};
}
const sameSlots=(a,b)=>a.length===b.length&&a.every((v,i)=>(blank(v)?null:v)===(blank(b[i])?null:b[i]));
Deno.serve(async(req)=>{
if(req.method!=="POST"||!req.headers.get("x-sync-token"))return new Response("Forbidden",{status:403});
const owner=crypto.randomUUID();
let acquired=false;
try{
acquired=await db("rpc/production_sheets_sync_claim","POST",{p_token:req.headers.get("x-sync-token"),p_owner:owner});
if(!acquired)return new Response("Not claimed",{status:409});
const access=await token();
const gbase="https://sheets.googleapis.com/v4/spreadsheets/"+id;
const google=(path:string,method="GET",body?:unknown)=>request(gbase+path,{method,headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
const meta=await google("?fields=sheets(properties(sheetId,title,gridProperties))");
const sheets=meta.sheets.map((s:any)=>s.properties);
const jobs=await db(q+"?state=eq.pending&retry_at=lte."+encodeURIComponent(new Date().toISOString())+"&order=slot_replan.desc,queued_at.asc,id.asc&limit=15");
let done=0;
const start=Date.now();
for(const j of jobs){
if(Date.now()-start>75000)break;
const filter=q+"?id=eq."+j.id+"&revision=eq."+j.revision;
try{
const fresh=await db(filter+"&state=eq.pending&select=id");if(!fresh.length)continue;
const [y,m,d]=j.production_date.split("-");
const title=m+"/"+d+"/"+y.slice(-2);
let s=sheets.find((s:any)=>s.title===title);
if(!s&&j.removed){await db(filter,"PATCH",{state:"done"});continue;}
if(!s){
const tpl=sheets.find((s:any)=>s.title==="mm/dd/yy");if(!tpl)throw Error("Missing template");
const serial=(Date.UTC(+y,+m-1,+d)-Date.UTC(1899,11,30))/86400000;
const newId=crypto.getRandomValues(new Uint32Array(1))[0]%2000000000+1;
await google(":batchUpdate","POST",{requests:[{duplicateSheet:{sourceSheetId:tpl.sheetId,newSheetId:newId,newSheetName:title}},{updateCells:{start:{sheetId:newId,rowIndex:0,columnIndex:1},rows:[{values:[{userEnteredValue:{numberValue:serial}}]}],fields:"userEnteredValue"}}]});
s={sheetId:newId,title,gridProperties:tpl.gridProperties};sheets.push(s);
}
const rng=(a:string)=>"/values/"+encodeURIComponent("'"+title+"'!"+a);
const vals=(await google(rng("A1:AU"+s.gridProperties.rowCount)+"?valueRenderOption=FORMULA")).values||[];
const norm=(v:unknown)=>String(v??"").trim().replace(/\s+/g," ").toUpperCase();
let matches:number[];
if(j.part_number.startsWith("LINE|")){
 const [,section,label]=j.part_number.split("|");
 const sectionCol=j.night?35:10, labelCol=sectionCol+1;
 const headings=vals.map((r:any[],i:number)=>norm(r[sectionCol])===norm(section)?i:-1).filter((i:number)=>i>=0);
 matches=[];
 if(headings.length===1){
  const start=headings[0];
  for(let i=start;i<vals.length;i++){
   if(i>start&&(norm(vals[i]?.[sectionCol])||/^(1ST|2ND) SHIFT$/.test(norm(vals[i]?.[labelCol]))))break;
   if(norm(vals[i]?.[labelCol])===norm(label))matches.push(i);
  }
 }
}else{
 matches=vals.map((r:any[],i:number)=>norm(r[/^TT[0-9]+$/i.test(j.part_number)?(j.night?36:11):2])===norm(j.part_number)?i:-1).filter((i:number)=>i>=0);
}
if(matches.length!==1){await db(filter,"PATCH",{state:"skipped",last_error:matches.length?"Duplicate part number":"Part not found"});continue;}
const row=matches[0]+1;
const cols=j.night?["AL","AN","AP","AR","AT"]:["M","O","Q","S","U"];
const times=j.night?[1140,1260,1380,1530,1650]:[480,600,750,870,990];
const minute=j.night&&j.local_minute<360?j.local_minute+1440:j.local_minute;
const group=await db(q+"?production_date=eq."+j.production_date+"&part_number=eq."+encodeURIComponent(j.part_number)+"&night=eq."+j.night+"&state=neq.skipped");
const anchor=group.find((g:any)=>g.slot_plan)||group.find((g:any)=>g.slot_replan&&g.state==="pending");
if(anchor){
 const raw=cols.map(c=>vals[row-1]?.[col(c)]??null);
 let plan=anchor.slot_plan;
 if(!plan){
  plan=buildSlotPlan(group,cols,times,raw,s.sheetId,row);
  const af=q+"?id=eq."+anchor.id+"&revision=eq."+anchor.revision;
  await db(af,"PATCH",{slot_plan:plan});
  const saved=await db(af+"&select=slot_plan");if(!saved.length||!saved[0].slot_plan)throw Error("Time correction changed; retry");
  plan=saved[0].slot_plan;
 }
 if(plan.sheetId!==s.sheetId||plan.row!==row||!sameSlots(plan.cols,cols))throw Error("Time correction destination changed");
 if(!sameSlots(raw,plan.after)){
  if(!sameSlots(raw,plan.before))throw Error("Time correction cells manually changed");
  const requests=cols.flatMap((c,i)=>plan.before[i]===plan.after[i]?[]:[{updateCells:{start:{sheetId:s.sheetId,rowIndex:row-1,columnIndex:col(c)},rows:[{values:[plan.after[i]===null?{}:{userEnteredValue:{numberValue:plan.after[i]}}]}],fields:"userEnteredValue"}}]);
  if(requests.length)await google(":batchUpdate","POST",{requests});
 }
 const finalized=await db("rpc/production_sheets_finish_slot_plan","POST",{p_owner:owner,p_anchor:anchor.id,p_plan:plan});
 if(!finalized)throw Error("Time correction written; mappings awaiting retry");
 done++;continue;
}
let target=j.cell_col;
if(target&&(!cols.includes(target)||j.sheet_id!==s.sheetId))throw Error("Mapped sheet or column changed");
if(!target){
if(j.removed){await db(filter,"PATCH",{state:"done"});continue;}
const ranked=times.map((t,i)=>({i,delta:Math.abs(t-minute)})).sort((a,b)=>a.delta-b.delta||a.i-b.i);
const first=ranked[0].i;
const existing=await db(q+"?production_date=eq."+j.production_date+"&part_number=eq."+encodeURIComponent(j.part_number)+"&night=eq."+j.night+"&cell_col=not.is.null&state=neq.skipped&select=cell_col,removed,state,last_value");
const used=new Set(existing.filter((r:any)=>!(r.removed&&r.state==='done'&&r.last_value===null)).map((r:any)=>r.cell_col));
target=cols.slice(first).find(c=>!used.has(c)&&blank(vals[row-1]?.[col(c)]));
if(!target){await db(filter,"PATCH",{state:"conflict",last_error:"No available report slot"});continue;}
await db(filter,"PATCH",{cell_col:target,sheet_id:s.sheetId});
}
const current=vals[row-1]?.[col(target)];
const desired=j.removed?null:Number(j.quantity);
if(desired!==null&&!Number.isSafeInteger(desired))throw Error("Quantity outside safe integer");
if(!blank(current)&&current!==j.last_value&&current!==desired)throw Error("Cell occupied or manually changed");
if(j.removed&&blank(current)){await db(filter,"PATCH",{state:"done",last_value:null});continue;}
if(current!==desired){
if(j.removed)await google(rng(target+row)+":clear","POST",{});
else await google(rng(target+row)+"?valueInputOption=RAW","PUT",{values:[[desired]]});
}
await db(filter,"PATCH",{state:"done",last_value:desired,last_error:null});done++;
}catch(e){await db(filter,"PATCH",{last_error:String(e).slice(0,500),retry_at:new Date(Date.now()+60000).toISOString()});}
}
return Response.json({ok:true,processed:done});
}catch(e){console.error("Production sync failed",String(e).slice(0,500));return Response.json({ok:false,error:String(e).slice(0,300)},{status:500});}
finally{if(acquired)await db(lock+"?id=eq.1&owner=eq."+owner,"PATCH",{until_at:"1970-01-01T00:00:00Z",owner:null}).catch(()=>{});}
});