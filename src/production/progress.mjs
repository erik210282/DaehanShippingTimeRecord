import {mergeShiftEvents} from './automaticBreaks.mjs';
import {localDate,localStart,dayRange,liveKpis} from './live.mjs';
import {downtimeSchedule} from './capture.mjs';

export const effectiveShiftHours=hours=>Number(hours)===10?9.3:7.5;
export function uphTarget(target){return Number(target.target_8h||0)/7.5;}
export function synchronizedTargets(target,key,value){
 const n=Number(value),uph=key==='target_10h'?n/9.3:n/7.5;
 return {...target,[key]:value,...(Number.isFinite(uph)&&uph>0?{[key==='target_10h'?'target_8h':'target_10h']:String(Number((uph*(key==='target_10h'?7.5:9.3)).toFixed(4)))}:{})};
}
export function eventsInEditor(run){return (run?mergeShiftEvents(run.started_at,run.closed_at||new Date(),run.downtime_events||[]):[]).map(d=>({...d,...(['break','lunch'].includes(d.type)?{auto_minutes:(new Date(d.end_at)-new Date(d.start_at))/60000}:{}),start_time:new Date(d.start_at).toTimeString().slice(0,5),end_time:new Date(d.end_at).toTimeString().slice(0,5)}));}
export function progressCapture(edit,now=new Date()){
 const start=edit.started_at||localStart(edit.date,edit.time);
 const finishDay=new Date(start);if(edit.ends_next_day)finishDay.setDate(finishDay.getDate()+1);
 const end=edit.action==='finish'?localStart(edit.finish_date||localDate(finishDay),edit.finish_time):edit.recorded_at||now.toISOString();
 if(!start||!end||new Date(end)<=new Date(start)||new Date(end)>now)return {error:'pl_finish_invalid'};
 const a=new Date(start),b=new Date(end),report={start_time:a.toTimeString().slice(0,5),end_time:b.toTimeString().slice(0,5),ends_next_day:localDate(a)!==localDate(b),production_date:localDate(a),downtime_events:edit.downtime_events||[]};
 const schedule=downtimeSchedule(report);
 if(report.downtime_events.length&&schedule.error)return {error:schedule.error};
 const events=schedule.events.map(({_downtime_key,...d})=>{
  const first=new Date(a);if(d.start_time<a.toTimeString().slice(0,5))first.setDate(first.getDate()+1);
  const last=new Date(a);if(d.end_time<a.toTimeString().slice(0,5))last.setDate(last.getDate()+1);
  return {...d,type:d.type,note:d.note||'',start_at:localStart(localDate(first),d.start_time),end_at:localStart(localDate(last),d.end_time)};
 });
 return {start,end,events,report:{...report,downtime_events:schedule.events}};
}
export function stoppedMinutes(run,from,to,unplannedOnly=false){
 const a=new Date(from).getTime(),b=new Date(to).getTime();
 return mergeShiftEvents(run.started_at,to,run.downtime_events||[]).reduce((sum,d)=>{
  if(unplannedOnly&&(d.type==='inactive'||d.planned===true||['break','lunch'].includes(d.type)))return sum;
  return sum+Math.max(0,Math.min(b,new Date(d.end_at).getTime())-Math.max(a,new Date(d.start_at).getTime()))/60000;
 },0);
}
export function runHours(run,at=new Date()){
 const end=new Date(Math.min(new Date(at).getTime(),run.closed_at?new Date(run.closed_at).getTime():Infinity));
 const elapsed=Math.max(0,(end-new Date(run.started_at))/3600000);
 const inactive=(run.downtime_events||[]).filter(d=>d.type==='inactive').reduce((sum,d)=>sum+Math.max(0,Math.min(+end,+new Date(d.end_at))-Math.max(+new Date(run.started_at),+new Date(d.start_at)))/3600000,0);
 return {elapsed:Math.max(0,elapsed-inactive),working:Math.max(0,elapsed-stoppedMinutes(run,run.started_at,end)/60),downtime:stoppedMinutes(run,run.started_at,end,true)};
}
export function progressRate(run,at,quantity){
 const hours=runHours(run,at).working;return hours>0?Number(quantity||0)/hours:0;
}
export function adjustedTarget(run,at=new Date()){
 return run.shift_target===null?null:Number(run.shift_target||0)/effectiveShiftHours(run.shift_hours)*runHours(run,at).working;
}
// Reporting cadence pauses for lunch and closed-product intervals; other downtime only affects rates.
export function reportingCuts(run,end,closed=true){
 const start=new Date(run.started_at).getTime(),last=new Date(end).getTime();
 const lunches=mergeShiftEvents(run.started_at,end,run.downtime_events||[]).filter(d=>d.type==='lunch'||d.type==='inactive').map(d=>[new Date(d.start_at).getTime(),new Date(d.end_at).getTime()]).sort((a,b)=>a[0]-b[0]);
 const cuts=[start];let previous=start;
 while(previous<last){
  let next=previous+7200000;
  for(const [a,b] of lunches)if(a>=previous&&a<next)next+=Math.max(0,b-Math.max(a,previous));
  if(next>=last){if(!closed)cuts.push(next);break;}
  cuts.push(next);previous=next;
 }
 if(closed&&last>start)cuts.push(last);
 return cuts;
}
export function dashboardTable(runs,checkpoints,day,now=new Date(),endDay=day){
 const first=dayRange(day),last=dayRange(endDay),range=first&&last?{p_from:first.p_from,p_to:last.p_to}:null;if(!range||!runs.length)return {columns:[],rows:[]};
 const dayEnd=new Date(range.p_to).getTime();
 const rows=runs.map(run=>{
  const start=new Date(run.started_at).getTime();
  const reports=checkpoints.filter(c=>c.run_id===run.id&&new Date(c.recorded_at)>=start&&new Date(c.recorded_at)<dayEnd&&new Date(c.recorded_at)<=now).sort((a,b)=>new Date(a.recorded_at)-new Date(b.recorded_at)||String(a.id).localeCompare(String(b.id)));
  const initial=reports.filter(c=>new Date(c.recorded_at).getTime()===start).at(-1),captures=reports.filter(c=>new Date(c.recorded_at).getTime()>start);
  // A final reading uses actual closure even when an earlier partial was captured late.
  const final=run.closed_at&&reports.find(c=>new Date(c.recorded_at).getTime()===new Date(run.closed_at).getTime());
  if(final){reports.splice(reports.indexOf(final),1);reports.push(final);captures.splice(0,captures.length,...reports.filter(c=>new Date(c.recorded_at).getTime()>start));}
  const latest=reports.at(-1),at=latest?.recorded_at||run.period_at||run.latest_at;
  const end=Math.min(dayEnd,run.closed_at?new Date(run.closed_at).getTime():Math.max(new Date(at||run.started_at).getTime(),Math.min(now.getTime(),dayEnd)));
  const quantity=Number(latest?.quantity??run.period_quantity??run.latest_quantity??0);
  const measuredAt=at?new Date(at):new Date(end),measured=runHours(run,measuredAt),expected=adjustedTarget(run,measuredAt),hours=runHours(run,new Date(end));
  // Ordinal positions preserve every capture, even when several fall in the same time window.
  const scheduleEnd=Math.max(start+(captures.length+2)*7200000+(run.downtime_events||[]).filter(d=>d.type==='lunch').reduce((sum,d)=>sum+Math.max(0,new Date(d.end_at)-new Date(d.start_at)),0),...captures.filter(c=>c.report_slot_at).map(c=>new Date(c.report_slot_at).getTime()+7200000));
  const schedule=reportingCuts(run,scheduleEnd,false);
  const cells=[Number(initial?.quantity??0)],recordedTimes=[new Date(start)],labelTimes=[new Date(start)];let cursor=1;
  for(const capture of captures.filter(c=>c!==final)){
   let index=cursor;
   if(capture.report_slot_at)index=schedule.reduce((best,time,k)=>k>0&&Math.abs(time-new Date(capture.report_slot_at))<Math.abs(schedule[best]-new Date(capture.report_slot_at))?k:best,1);
   while(cells[index]!=null)index++;
   while(cells.length<=index){cells.push(null);recordedTimes.push(null);labelTimes.push(null);}
   cells[index]=Number(capture.quantity);recordedTimes[index]=new Date(capture.recorded_at);labelTimes[index]=new Date(capture.report_slot_at||capture.recorded_at);cursor=index+1;
  }
  return {run,latest,quantity,efficiency:expected==null?null:expected>0?quantity*100/expected:0,average:measured.working>0?quantity/measured.working:0,target:run.shift_target===null?null:Number(run.shift_target||0)/effectiveShiftHours(run.shift_hours),expected,...hours,
   cells,recordedTimes,labelTimes,assignedSlots:captures.some(c=>c.report_slot_at),
   final,scheduledTimes:schedule.map(at=>new Date(at))};
 });
 const count=Math.max(...rows.map(row=>row.cells.length)),hasFinal=rows.some(row=>row.final);
 for(const row of rows){while(row.cells.length<count){row.cells.push(null);row.recordedTimes.push(null);row.labelTimes.push(null);}if(hasFinal){row.cells.push(row.final?Number(row.final.quantity):null);row.recordedTimes.push(row.final?new Date(row.final.recorded_at):null);row.labelTimes.push(row.final?new Date(row.final.recorded_at):null);}}
 const columns=Array.from({length:count+(hasFinal?1:0)},(_,index)=>{const times=rows.map(row=>row.labelTimes[index]?.getTime()??(row.assignedSlots&&!(hasFinal&&index===count)?row.scheduledTimes[index]?.getTime():null)).filter(at=>at!=null);return {index,final:hasFinal&&index===count,time:times.length&&times.every(at=>at===times[0])?new Date(times[0]):null};});

 return {columns,rows};
}
export function dashboardColumnLabel(column,t,language){
 const label=t(column.final?'pl_final_report':column.index===0?'pl_report_start':column.index===1?'pl_first_report':'pl_numbered_report',{number:column.index});
 return label+(column.time?' ('+column.time.toLocaleTimeString(language,{hour:'numeric',minute:'2-digit'})+')':'');
}

