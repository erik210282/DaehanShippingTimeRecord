import assert from 'node:assert/strict';
import {closingProducts,quickFinishSubmission} from '../src/production/quickFinish.mjs';
const now=new Date('2026-12-01T20:15:45Z'),base={station_code:'A',started_at:'2026-12-01T18:00:00Z',latest_quantity:100};
const runs=[{...base,id:'r1',item_id:'p1'},{...base,id:'r2',item_id:'p2'},{...base,id:'closed',closed_at:now.toISOString()},{...base,id:'deleted',deleted_at:now.toISOString()},{...base,id:'future',started_at:'2026-12-02T18:00:00Z'},{...base,id:'other',station_code:'B'},{...base,id:'blocked',can_continue:false}];
const products=closingProducts(runs,[{id:'p1',part_number:'PART-1',part_name:'Front'},{id:'p2',part_number:'PART-2',part_name:'Rear'}],'A',now);assert.deepEqual(products.map(p=>p.item_id),['r1','r2']);
let id=0;const result=quickFinishSubmission(products,{r1:'125',r2:'150'},'request',()=>String(++id),now);assert.equal(result.action,'finish_batch');assert.equal(result.payload.products.length,2);assert.deepEqual(result.payload.products.map(p=>p.finished_at),[now.toISOString(),now.toISOString()]);assert.equal(result.payload.products[0].item_id,'p1');assert.equal(result.payload.products[0].downtime_events,undefined);
assert.equal(quickFinishSubmission(products,{r1:'99',r2:'150'},'request',()=>'',now).error,'pl_quantity_invalid');assert.equal(quickFinishSubmission([],{},'request',()=>'',now).error,'qp_no_open_line');
console.log('PASS close all current products, precise common end time, monotonic final counts and server-held downtime');
