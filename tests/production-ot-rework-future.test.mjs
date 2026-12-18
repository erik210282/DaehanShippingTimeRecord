import assert from 'node:assert/strict';
import {reportMetrics} from '../src/production/model.mjs';
import {validateExtra} from '../src/production/dailyDetails.mjs';
import {dailyProductOptions,openCapture} from '../src/production/multi.mjs';
import {quickFinishSubmission} from '../src/production/quickFinish.mjs';
import {stationProductSummary} from '../src/production/machineReports.mjs';
const report={station_code:'W',item_id:'part',start_time:'06:00',end_time:'14:30',people:2,machine_quantity:516,scrap_quantity:3,rework_quantity:50,downtime_events:[{type:'break',minutes:15},{type:'break',minutes:15},{type:'lunch',minutes:20}],break_work:[{minutes:75,people:1}]};
assert.equal(validateExtra(report),null);
for (const [mode,good,signed] of [[null,513,0],[true,563,50],[false,463,-50]]) {const row={...report,rework_completed:mode};const m=reportMetrics(row);assert.equal(m.good,good);assert.equal(m.machine,460);assert.equal(m.breaks,50);assert.equal(m.laborHours,460*2/60+75/60);assert.equal(stationProductSummary([row])[0].products[0].rework_quantity,signed);}
const runs=[{id:'r',session_id:'s',station_code:'W',item_id:'p',closed_at:'2026-12-17T14:30:00Z'},{id:'r2',session_id:'s',station_code:'W',item_id:'p2',closed_at:'2026-12-17T14:30:00Z'},{id:'r3',session_id:'s',station_code:'W',item_id:'p3'}];
const row={id:'x',station_code:'W',item_id:'p',live_run_id:'r',production_date:'2026-12-17',status:'draft',progress_draft:true,rework_completed:false,rework_quantity:0};const edit=openCapture(row,[row],runs);assert.deepEqual(dailyProductOptions(edit,runs),['p','p2']);assert.equal(edit.rework_completed,null);
const close=(start,now,end)=>quickFinishSubmission([{item_id:'r',run:{id:'r',item_id:'p',started_at:start.toISOString(),latest_quantity:5}}],{r:'570'},'request',()=> 'id',now,end);
assert.equal(close(new Date(2026,11,17,6),new Date(2026,11,17,15,47),'16:30').payload.products[0].finished_at,new Date(2026,11,17,16,30).toISOString());
assert.equal(close(new Date(2026,11,17,18),new Date(2026,11,17,23,47),'02:30').payload.products[0].finished_at,new Date(2026,11,18,2,30).toISOString());
console.log('PASS independent OT, neutral and signed rework, closed line parts and future day/night finishes');
