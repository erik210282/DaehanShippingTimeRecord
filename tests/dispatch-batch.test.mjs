import assert from 'node:assert/strict';
import {pendingDispatchGroups,dispatchBatchError,dispatchPage,dispatchRevisionPayload,dispatchRevisionError} from '../src/inventory/dispatchBatch.mjs';
const lines=[
 {idx:'IDX 1',packing_saved_at:'2026-12-22',cantidad_cajas:3,productos:{part_number:'A',nombre:'One'}},
 {idx:'IDX 1',packing_saved_at:'2026-12-22',cantidad_cajas:1,productos:{part_number:'B',nombre:'Two'}},
 {idx:'IDX 2',packing_saved_at:null,cantidad_cajas:1,productos:{part_number:'B'}},
 {idx:'IDX 3',packing_saved_at:'2026-12-22',cantidad_cajas:2,productos:{part_number:'C'}},
 {idx:'IDX 4',packing_saved_at:'2026-12-22',cantidad_cajas:2,productos:{part_number:'D'}},
];
const finished=[{idx:'IDX 1',hora_fin:'2026-12-22T18:00:00Z'},{idx:'IDX 2',hora_fin:'2026-12-22T03:00:00Z'},{idx:'IDX 3',hora_fin:'2026-12-22T18:00:00Z'},{idx:'IDX 5',hora_fin:'2026-12-20T18:00:00Z'}],confirmed=[{idx:'IDX 3'}],items=[{id:'b',part_number:'B'}];
const grouped=pendingDispatchGroups(lines,finished,confirmed,{},items);
assert.deepEqual(grouped.map(({idx,status,ready,boxes,date})=>({idx,status,ready,boxes,date})),[
 {idx:'IDX 1',status:'ready',ready:true,boxes:4,date:'2026-12-22'},
 {idx:'IDX 2',status:'missing_bol',ready:false,boxes:1,date:'2026-12-21'},
 {idx:'IDX 5',status:'missing_lines',ready:false,boxes:0,date:'2026-12-20'}
]);
assert.deepEqual(pendingDispatchGroups(lines,finished,confirmed,{from:'2026-12-22',to:'2026-12-22'},items).map(x=>x.idx),['IDX 1']);
assert.equal(dispatchPage(grouped,10,2).current,2);
assert.deepEqual(dispatchPage(grouped,2,2).rows.map(x=>x.idx),['IDX 5']);
assert.deepEqual(pendingDispatchGroups(lines,finished,confirmed,{search:'One'},items).map(x=>x.idx),['IDX 1']);
assert.equal(pendingDispatchGroups(lines,finished,confirmed,{parts:['b']},items).length,2);
assert.equal(dispatchBatchError(Error('sp_bol_required: IDX 2'),(key,params)=>key+': '+params.idx),'dispatch_bol_required: IDX 2');
console.log('Dispatch batch includes only completed, unconfirmed IDXs and requires complete BOL packing: OK');


const shipped={idx:'IDX 3',ship_date:'2026-12-22',confirmed_at:'2026-12-22T18:30:00.123456+00:00'};
assert.deepEqual(dispatchRevisionPayload(shipped,'edit_date','2026-12-21',' correct date '),{p_idx:'IDX 3',p_confirmed_at:shipped.confirmed_at,p_old_date:'2026-12-22',p_action:'edit_date',p_date:'2026-12-21',p_reason:'correct date'});
assert.equal(dispatchRevisionPayload(shipped,'cancel','2026-12-21','not shipped').p_date,null);
assert.throws(()=>dispatchRevisionPayload(shipped,'cancel',null,'   '),/sp_revision_invalid/);
assert.throws(()=>dispatchRevisionPayload(shipped,'edit_date','', 'correction'),/sp_revision_invalid/);
assert.equal(dispatchRevisionError(Error('sp_revision_count'),k=>k),'sp_revision_count');
assert(pendingDispatchGroups(lines,finished,[],{},items).some(x=>x.idx==='IDX 3'));
console.log('Dispatch revision controls passed');
