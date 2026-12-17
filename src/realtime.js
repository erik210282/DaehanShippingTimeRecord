const localListeners=new WeakMap();
export function notifyUpdates(db){for(const listener of localListeners.get(db)||[])listener();}
// Reload snapshots after committed changes, coalescing bursts from atomic operations.
export const receivingTables = ['receiving_receipts','receiving_lines','receiving_tasks','inventory_quality_holds','catalog_updates','receiving_suppliers','receiving_locations','receiving_material_types','receiving_item_types','receiving_item_locations','global_department_memberships','operadores'];
export const inventoryTables = ['inventory_items','inventory_reference_rows','catalog_updates','inventory_movements','inventory_quality_holds','inventory_counts','inventory_count_lines','inventory_production_reports','inventory_boms','inventory_bom_lines','inventory_demand_imports','inventory_demand_lines','inventory_dispatches','actividades_realizadas','shipping_lines'];
export const catalogTables = ['inventory_workstations','inventory_boms','inventory_bom_lines','catalog_updates','productos','receiving_suppliers','receiving_locations','receiving_material_types','receiving_item_types','receiving_item_locations','catalogo_pos','catalogo_shipper','bill_charges_to','actividades'];
// Only the small revision row is checked periodically; simultaneous consumers share the request.
const versionRequests=new WeakMap();
export function readCatalogVersion(db){
 const existing=versionRequests.get(db);if(existing)return existing;
 const request=Promise.resolve().then(async()=>{
  try{const {data,error}=await db.from('catalog_updates').select('version,production_reference_version').eq('id',1).maybeSingle();return error?null:data;}catch{return null;}
 }).finally(()=>{if(versionRequests.get(db)===request)versionRequests.delete(db);});
 versionRequests.set(db,request);return request;
}
export function subscribeUpdates(db,name,tables,refresh){
 const production=name.startsWith('production'),roles=name.startsWith('role-'), visible=()=>document.visibilityState==='visible';
 let timer,stopped=false,running=false,pending=false,connected=false,observedVersion=null,observedReference=null,lastLoaded=0,checking=false;
 const reload=async()=>{
  if(stopped||!visible())return;
  if(running){pending=true;return;}
  running=true;
  try{await refresh();lastLoaded=Date.now();}catch{}finally{running=false;if(pending){pending=false;schedule();}}
 };
 const schedule=()=>{if(stopped||!visible())return;clearTimeout(timer);timer=setTimeout(reload,production?250:100);};
 const listeners=localListeners.get(db)||new Set();localListeners.set(db,listeners);listeners.add(schedule);
 let channel=db.channel(`${name}-${Math.random().toString(36).slice(2)}`);
 for(const table of new Set(tables))channel=channel.on('postgres_changes',{event:'*',schema:'public',table},payload=>{
  if(stopped)return;
  if(table==='catalog_updates'&&payload?.new?.version!=null&&visible())observedVersion=String(payload.new.version);
  // Permission screens need catalog notifications only for reference/role edits, not each progress report.
  if(roles&&table==='catalog_updates'&&payload?.new?.production_reference_version!=null){
   const ref=String(payload.new.production_reference_version);
   if(observedReference===ref)return;observedReference=ref;
  }
  schedule();
 });
 channel.subscribe(status=>{if(stopped)return;connected=status==='SUBSCRIBED';if(connected)schedule();});
 const poll=setInterval(async()=>{
  if(stopped||!visible())return;
  if(!connected||roles){schedule();return;}
  if(!production||checking)return;
  // Safety reconciliation also catches changes outside the shared revision signal.
  if(Date.now()-lastLoaded>=300000){schedule();return;}
  checking=true;
  try{
   const row=await readCatalogVersion(db);if(stopped||!visible())return;
   if(!row||row.version==null){schedule();return;}
   const v=String(row.version);
   if(observedVersion!==v){observedVersion=v;schedule();}
  }finally{checking=false;}
 },production||roles?60000:30000);
 const wake=()=>{if(visible())schedule();};window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);
 return ()=>{listeners.delete(schedule);stopped=true;clearTimeout(timer);clearInterval(poll);window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake);db.removeChannel(channel);};
}
