import {localStart} from './live.mjs';
import {productPlanHours,machinePlanHours,validPlanHours} from './machineBom.mjs';
export function shiftPlanPayload(edit){
 return {id:edit.id,schedule_id:edit.schedule_id,schedule_version:edit.schedule_version,
 started_at:localStart(edit.date,edit.time),shift_hours:edit.shift_hours,
 planned_hours:edit.planned_hours||edit.shift_hours,
 stations:edit.stations.map(row=>({station_code:row.station_code,item_ids:row.item_ids,
 started_at:localStart(edit.date,row.custom_time??edit.time),
 planned_hours:machinePlanHours(row,edit),product_hours:productPlanHours(row,edit)}))};
}
function plantDay(value){
 const date=new Date(value);
 if(!Number.isFinite(+date))return '';
 const fields=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(p=>[p.type,p.value]));
 return fields.year+'-'+fields.month+'-'+fields.day;
}
export function shiftPlanProblem(plan,now=new Date()){
 if(!plan.started_at||![8,10].includes(Number(plan.shift_hours))||!plan.stations.length||plan.stations.length>30||
 new Set(plan.stations.map(r=>r.station_code)).size!==plan.stations.length||
 plan.stations.some(r=>!r.station_code||!r.item_ids?.length||!r.started_at||
 !Number.isFinite(Number(r.planned_hours))||Number(r.planned_hours)<0.5||Number(r.planned_hours)>24||Object.values(r.product_hours||{}).some(h=>!validPlanHours(h))))return 'pl_start_invalid';
 const today=plantDay(now);
 if([plan.started_at,...plan.stations.map(r=>r.started_at)].some(value=>!plantDay(value)))return 'pl_start_invalid';
 if(plan.stations.some(row=>plantDay(row.started_at)<today))return 'ps_shift_date_past';
 return '';
}

