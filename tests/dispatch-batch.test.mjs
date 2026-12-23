import assert from 'node:assert/strict';
import {pendingDispatchGroups,dispatchBatchError} from '../src/inventory/dispatchBatch.mjs';
const lines=[
 {idx:'IDX 1',packing_saved_at:'2026-12-22',cantidad_cajas:3,productos:{part_number:'A',nombre:'One'}},
 {idx:'IDX 1',packing_saved_at:'2026-12-22',cantidad_cajas:1,productos:{part_number:'B',nombre:'Two'}},
 {idx:'IDX 2',packing_saved_at:null,cantidad_cajas:1,productos:{part_number:'B'}},
 {idx:'IDX 3',packing_saved_at:'2026-12-22',cantidad_cajas:2,productos:{part_number:'C'}},
 {idx:'IDX 4',packing_saved_at:'2026-12-22',cantidad_cajas:2,productos:{part_number:'D'}},
];
const finished=['IDX 1','IDX 2','IDX 3'],confirmed=[{idx:'IDX 3'}],items=[{id:'b',part_number:'B'}];
assert.deepEqual(pendingDispatchGroups(lines,finished,confirmed,{},items),[{idx:'IDX 1',ready:true,boxes:4},{idx:'IDX 2',ready:false,boxes:1}]);
assert.deepEqual(pendingDispatchGroups(lines,finished,confirmed,{search:'One'},items).map(x=>x.idx),['IDX 1']);
assert.equal(pendingDispatchGroups(lines,finished,confirmed,{parts:['b']},items).length,2);
assert.equal(dispatchBatchError(Error('sp_bol_required: IDX 2'),(key,params)=>key+': '+params.idx),'dispatch_bol_required: IDX 2');
console.log('Dispatch batch includes only completed, unconfirmed IDXs and requires complete BOL packing: OK');
