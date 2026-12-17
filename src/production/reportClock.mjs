import {localDate,localStart,productionDate} from './live.mjs';
export function reportClock(value){const stamp=value===undefined?new Date():new Date(value);if(value===undefined)stamp.setSeconds(0,0);return {report_date:localDate(stamp),report_time:stamp.toTimeString().slice(0,5),report_clock_original:stamp.toISOString()};}
export function reportClockValue(edit,now=new Date()){if(edit.report_date===undefined&&edit.report_time===undefined)return edit.recorded_at||now.toISOString();const result=localStart(edit.report_date,edit.report_time);if(!result)return null;if(edit.report_clock_original){const original=reportClock(edit.report_clock_original);if(original.report_date===edit.report_date&&original.report_time===edit.report_time)return edit.report_clock_original;}return result;}
export function checkpointEditor(checkpoint){return {action:'edit_checkpoint',id:checkpoint.id,run_id:checkpoint.run_id,quantity:String(checkpoint.quantity),turns:checkpoint.turns==null?undefined:String(checkpoint.turns),recorded_at:checkpoint.recorded_at,submitted_at:checkpoint.submitted_at,...reportClock(checkpoint.recorded_at),existing:true};}
export function dailyReportClock(now=new Date()){return {production_date:productionDate(now),start_calendar_date:localDate(now),end_time:now.toTimeString().slice(0,5)};}


