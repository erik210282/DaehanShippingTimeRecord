const text = v => String(v && typeof v==='object' && 'result' in v ? v.result ?? '#FORMULA' : v ?? '').trim();
const normalize = key => key.toLowerCase().replace(/[\s_]+/g,'');
const types=['returnable','expendable'];
const label=type=>type==='returnable'?'Returnable':'Expendable';
const capacityHeader=(type,index)=>label(type)+' Pieces/Box'+(index?' '+(index+1):'');
const boxesHeader=(type,index)=>label(type)+' Boxes'+(index?' '+(index+1):'');
const palletCapacityHeader=(type,index)=>label(type)+' Boxes/Pallet'+(index?' '+(index+1):'');
const palletsHeader=(type,index)=>label(type)+' Pallets'+(index?' '+(index+1):'');
const multiplier=o=>Math.max(1,Number(o.boxes_per_pallet)||1);
const keyFor=(type,cap,m)=>type+':'+cap+(m>1?':'+m:'');
const optionsFor=(options,id,type)=>[...new Map(options.filter(o=>o.item_id===id&&o.packing_type===type&&Number(o.pieces_per_box)>0).map(o=>{const cap=Number(o.pieces_per_box),m=multiplier(o);return [keyFor(type,cap,m),{cap,m}];})).values()].sort((a,b)=>a.cap-b.cap||a.m-b.m);
export function fgCountTemplate(items,options,quantity){
 const slots=Object.fromEntries(types.map(type=>[type,Math.max(1,...items.map(i=>optionsFor(options,i.id,type).length))]));
 const headers=['Part Number','Name','Unit','Current Quantity','Physical Quantity'];
 const hasPallet=(type,index)=>items.some(i=>(optionsFor(options,i.id,type)[index]?.m||1)>1);
 for(const type of types)for(let j=0;j<slots[type];j++){headers.push(capacityHeader(type,j));if(hasPallet(type,j))headers.push(palletCapacityHeader(type,j));headers.push(boxesHeader(type,j));if(hasPallet(type,j))headers.push(palletsHeader(type,j));}
 const rows=items.map(i=>{
  const row={'Part Number':i.part_number,Name:i.part_name||i.description,Unit:i.uom,'Current Quantity':quantity(i.id),'Physical Quantity':''};
  for(const type of types){const capacities=optionsFor(options,i.id,type);for(let j=0;j<slots[type];j++){row[capacityHeader(type,j)]=capacities[j]?.cap??'';if(hasPallet(type,j))row[palletCapacityHeader(type,j)]=capacities[j]?.m??'';row[boxesHeader(type,j)]='';if(hasPallet(type,j))row[palletsHeader(type,j)]='';}}
  return row;
 });
 return {headers,rows};
}
export function parsePhysicalCount(rows, items, t, {area,packingOptions=[],quantity=()=>0}={}) {
 const next = {}, issues = [];
 for (let k = 0; k < rows.length; k++) {
  const r=rows[k], normalized=Object.fromEntries(Object.entries(r).map(([a,b])=>[normalize(a),b]));
  const pn=text(r['Part Number']??r.part_number??r.Parte??r.Part??r[t('inv_part')]??normalized.partnumber).toUpperCase();
  const raw=text(r['Physical Quantity']??r.physical_quantity??r.Fisico??r.Físico??r.Physical??r[t('inv_physical')]??normalized.physicalquantity);
  const cells=Object.keys(normalized).filter(key=>/^(returnable|expendable)(boxes|pallets)\d*$/.test(key));
  const slots=[...new Set(cells.map(key=>key.replace(/(boxes|pallets)/,'|')))];
  const packingEntered=cells.some(key=>text(normalized[key])!==''&&(text(normalized[key])!=='0'||text(normalized[key.replace(/(boxes|pallets)/,'pieces/box')])!==''));
  if (!pn && !raw && !packingEntered) continue;
  const item=items.find(i=>i.part_number.toUpperCase()===pn);
  if (!item) { issues.push(t('inv_unknown_part',{part:pn||String(k+2)})); continue; }
  if (raw===''&&!packingEntered) continue;
  const unit=text(r.Unit??r.UOM??r[t('inv_unit')]);
  const invalid=()=>issues.push(t('count_invalid_row',{row:k+2,part:pn}));
  if (unit&&unit.toUpperCase()!==item.uom.toUpperCase()) {invalid();continue;}
  if (next[item.id]!==undefined) { issues.push(t('count_duplicate',{part:pn})); continue; }
  if(packingEntered){
   if(area!=='FG'){invalid();continue;}
   const expected=Number(quantity(item.id)),baseline=text(normalized.currentquantity);
   if(baseline!==''&&(!Number.isFinite(Number(baseline))||Number(baseline)!==expected)){issues.push(t('inv_packing_count_stale')+' ('+pn+')');continue;}
   const packing={};let valid=true;
   for(const slot of slots){
    const [type,suffix]=slot.split('|');
    const capacityText=text(normalized[type+'pieces/box'+suffix]),multiplierText=text(normalized[type+'boxes/pallet'+suffix]);
    const boxText=text(normalized[type+'boxes'+suffix]),palletText=text(normalized[type+'pallets'+suffix]);
    if(!capacityText&&(boxText===''||boxText==='0')&&(palletText===''||palletText==='0'))continue;
    const cap=Number(capacityText),m=multiplierText===''?1:Number(multiplierText),id=keyFor(type,cap,m);
    // Once any valid packing field is entered, blank quantities for configured options count as zero.
    const entered=m>1?palletText:boxText,other=m>1?boxText:palletText,units=entered===''?0:Number(entered);
    if(!capacityText||!Number.isSafeInteger(m)||m<1||!optionsFor(packingOptions,item.id,type).some(o=>o.cap===cap&&o.m===m)||(other!==''&&other!=='0')||!Number.isSafeInteger(units)||units<0||packing[id]){valid=false;break;}
    packing[id]={packing_type:type,pieces_per_box:cap,boxes_per_pallet:m,boxes:String(units)};
   }
   const required=types.flatMap(type=>optionsFor(packingOptions,item.id,type).map(o=>keyFor(type,o.cap,o.m)));
   if(!required.length||required.some(id=>!packing[id])||Object.keys(packing).length!==required.length)valid=false;
   const total=raw===''?expected:Number(raw);
   if(!Number.isSafeInteger(total)||total<0||Object.values(packing).reduce((n,p)=>n+Number(p.boxes)*p.pieces_per_box*multiplier(p),0)>total)valid=false;
   if(!valid){issues.push(t('inv_packing_count_invalid')+' ('+pn+')');continue;}
   next[item.id]={physical_quantity:String(total),expected_total:expected,packing};
  }else{
   const number=Number(raw);
   if(!Number.isFinite(number)||number<0){invalid();continue;}
   next[item.id]=String(number);
  }
 }
 if (issues.length) throw Error(issues.slice(0,10).join('\n'));
 if (!Object.keys(next).length) throw Error(t('inv_file_empty'));
 return next;
}

