import {automaticEnd} from './live.mjs';
import {workstationOptions} from './supply.mjs';
export function closingStationOptions(stations,snapshot,runs,selected,separatorLabel,now=new Date()){
 const merged=[...new Map([...(snapshot.runs||[]),...runs].map(r=>[r.id||r.station_code+':'+r.item_id,r])).values()];
 const open=merged.filter(r=>!r.closed_at&&!r.deleted_at&&(!r.started_at||new Date(r.started_at)<=now));
 const codes=new Set(open.map(r=>r.station_code));
 return workstationOptions(stations,{...snapshot,runs:open,schedules:[],preferred_stations:(snapshot.preferred_stations||[]).filter(s=>codes.has(s.station_code))},'',selected,separatorLabel,now);
}
export function closingProducts(runs,items,station,now=new Date()){
 return runs.filter(r=>r.station_code===station&&!r.closed_at&&!r.deleted_at&&r.can_continue!==false&&new Date(r.started_at)<=now).map(r=>{
  const item=items.find(i=>i.id===r.item_id);
  return {item_id:r.id,run:r,part_number:item?.part_number||r.item_id,name:item?.productos?.nombre||item?.part_name||item?.description||''};
 });
}
export function quickFinishSubmission(products,quantities,request,newId,now=new Date(),finishTime){
 if(!products.length)return {error:'qp_no_open_line'};
 if(products.some(p=>!/^\d{1,12}$/.test(quantities[p.item_id]??'')||Number(quantities[p.item_id])<Number(p.run.latest_quantity||0)))return {error:'pl_quantity_invalid'};
 let end=new Date(now);
 if(finishTime!==undefined){
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(finishTime))return {error:'pl_finish_invalid'};
  if(finishTime!==now.toTimeString().slice(0,5)){
   const dates=products.map(p=>automaticEnd(p.run.started_at,finishTime));
   if(dates.some(d=>!d||d!==dates[0]))return {error:'pl_finish_invalid'};
   end=new Date(dates[0]);
  }
 }
 if(products.some(p=>end<=new Date(p.run.started_at)||p.run.latest_at&&end<new Date(p.run.latest_at)))return {error:'pl_finish_invalid'};
 const finished_at=end.toISOString(),timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 return {action:'finish_batch',payload:{products:products.map(p=>({id:newId(),capture_group_id:request,run_id:p.run.id,item_id:p.run.item_id,quantity:quantities[p.item_id],finished_at,timezone}))}};
}
