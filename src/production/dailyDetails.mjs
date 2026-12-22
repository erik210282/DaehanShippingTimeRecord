export function packingRows(report,profiles=[]){return (report.packing_breakdown?.length?report.packing_breakdown:[{packaging_type:report.packaging_type||'',full_boxes:report.full_boxes??'',pieces_per_box:report.pieces_per_box,pallets:report.pallets}]).map(row=>{const profile=profiles.find(p=>p.packaging_type===row.packaging_type);return {...row,pieces_per_box:profile?.pieces_per_box??row.pieces_per_box??0,box_name:profile?.box_name||row.box_name||'',pallets:profile?.boxes_per_pallet?Math.ceil(Number(row.full_boxes||0)/Number(profile.boxes_per_pallet)):Number(row.pallets||0)};});}
export function packingTotals(report,profiles=[]){const rows=packingRows(report,profiles);return {rows,boxes:rows.reduce((n,p)=>n+Number(p.full_boxes||0),0),pieces:rows.reduce((n,p)=>n+Number(p.full_boxes||0)*Number(p.pieces_per_box||0),0),pallets:rows.reduce((n,p)=>n+Number(p.pallets||0),0)};}
export function changePacking(report,rows,profiles=[]){const totals=packingTotals({...report,packing_breakdown:rows},profiles);return {...report,packing_breakdown:totals.rows,packaging_type:totals.rows[0]?.packaging_type||'',full_boxes:String(totals.boxes),pallets:String(totals.pallets),pieces_per_box:totals.rows[0]?.pieces_per_box||0};}
export function extraWork(report){return (report.break_work||[]).reduce((a,r)=>({minutes:a.minutes+Number(r.minutes||0),labor:a.labor+Number(r.minutes||0)*Number(r.people||0)/60}),{minutes:0,labor:0});}
export function validateExtra(report){const rows=report.break_work||[];return !Array.isArray(rows)||rows.length>30||rows.some(r=>!Number.isFinite(Number(r.minutes))||Number(r.minutes)<=0||Number(r.minutes)>1440||!Number.isInteger(Number(r.people))||Number(r.people)<1||Number(r.people)>1000)?'dx_extra_invalid':null;}
export function stationLabel(row,stations=[]){const station=stations.find(s=>s.code===row.station_code);return [row.station_code,station?.name].filter(Boolean).join(' · ');}
export function dailySignature(row){const events=(row.downtime_events||[]).map(e=>[e.type,e.code_id||e.code||'',e.start_time||e.start_at||'',e.end_time||e.end_at||'',Number(e.minutes),e.note||'']).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));return JSON.stringify([row.station_code,row.production_date,String(row.start_time||'').slice(0,5),String(row.end_time||'').slice(0,5),!!row.ends_next_day,Number(row.people),row.staff_names||'',row.turns??null,row.report_mode,events,row.break_work||[]]);}
export function splitDailyContext(context){const groups=new Map();for(const row of context.reports||[]){const key=dailySignature(row);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);}return [...groups.values()].map(reports=>({...context,reports}));}

export const isFormingStation=station=>String(station?.machine_type||'').trim().toLowerCase()==='forming';
export const blankRawLot=()=>({part_number:'',lot_number:'',quantity:''});
export function validateRawLots(report,station){
 const lots=report.raw_material_lots??[];
 if(!Array.isArray(lots)||lots.length>80||(!isFormingStation(station)&&lots.length))return 'dx_lots_invalid';
 return lots.some(row=>!row||!String(row.part_number??'').trim()||String(row.part_number).trim().length>120||!String(row.lot_number??'').trim()||String(row.lot_number).trim().length>120||!/^\d{1,12}(?:\.\d{1,6})?$/.test(String(row.quantity??''))||Number(row.quantity)<=0)?'dx_lots_invalid':null;
}
export function combinedRawLots(rows){
 const result=[],seen=new Map();
 // Keep repeated entries in a single report, but not duplicate copies on sibling products.
 for(const row of rows){
  const occurrences=new Map();
  for(const lot of (Array.isArray(row.raw_material_lots)?row.raw_material_lots:[])){
   const key=JSON.stringify([String(lot.part_number).trim(),String(lot.lot_number).trim(),Number(lot.quantity)]);
   const n=(occurrences.get(key)||0)+1;occurrences.set(key,n);
   if(n>(seen.get(key)||0)){seen.set(key,n);result.push(lot);}
  }
 }
 return result;
}
