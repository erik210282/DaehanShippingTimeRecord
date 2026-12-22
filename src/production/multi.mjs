import {localStart,localDate,productionDate} from './live.mjs';
import {dailySignature,combinedRawLots} from './dailyDetails.mjs';

const productFields=['id','live_run_id','item_id','machine_quantity','carryover_quantity','scrap_quantity','rework_quantity','packaging_type','full_boxes','pallets','pieces_per_box','note','rework_completed','catalog_packing','downtime_events','packing_breakdown','break_work','raw_material_lots','production_date','start_calendar_date','start_time','end_time','ends_next_day','people','staff_names','turns','report_mode'];
const pick=r=>Object.fromEntries(productFields.map(k=>[k,r[k]]));
const neutralLegacyDraft=r=>r.progress_draft&&Number(r.rework_quantity||0)===0?{...r,rework_completed:null}:r;
export function dailyProducts(edit){
 const rows=Array.isArray(edit.products)?edit.products:edit.item_id?[pick(edit)]:[];
 return rows.map(row=>({...edit,...row,...(row.item_id===edit.item_id?pick(edit):{}),...(edit.raw_material_lots!==undefined?{raw_material_lots:edit.raw_material_lots}:{}),products:undefined}));
}
export function dailySessionRuns(edit,runs=[]){
 const anchor=runs.find(r=>r.id===edit.live_run_id);
 const key=anchor?.session_id||anchor?.id||edit.machine_session_id||String(edit.shift_session_id||'').replace(/^closed:/,'');
 const closed=anchor?!!anchor.closed_at:String(edit.shift_session_id||'').startsWith('closed:');
 return key?runs.filter(r=>!r.deleted_at&&r.station_code===edit.station_code&&(r.session_id||r.id)===key&&!!r.closed_at===closed):[];
}
export function dailyProductOptions(edit,runs=[],configured=[]){
 if(!edit.station_code)return [];
 const selected=dailyProducts(edit).map(r=>r.item_id);
 return [...new Set([...selected,...(edit.shift_session_id||edit.live_run_id?dailySessionRuns(edit,runs).map(r=>r.item_id):configured)])];
}
export function selectProducts(edit,ids,newId,runs=[],reports=[]){
 const saved=dailyProducts(edit),linked=!!(edit.shift_session_id||edit.live_run_id);
 const sessionRuns=linked?dailySessionRuns(edit,runs):[];
 const products=[...new Set(ids)].flatMap((item_id,index)=>{
  const existing=saved.find(r=>r.item_id===item_id);
  if(existing)return [pick(existing)];
  const run=sessionRuns.find(r=>r.item_id===item_id);
  if(linked&&!run)return [];
  const draft=run&&reports.find(r=>r.live_run_id===run.id&&r.status==='draft');
  if(draft)return [pick({...edit,...neutralLegacyDraft(draft),raw_material_lots:edit.raw_material_lots?.length?edit.raw_material_lots:draft.raw_material_lots})];
  return [pick({...edit,id:!saved.length&&!linked&&index===0&&edit.id?edit.id:newId(),item_id,live_run_id:run?.id||null,machine_quantity:run?.latest_at?String(run.latest_quantity):'',carryover_quantity:null,scrap_quantity:'0',rework_quantity:'0',rework_completed:null,packaging_type:'',full_boxes:'',pallets:'0',pieces_per_box:0,note:'',packing_breakdown:[],downtime_events:run?(run.downtime_events||[]).map(d=>({...d,start_time:new Date(d.start_at).toTimeString().slice(0,5),end_time:new Date(d.end_at).toTimeString().slice(0,5),minutes:String((new Date(d.end_at)-new Date(d.start_at))/60000)})):edit.downtime_events})];
 });
 if(linked&&!products.length)return edit;
 const current=products.find(r=>r.item_id===edit.item_id)||products[0];
 return {...edit,...(current||{item_id:''}),products,downtime_item_ids:edit.downtime_item_ids?.filter(id=>products.some(p=>p.item_id===id))};
}
export function switchProduct(edit,itemId){
 const products=dailyProducts(edit).map(pick);
 return {...edit,...products.find(r=>r.item_id===itemId),products};
}
export function dailyMachineKey(row,runs=[]){const run=runs.find(r=>r.id===row.live_run_id);return row.machine_session_id||run?.session_id||row.shift_session_id||row.capture_group_id||row.id;}
export function openCapture(row,reports,runs=[]){row=neutralLegacyDraft(row);reports=reports.map(neutralLegacyDraft);const key=dailyMachineKey(row,runs);const siblings=reports.filter(r=>r.status==='draft'&&(r.id===row.id||!r.live_run_id||runs.find(run=>run.id===r.live_run_id)?.closed_at||!runs.length)&&r.station_code===row.station_code&&r.production_date===row.production_date&&dailyMachineKey(r,runs)===key);const lots=combinedRawLots(siblings.length?siblings:[row]);return {...row,raw_material_lots:lots,group_id:row.capture_group_id||key,machine_session_id:key,start_time:String(row.start_time||'').slice(0,5),end_time:String(row.end_time||'').slice(0,5),products:(siblings.length?siblings:[row]).map(r=>pick({...r,raw_material_lots:lots,start_time:String(r.start_time||'').slice(0,5),end_time:String(r.end_time||'').slice(0,5)}))};}
export function changeDailyShared(edit,patch){
 const next={...edit,...patch};
 if('start_calendar_date' in patch||'start_time' in patch||'end_time' in patch){
  let actual=next.start_calendar_date||next.production_date;
  if('start_calendar_date' in patch)patch={...patch,start_date_manual:true};
  if(!edit.created_at&&!edit.live_run_id&&!edit.start_date_manual&&!('start_calendar_date' in patch)&&actual===localDate()&&/^\d{2}:\d{2}$/.test(next.start_time||'')&&next.end_time<next.start_time&&new Date(localStart(actual,next.start_time))>new Date()){
   const yesterday=new Date();yesterday.setDate(yesterday.getDate()-1);actual=localDate(yesterday);
  }
  const stamp=localStart(actual,String(next.start_time||'').slice(0,5));
  if(stamp)patch={...patch,start_calendar_date:actual,production_date:productionDate(stamp),ends_next_day:!!next.end_time&&next.end_time<next.start_time};
 }
 const common=['production_date','start_calendar_date','start_time','end_time','ends_next_day','people','staff_names','turns','report_mode','break_work','raw_material_lots'];const shared=Object.fromEntries(Object.entries(patch).filter(([key])=>common.includes(key)));return {...edit,...patch,products:edit.products?.map(row=>({...row,...shared}))};}
