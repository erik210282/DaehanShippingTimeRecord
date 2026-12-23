const words={
 fg_total:['Disponible Total','Total Available','총 가용 수량'],
 fg_returnable:['Empaque Retornable','Returnable Packing','반환용 포장'],
 fg_expendable:['Empaque Expendable','Expendable Packing','일회용 포장'],
 fg_unpacked:['Material Sin Empacar','Unpacked Material','미포장 자재'],
 fg_packing_hint:['Material sin empacar incluye el saldo que no tiene empaque identificado. Los saldos negativos indican diferencias de registro.','Unpacked material includes stock without a recorded packing type. Negative balances indicate recording discrepancies.','미포장 자재에는 포장 유형이 기록되지 않은 재고가 포함됩니다. 음수는 기록 차이를 의미합니다.'],
 dispatch_select:['Seleccionar IDX','Select IDX','IDX 선택'],
 dispatch_date:['Fecha de salida','Ship Date','출하일'],
 dispatch_instruction:['Selecciona los IDX con LOAD finalizado y empaque guardado en el BOL. Se descontará por FIFO y tipo de empaque.','Select IDXs with completed LOAD and saved BOL packing. Stock is deducted by FIFO and packing type.','LOAD 완료 및 BOL 포장이 저장된 IDX를 선택하세요. 포장 유형별 FIFO로 재고가 차감됩니다.'],
 dispatch_missing:['{{count}} IDX sin empaque completo en el BOL.','{{count}} IDXs missing complete BOL packing.','BOL 포장이 완료되지 않은 IDX {{count}}개.'],
 dispatch_batch:['Confirmar Envíos ({{count}})','Confirm Shipments ({{count}})','출하 확인 ({{count}})'],
 dispatch_bol_required:['Falta el empaque del BOL: {{idx}}.','BOL packing is missing: {{idx}}.','BOL 포장 누락: {{idx}}.'],
 dispatch_confirmed:['El IDX ya está confirmado: {{idx}}.','IDX already confirmed: {{idx}}.','이미 확인된 IDX: {{idx}}.'],
 dispatch_invalid:['Selecciona de 1 a 100 IDX válidos y una fecha de salida válida.','Select 1 to 100 valid IDXs and a valid ship date.','유효한 IDX 1~100개와 출하일을 선택하세요.'],
};
export function registerDispatchBatch(i18n){['es','en','ko'].forEach((lang,index)=>i18n.addResourceBundle(lang,'translation',Object.fromEntries(Object.entries(words).map(([key,values])=>[key,values[index]])),true,true));}
export function pendingDispatchGroups(lines,finished,confirmed,filters={},items=[]){
 const done=new Set(confirmed.map(d=>d.idx)),loaded=new Set(finished),groups=new Map(),parts=new Set(filters.parts||[]),itemByPart=new Map(items.map(i=>[i.part_number,i.id])),search=String(filters.search||'').trim().toLowerCase();
 for(const line of lines)if(loaded.has(line.idx)&&!done.has(line.idx)){if(!groups.has(line.idx))groups.set(line.idx,[]);groups.get(line.idx).push(line);}
 return [...groups].flatMap(([idx,rows])=>{
  if(parts.size&&!rows.some(l=>parts.has(itemByPart.get(l.productos?.part_number))))return [];
  if(search&&![idx,...rows.flatMap(l=>[l.productos?.part_number,l.productos?.nombre])].join(' ').toLowerCase().includes(search))return [];
  return [{idx,ready:rows.every(l=>!!l.packing_saved_at),boxes:rows.reduce((n,l)=>n+Number(l.cantidad_cajas||0),0)}];
 });
}
export function dispatchBatchError(error,t){const message=String(error?.message||error||'');const match=message.match(/^(sp_bol_required|sp_confirmed|sp_invalid)(?::\s*(.*))?$/);return match?t({sp_bol_required:'dispatch_bol_required',sp_confirmed:'dispatch_confirmed',sp_invalid:'dispatch_invalid'}[match[1]],{idx:match[2]||''}):message;}
