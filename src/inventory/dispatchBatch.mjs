const words={
 dispatch_revision_edit:['Editar','Edit','수정'],
 dispatch_revision_cancel:['Cancelar envío','Cancel shipment','출하 취소'],
 dispatch_revision_close:['Cerrar','Close','닫기'],
 dispatch_revision_reason:['Motivo (obligatorio)','Reason (required)','사유 (필수)'],
 dispatch_revision_edit_hint:['Corrige la fecha de salida. No se modificarán las existencias. Para corregir el empaque, cancela la confirmación y edítalo en pendientes.','Correct the ship date without changing stock. To correct packing, cancel the confirmation and edit it under pending shipments.','재고 변경 없이 출하일을 수정합니다. 포장 수정은 확인을 취소한 후 출하 대기에서 진행하세요.'],
 dispatch_revision_cancel_hint:['Las piezas se devolverán al inventario por su tipo de empaque y el IDX regresará a pendientes. El LOAD y el BOL se conservan. Confirma solo si corresponde devolver estas piezas.','Pieces will be returned to inventory by packing type and the IDX will return to pending shipments. LOAD and BOL are retained. Only confirm if the pieces should be returned.','포장 유형별로 재고가 복원되고 IDX가 출하 대기로 돌아갑니다. LOAD 및 BOL은 유지됩니다. 재고 복원이 필요한 경우에만 확인하세요.'],
 dispatch_revision_save:['Guardar fecha','Save date','날짜 저장'],
 dispatch_revision_confirm_cancel:['Confirmar cancelación','Confirm cancellation','취소 확인'],
 dispatch_revision_edited:['Fecha de envío actualizada.','Ship date updated.','출하일이 수정되었습니다.'],
 dispatch_revision_cancelled:['Confirmación cancelada. El IDX regresó a pendientes.','Confirmation canceled. IDX returned to pending shipments.','출하 확인이 취소되어 출하 대기로 돌아갔습니다.'],
 sp_revision_invalid:['Captura una fecha válida y un motivo.','Enter a valid date and reason.','유효한 날짜와 사유를 입력하세요.'],
 sp_revision_stale:['El envío cambió. Actualiza la página y vuelve a intentarlo.','Shipment changed. Refresh and try again.','출하 정보가 변경되었습니다. 새로 고침 후 다시 시도하세요.'],
 sp_revision_count:['No se puede cancelar: existe un conteo físico posterior o pendiente de este producto. Revisa ese conteo con inventarios.','Cannot cancel: this product has a later or pending physical count. Review the count with inventory.','이 제품의 이후 또는 대기 중인 실사가 있어 취소할 수 없습니다. 재고 실사를 검토하세요.'],
 sp_revision_movements:['Los movimientos del envío no coinciden. Revisa con inventarios antes de continuar.','Shipment movements do not match. Review with inventory before continuing.','출하 재고 이동이 일치하지 않습니다. 재고 담당자에게 확인하세요.'],

 fg_total:['Disponible Total','Total Available','총 가용 수량'],
 fg_returnable:['Empaque Retornable','Returnable Packing','반환용 포장'],
 fg_expendable:['Empaque Expendable','Expendable Packing','일회용 포장'],
 fg_unpacked:['Material Sin Empacar','Unpacked Material','미포장 자재'],
 fg_packing_hint:['Material sin empacar es el remanente WIP de los reportes diarios confirmados. Disponible total es el saldo FG; las diferencias de clasificación de empaque no se consideran remanentes.','Unpacked material is the WIP remainder from posted daily reports. Total available is the FG balance; packing classification discrepancies are not counted as unpacked.','미포장 자재는 확정된 일일 보고서의 재공품 잔량입니다. 총 가용 수량은 완제품 재고이며, 포장 분류 차이는 미포장 잔량에 포함되지 않습니다.'],
 inv_menu_packing:['Empaque','Packing','포장'],
 inv_menu_quality:['Calidad','Quality','품질'],
 inv_menu_shipping:['Shipping','Shipping','출하'],
 inv_menu_counts:['Inventario','Inventory','재고'],
 dispatch_set_packing:['Capturar empaque','Set packing','포장 설정'],
 dispatch_edit_packing:['Editar empaque','Edit packing','포장 수정'],
 quality_quantity:['Cantidad a procesar','Quantity to process','처리 수량'],
 quality_remaining:['Cantidad en cuarentena','Quantity in quarantine','격리 수량'],
 quality_quantity_invalid:['Captura una cantidad válida, mayor a cero y no superior al saldo en cuarentena.','Enter a valid positive quantity no greater than the quarantine balance.','격리 잔량 이하의 양수를 입력하세요.'],
 quality_quantity_changed:['El saldo de cuarentena cambió. Actualiza y vuelve a seleccionar la cantidad.','The quarantine balance changed. Reload and select the quantity again.','격리 잔량이 변경되었으므로 새로 고침 후 수량을 선택하세요.'],
 inv_semi:['Semi Producto (SEMI)','Semi-finished Goods (SEMI)','반제품 (SEMI)'],
 inv_wip_fg_hint:['Remanente de productos terminados pendiente de empacar. Los semiproductos se muestran por separado.','Finished goods awaiting packing. Semi-finished goods are shown separately.','포장 대기 완제품 잔량입니다. 반제품은 별도로 표시됩니다.'],
 dispatch_boxes:['Cajas','Boxes','박스'],
 dispatch_pending:['Envíos pendientes','Pending shipments','출하 대기'],
 dispatch_ready:['Listo para confirmar','Ready to confirm','확인 가능'],
 dispatch_missing_bol:['Falta empaque del BOL','BOL packing missing','BOL 포장 누락'],
 dispatch_missing_lines:['Sin líneas de envío','No shipping lines','출하 라인 없음'],
 dispatch_load_date:['Fecha de carga','Load date','적재일'],
 dispatch_clear:['Limpiar selección','Clear selection','선택 해제'],
 dispatch_selected:['{{count}} seleccionados','{{count}} selected','{{count}}개 선택됨'],
 dispatch_select:['Seleccionar IDX','Select IDX','IDX 선택'],
 dispatch_date:['Fecha de salida','Ship Date','출하일'],
 dispatch_instruction:['Se muestran los IDX con LOAD finalizado y sin confirmar. Captura el empaque faltante aquí; se guarda en el BOL. Solo se pueden confirmar los que tienen empaque completo. El inventario se descuenta por FIFO y tipo de empaque.','All completed, unconfirmed LOAD IDXs are shown. Enter missing packing here; it is saved for the BOL. Only IDXs with complete packing can be confirmed. Stock is deducted by FIFO and packing type.','LOAD 완료 후 미확인 IDX를 표시합니다. 누락된 포장을 여기서 입력하면 BOL에 저장됩니다. 포장이 완료된 IDX만 확인할 수 있으며 포장 유형별 FIFO로 재고가 차감됩니다.'],
 dispatch_missing:['{{count}} IDX sin empaque completo en el BOL.','{{count}} IDXs missing complete BOL packing.','BOL 포장이 완료되지 않은 IDX {{count}}개.'],
 dispatch_batch:['Confirmar Envíos ({{count}})','Confirm Shipments ({{count}})','출하 확인 ({{count}})'],
 dispatch_bol_required:['Falta el empaque del BOL: {{idx}}.','BOL packing is missing: {{idx}}.','BOL 포장 누락: {{idx}}.'],
 dispatch_confirmed:['El IDX ya está confirmado: {{idx}}.','IDX already confirmed: {{idx}}.','이미 확인된 IDX: {{idx}}.'],
 dispatch_excluded:['El IDX {{idx}} quedó fuera del inventario físico y no se puede descontar.','IDX {{idx}} was excluded from the physical inventory baseline and cannot be deducted.','IDX {{idx}}는 실사 기준에서 제외되어 차감할 수 없습니다.'],
 dispatch_invalid:['Selecciona de 1 a 100 IDX válidos y una fecha de salida válida.','Select 1 to 100 valid IDXs and a valid ship date.','유효한 IDX 1~100개와 출하일을 선택하세요.'],
};
export function registerDispatchBatch(i18n){['es','en','ko'].forEach((lang,index)=>i18n.addResourceBundle(lang,'translation',Object.fromEntries(Object.entries(words).map(([key,values])=>[key,values[index]])),true,true));}
export function loadDate(value){
 if(!value)return '';
 const time=new Date(value);if(!Number.isFinite(time.getTime()))return '';
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(time);
 const get=key=>parts.find(p=>p.type===key)?.value;return [get('year'),get('month'),get('day')].join('-');
}
export function pendingDispatchGroups(lines,finished,confirmed,filters={},items=[]){
 const done=new Set(confirmed.map(d=>d.idx)),groups=new Map(),parts=new Set(filters.parts||[]),itemByPart=new Map(items.map(i=>[i.part_number,i.id])),search=String(filters.search||'').trim().toLowerCase();
 for(const entry of finished){const idx=typeof entry==='string'?entry:entry?.idx;if(!idx||done.has(idx)||groups.has(idx))continue;groups.set(idx,{rows:[],date:loadDate(entry?.hora_fin)});}
 for(const line of lines)if(groups.has(line.idx))groups.get(line.idx).rows.push(line);
 return [...groups].flatMap(([idx,{rows,date}])=>{
  if(parts.size&&!rows.some(l=>parts.has(itemByPart.get(l.productos?.part_number))))return [];
  if((filters.from&&(!date||date<filters.from))||(filters.to&&(!date||date>filters.to)))return [];
  if(search&&![idx,...rows.flatMap(l=>[l.productos?.part_number,l.productos?.nombre,l.productos?.descripcion])].join(' ').toLowerCase().includes(search))return [];
  const ready=rows.length>0&&rows.every(l=>!!l.packing_saved_at);
  return [{idx,date,ready,status:ready?'ready':rows.length?'missing_bol':'missing_lines',boxes:rows.reduce((n,l)=>n+Number(l.cantidad_cajas||0),0),parts:[...new Set(rows.map(l=>l.productos?.part_number).filter(Boolean))],partLabels:[...new Set(rows.map(l=>[l.productos?.part_number,l.productos?.descripcion||l.productos?.nombre].filter(Boolean).join(' - ')).filter(Boolean))]}];
 }).sort((a,b)=>Number(b.ready)-Number(a.ready)||Number(a.status==='missing_lines')-Number(b.status==='missing_lines')||b.date.localeCompare(a.date)||b.idx.localeCompare(a.idx,undefined,{numeric:true}));
}
export function dispatchPage(rows,page,size){
 const total=rows.length,pages=Math.max(1,Math.ceil(total/size)),current=Math.min(Math.max(1,page),pages);
 return {total,pages,current,rows:rows.slice((current-1)*size,current*size)};
}
export function dispatchBatchError(error,t){const message=String(error?.message||error||'');const match=message.match(/^(sp_bol_required|sp_confirmed|sp_invalid|sp_excluded)(?::\s*(.*))?$/);return match?t({sp_bol_required:'dispatch_bol_required',sp_confirmed:'dispatch_confirmed',sp_invalid:'dispatch_invalid',sp_excluded:'dispatch_excluded'}[match[1]],{idx:match[2]||''}):message;}


export function dispatchRevisionPayload(d,action,date,reason){
 const note=String(reason||'').trim();
 if(!d?.idx||!d.confirmed_at||!d.ship_date||!['edit_date','cancel'].includes(action)||!note||note.length>1000||(action==='edit_date'&&!/^\d{4}-\d{2}-\d{2}$/.test(date||'')))throw Error('sp_revision_invalid');
 return {p_idx:d.idx,p_confirmed_at:d.confirmed_at,p_old_date:d.ship_date,p_action:action,p_date:action==='edit_date'?date:null,p_reason:note};
}
export function dispatchRevisionError(error,t){
 const message=String(error?.message||error||'');
 const key=message.match(/^sp_revision_(invalid|stale|count|movements)$/)?.[0];
 return key?t(key):message;
}