export function dailyMissing(edit,reports,runs,configured=[]){const selected=new Set(dailyProducts(edit).map(r=>r.item_id)),key=edit.machine_session_id||dailyMachineKey(edit,runs);const siblings=runs.filter(r=>r.station_code===edit.station_code&&(r.session_id||r.id)===key);const ids=[...new Set([...configured,...siblings.map(r=>r.item_id)])];return ids.filter(id=>!selected.has(id)&&!reports.some(r=>r.station_code===edit.station_code&&r.production_date===edit.production_date&&r.item_id===id&&r.status!=='draft'&&dailyMachineKey(r,runs)===key)).map(item_id=>({item_id,run:siblings.find(r=>r.item_id===item_id),selected:true}));}
export function addDailyMissing(edit,choices,reports,newId){let next=edit;for(const choice of choices.filter(p=>p.selected)){const run=choice.run,saved=reports.find(r=>r.live_run_id===run?.id&&run?.id&&r.status==='draft');const row=saved?pick(neutralLegacyDraft(saved)):pick({...edit,id:newId(),live_run_id:run?.id||null,item_id:choice.item_id,carryover_quantity:null,machine_quantity:run?.latest_at?String(run.latest_quantity):'',scrap_quantity:'0',rework_quantity:'0',rework_completed:null,full_boxes:'',packaging_type:'',packing_breakdown:[],pallets:'0',downtime_events:run?.downtime_events?.map(e=>({...e,start_time:new Date(e.start_at).toTimeString().slice(0,5),end_time:new Date(e.end_at).toTimeString().slice(0,5),minutes:(new Date(e.end_at)-new Date(e.start_at))/60000}))||[]});next={...next,products:[...dailyProducts(next).map(pick),row]};}return next;}
export function sharedTimeRows(rows){
 const seen=new Set();
 return rows.filter(r=>{const key=(r.machine_session_id||r.capture_group_id||r.id)+'|'+dailySignature(r);if(seen.has(key))return false;seen.add(key);return true;});
}
const savedSingle=edit=>!edit.products||edit.products.length<=1;
export function selectLiveProducts(edit,ids,newId){
 const saved=(edit.products||[{item_id:edit.item_id,id:edit.id,run_id:edit.run_id,quantity:edit.quantity,started_at:edit.started_at,downtime_events:edit.downtime_events,add_to_run_id:edit.add_to_run_id}]).map(row=>savedSingle(edit)&&row.item_id===edit.item_id?{...row,quantity:edit.quantity}:row);
 const allowed=edit.existing&&edit.action==='checkpoint'?edit.available_products:undefined;
 const products=[...new Set(ids)].filter(item_id=>!allowed||allowed.some(p=>p.item_id===item_id)).map(item_id=>saved.find(r=>r.item_id===item_id)||allowed?.find(r=>r.item_id===item_id)||{item_id,id:newId(),run_id:newId(),quantity:''});
 const current=products.find(row=>row.item_id===edit.item_id)||products[0];
 return {...edit,...current,add_to_run_id:current?.add_to_run_id,products,item_id:current?.item_id||'',quantity:current?.quantity??'',downtime_item_ids:edit.downtime_item_ids?.filter(id=>ids.includes(id))};
}

