import {reportClock,reportClockValue} from './reportClock.mjs';
import {selectedDowntime,applySelectedDowntime} from './downtimeSelection.mjs';
export {affectedIds} from './downtimeSelection.mjs';
import {localDate,localStart} from './live.mjs';
import {eventsInEditor,progressCapture} from './progress.mjs';
export function activeFirst(runs=[]){return runs.map((run,index)=>({run,index})).sort((a,b)=>Number(!!a.run.closed_at)-Number(!!b.run.closed_at)||a.index-b.index).map(x=>x.run);}
export function liveEditor(run,action,runs,newId,onlyProduct=false,configuredIds=[]){
 const siblings=run&&['checkpoint','finish'].includes(action)?runs.filter(r=>(action==='checkpoint'?r.station_code===run.station_code&&!r.deleted_at&&r.can_continue!==false&&new Date(r.started_at)<=new Date():(r.session_id||r.id)===(run.session_id||run.id))&&!r.closed_at&&!(onlyProduct&&action==='checkpoint'&&r.id!==run.id)):[];
 const available=action==='checkpoint'&&run?siblings.map(r=>({id:newId(),run_id:r.id,item_id:r.item_id,started_at:r.started_at,quantity:'',downtime_events:eventsInEditor(r)})):undefined;
 if(available&&run.session_id&&siblings.some(r=>r.id===run.id)){
  const sessionItems=new Set(runs.filter(r=>r.session_id===run.session_id&&!r.deleted_at).map(r=>r.item_id));
  for(const item_id of configuredIds){
   if(!sessionItems.has(item_id))available.push({item_id,id:newId(),run_id:newId(),started_at:run.started_at,quantity:'',downtime_events:[],add_to_run_id:run.id});
  }
 }
 return {...reportClock(),action,started_at:run?.started_at,finish_time:'',downtime_events:eventsInEditor(run),id:newId(),capture_group_id:newId(),run_id:run?.id||newId(),session_id:run?.session_id||newId(),station_code:run?.station_code||'',item_id:run?.item_id||'',date:run?localDate(run.started_at):localDate(),time:run?new Date(run.started_at).toTimeString().slice(0,5):'',quantity:['checkpoint','finish'].includes(action)?'':String(run?.latest_quantity??''),shift_hours:String(run?.shift_hours??8),existing:!!run,available_products:available,downtime_item_ids:siblings.length?siblings.map(r=>r.item_id):undefined,...(siblings.length>1?{products:siblings.map(r=>({id:newId(),run_id:r.id,item_id:r.item_id,started_at:r.started_at,quantity:'',selected:!onlyProduct||r.id===run.id,downtime_events:eventsInEditor(r)}))}:{})};
}
export function downtimeEditor(edit){return {...edit,downtime_events:selectedDowntime(edit)};}
export function changeProductDowntime(edit,events){return applySelectedDowntime(edit,events);}
export function liveSubmission(edit,now=new Date()){
 const recorded_at=['checkpoint','edit_checkpoint'].includes(edit.action)?reportClockValue(edit,now):undefined;
 if(recorded_at===null||recorded_at&&new Date(recorded_at)>now)return {error:'rp_time_invalid'};
 if(edit.action==='edit_checkpoint')return /^\d{1,12}$/.test(edit.quantity)?{action:edit.action,payload:{...edit,recorded_at}}:{error:'pl_quantity_invalid'};
 const start=edit.action==='edit_run'||!edit.existing?localStart(edit.date,edit.time):undefined;
 if((edit.action==='edit_run'||!edit.existing)&&!start)return {error:'pl_start_invalid'};
 if(edit.action==='edit_run')return {action:edit.action,payload:{...edit,started_at:start}};
 if(edit.action==='checkpoint'&&(!edit.item_id||edit.products?.length===0))return {error:'pm_select_products'};
 const rows=Array.isArray(edit.products)?edit.products.filter(p=>edit.action!=='finish'||p.selected!==false).map(p=>edit.products.length===1?{...p,quantity:edit.quantity}:p):[edit];
 if(!rows.length)return {error:'pl_select_finish'};
 const products=[];
 for(const row of rows){
  if(!/^\d{1,12}$/.test(row.quantity??''))return {error:'pl_quantity_invalid'};
  const merged={...edit,...row,recorded_at,products:undefined,available_products:undefined,add_to_run_id:row.add_to_run_id,started_at:row.started_at||edit.started_at||start,downtime_events:(row.downtime_events??edit.downtime_events??[]).filter(d=>edit.action!=='checkpoint'||!d.automatic)};
  const capture=progressCapture(merged,now);if(capture.error)return capture;
  products.push({...merged,turns:products.length===0?edit.turns:undefined,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,started_at:start,downtime_events:capture.events,...(edit.action==='finish'?{finished_at:capture.end,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone}:{} )});
 }
 return products.length>1?{action:edit.action==='finish'?'finish_batch':'checkpoint_batch',payload:{products}}:{action:edit.action,payload:products[0]};
}


export function sessionForStation(runs,stationCode){return (runs||[]).find(r=>r.station_code===stationCode&&!r.closed_at&&!r.deleted_at);}


