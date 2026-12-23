import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/inventory/shippingPacking.js',import.meta.url),'utf8');
const {redistributeBoxes,splitBoxes,removeBoxes,blankAllocation,packingValid}=await import('data:text/javascript;base64,'+Buffer.from(source.slice(source.indexOf('export function blankAllocation'),source.indexOf('export function useShippingPacking'))).toString('base64'));
const line={cantidad_cajas:60,options:[{option_id:'r',materials:[{id:'r'}]},{option_id:'e',materials:[{id:'e'}]}]};
const sum=rows=>rows.reduce((n,r)=>n+Number(r.boxes),0);
let rows=splitBoxes(line,[{...blankAllocation(60),option_id:'r',material_id:'r'}]);
assert.deepEqual(rows.map(r=>Number(r.boxes)),[59,1]);
rows=redistributeBoxes(line,rows,1,'20');assert.equal(sum(rows),60);assert.equal(Number(rows[0].boxes),40);
rows[1]={...rows[1],option_id:'e',material_id:'e'};assert.equal(packingValid(line,rows),true);
rows=redistributeBoxes(line,rows,1,'100');assert.equal(sum(rows),60);assert.equal(Number(rows[0].boxes),1);
rows=redistributeBoxes(line,rows,1,'');assert.equal(packingValid(line,rows),false);
rows=redistributeBoxes(line,rows,1,'30');assert.equal(sum(rows),60);
rows=removeBoxes(line,rows,1);assert.equal(Number(rows[0].boxes),60);
for(let total=1;total<=60;total++){
 let line={cantidad_cajas:total}, rows=[blankAllocation(total)];
 for(let i=0;i<total;i++){rows=splitBoxes(line,rows);assert.equal(sum(rows),total);assert.ok(rows.every(r=>Number(r.boxes)>0));}
 while(rows.length>1){rows=removeBoxes(line,rows,rows.length-1);assert.equal(sum(rows),total);}
}
console.log('Packing allocation tests passed');