export function registerMulti(i18n){
 const resources={
 en:{pm_select_products:'Select at least one product to report.',pm_products:'Products',pm_shared_hint:'The machine, shift and staff are shared. Capture downtime and quantities separately for each product.',pm_quantity_for:'Produced quantity · {{part}}'},
 es:{pm_select_products:'Selecciona al menos un producto para reportar.',pm_products:'Productos',pm_shared_hint:'La máquina, el horario y el personal se comparten. Los paros y las cantidades se capturan por producto.',pm_quantity_for:'Cantidad producida · {{part}}'},
 ko:{pm_select_products:'보고할 제품을 하나 이상 선택하세요.',pm_products:'제품',pm_shared_hint:'기계, 근무 시간, 인원은 공유됩니다. 정지 시간과 수량은 제품별로 입력하세요.',pm_quantity_for:'생산 수량 · {{part}}'}
 };
 for(const [lang,values] of Object.entries(resources))i18n.addResourceBundle(lang,'translation',values,true,true);
}


// A complete physical cut set is displayed once; each row keeps its own item ID.
const cutParts=new Set(['BT05CA100A0FCL2','BT05CA100A0FCL3','BT05CA100A0FCL4']);
export const cutLabel='BT05CA100A0FCL2-4';
export const cutDescription='CPT CTR NO.2-4 FAMILY PAD FOAMING';
export function groupedReportRows(rows=[],items=[],fields=[]){
 const part=r=>r.part_number||items.find(i=>i.id===r.item_id)?.part_number;
 const members=rows.filter(r=>cutParts.has(part(r)));
 const complete=members.length===3&&new Set(members.map(part)).size===3&&fields.every(k=>members.every(r=>String(r[k]??'')===String(members[0][k]??'')));
 return rows.flatMap(r=>complete&&members.includes(r)?r===members[0]?[{...r,groupIds:members.map(m=>m.item_id),groupLabel:cutLabel+' · '+cutDescription}]:[]:[{...r,groupIds:[r.item_id]}]);
}
export function groupQuantity(edit,patch,items){
 const updated=changeDailyShared(edit,patch);
 const fields=['machine_quantity','scrap_quantity','rework_quantity','rework_completed','carryover_quantity'];
 const values=Object.fromEntries(Object.entries(patch).filter(([k])=>fields.includes(k)));
 const group=groupedReportRows(dailyProducts(edit),items,fields).find(r=>r.groupIds.includes(edit.item_id));
 if(!group||group.groupIds.length!==3||!Object.keys(values).length)return updated;
 return {...updated,products:dailyProducts(updated).map(r=>pick(group.groupIds.includes(r.item_id)?{...r,...values}:r))};
}
export const turntableCode=station=>{
 const match=String(station?.name||station?.code||station||'').match(/T\s*\/\s*T\s*#?\s*(\d+)/i)||String(station?.code||station||'').match(/^N-FOA0*(\d+)$/i);
 return match?'TT'+Number(match[1]):'';
};

