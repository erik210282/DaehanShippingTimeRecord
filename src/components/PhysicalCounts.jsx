import {serviceDivider} from '../serviceParts.mjs';
import {countCsvRows} from '../businessCsv.mjs';
import {uiTitle} from './actionTheme.mjs';
import i18n from '../i18n/i18n';
import {countGroups,countError,registerCountFlow,physicalValue,countOptionKey,countInputLabel,countMultiplier,updateCountBoxes,updateCountTotal,packingCountSummary,validCountLine} from '../inventory/countFlow';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../supabase/client';
import { CatalogInput, CatalogSelect } from './SharedCatalogFields';
import { BtnPrimary, BtnSecondary, BtnDanger, TablePagination } from './controls';
import '../pages/Catalogos.css';
import { parsePhysicalCount,fgCountTemplate } from '../inventory/physicalCounts';
registerCountFlow(i18n);
const unwrap = async q => {const {data,error}=await q;if(error)throw error;return data;};
export default function PhysicalCounts({items,balances,counts,packingOptions=[],access,fileRows,saveCsv,onChanged}){
 const {t,i18n}=useTranslation();
 const can=(dept,supervisor=false)=>access.admin||access.memberships.some(m=>m.department===dept&&(!supervisor||m.role==='supervisor'));
 const [area,setArea]=useState('RAW'),[department,setDepartment]=useState(can('receiving')?'receiving':'inventory');
 const [captures,setCaptures]=useState({}),[search,setSearch]=useState(''),[page,setPage]=useState(1),[pageSize,setPageSize]=useState(25);
 const [message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[onlyEntered,setOnlyEntered]=useState(false),[report,setReport]=useState(null);
 const captureKey=department+':'+area,physical=captures[captureKey]||{};
 const setPhysical=values=>setCaptures(previous=>({...previous,[captureKey]:values}));
 const groups=countGroups(captures),totalEntered=groups.reduce((n,g)=>n+g.lines.length,0);
 const submitted=counts.filter(c=>c.status==='submitted'),reviewable=submitted.filter(c=>can(c.department,true));
 const pending=reviewable.length?reviewable:submitted,pendingDepartments=pending.length?['all']:[];
 const qty=id=>Number(balances.find(b=>b.item_id===id&&b.area===area)?.quantity||0);
 const optionsFor=id=>packingOptions.filter(o=>o.item_id===id).sort((a,b)=>a.packing_type.localeCompare(b.packing_type)||a.pieces_per_box-b.pieces_per_box||countMultiplier(a)-countMultiplier(b));
 const fmt=v=>Number(v).toLocaleString('en-US',{maximumFractionDigits:6});
 const category=area==='WIP'?'SEMI':area;
 const countable=items.filter(i=>i.active&&(area==='HOLD'?balances.some(b=>b.item_id===i.id&&b.area==='HOLD'):(area==='WIP'?['FG','SEMI'].includes(i.category):i.category===category))&&(department==='inventory'||(area==='HOLD'?department==='quality':area==='WIP'?department==='production':i.responsible_department===department)));
 const entered=countable.filter(i=>physical[i.id]!==undefined&&physical[i.id]!=='');
 const filtered=countable.filter(i=>(!onlyEntered||physical[i.id]!==undefined&&physical[i.id]!=='')&&[i.part_number,i.part_name,i.description].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
 const currentPage=Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize)));
 async function act(fn,success,showDetails=false,refresh=true){if(busy)return;setBusy(true);setMessage('');setError('');try{await fn();if(refresh)await onChanged();setMessage(success);}catch(e){setError(showDetails?e.message:countError(e.message,t));}finally{setBusy(false);}}
 function changeArea(next){setArea(next);setPage(1);setMessage('');setError('');if(can('inventory'))setDepartment('inventory');else setDepartment(next==='FG'?'shipping':next==='WIP'?'production':next==='HOLD'?'quality':'receiving');}
 async function upload(file){
  const source=await fileRows(file,undefined,t),next=parsePhysicalCount(source,countable,t,{area,packingOptions,quantity:qty});
  setPhysical(next);setOnlyEntered(true);setPage(1);setMessage(t('inv_count_rows_loaded',{count:Object.keys(next).length}));
 }
 async function downloadTemplate(){
  if(area!=='FG'){saveCsv('physical_count_template.csv',countable.map(i=>({'Part Number':i.part_number,Name:i.part_name||i.description,Unit:i.uom,'Physical Quantity':''})));return;}
  const {headers,rows}=fgCountTemplate(countable,packingOptions,qty);
  const {default:ExcelJS}=await import('exceljs');
  const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Finished Goods',{views:[{state:'frozen',xSplit:2,ySplit:1}]});
  sheet.columns=headers.map(header=>({header,key:header,width:header==='Name'?32:header==='Part Number'?22:header==='Unit'?10:header.includes('Pieces/Box')?19:header.includes('Boxes')?17:20}));
  sheet.addRows(rows);sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:headers.length}};
  const header=sheet.getRow(1);header.height=34;header.eachCell(cell=>{cell.font={bold:true,color:{argb:'FFFFFFFF'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF24354B'}};cell.alignment={vertical:'middle',horizontal:'center',wrapText:true};});
  for(let row=2;row<=sheet.rowCount;row++)for(let col=1;col<=headers.length;col++){
   const key=headers[col-1],cell=sheet.getCell(row,col);
   if(key==='Part Number')cell.numFmt='@';
   if(key==='Physical Quantity'||/ (Boxes|Pallets)( \d+)?$/.test(key)){
    const capKey=key.replace(/ (Boxes|Pallets)(?= |$)/,' Pieces/Box'),multKey=key.replace(/ (Boxes|Pallets)(?= |$)/,' Boxes/Pallet');
    const m=Number(rows[row-2][multKey]||1);
    const capacity=key==='Physical Quantity'||(!!rows[row-2][capKey]&&(/ Pallets( \d+)?$/.test(key)?m>1:m===1));
    cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:capacity?'FFFFF2CC':'FFE5E7EB'}};
    if(capacity)cell.dataValidation={type:'whole',operator:'greaterThanOrEqual',allowBlank:true,formulae:[0],showErrorMessage:true,error:'Enter a whole number of zero or more.'};
   }
   else if(key.includes('Pieces/Box')||key.includes('Boxes/Pallet')||key==='Current Quantity')cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE5E7EB'}};
   if(col>3)cell.alignment={horizontal:'center'};
  }
  const buffer=await workbook.xlsx.writeBuffer(),url=URL.createObjectURL(new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const a=document.createElement('a');a.href=url;a.download='physical_count_FG_template.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <section className="inv-card catalog-page">
  <h2>{uiTitle(t('inv_counts_title'))}</h2><p className="inv-muted">{t('inv_count_batch_hint')}</p>{area==='FG'&&<p className="inv-muted">{t('inv_packing_count_hint')} {t('inv_packing_template_hint')}</p>}
  <div className="catalog-fields">
   <CatalogSelect disabled={busy} label={uiTitle(t('inv_area'))} value={area} onChange={changeArea} options={['RAW','FG','PACKAGING','WIP','HOLD'].map(a=>({value:a,label:t('inv_area_'+a)}))}/>
   <CatalogSelect disabled={busy} label={uiTitle(t('inv_department'))} value={department} onChange={v=>{setDepartment(v);setPage(1);}} options={['inventory','receiving','shipping','production','quality'].filter(d=>can(d)).map(d=>({value:d,label:t('inv_dept_'+d)}))}/>
   <CatalogInput label={uiTitle(t('search'))} value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
  </div>
  <div className="catalog-actions">
   <BtnSecondary intent="neutral" disabled={busy} onClick={()=>act(downloadTemplate,'',true,false)}>{t('inv_download_template')}</BtnSecondary>
   <label className="inv-file">{t('inv_upload_count')}<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)act(()=>upload(f),t('count_preview_ready'),true,false);}}/></label>
   <BtnSecondary intent="neutral" disabled={busy} onClick={()=>{if(entered.length&&!window.confirm(t('count_discard')))return;setPhysical({});setOnlyEntered(false);}}>{t('count_clear')}</BtnSecondary>
   <label className="catalog-checkbox"><input type="checkbox" checked={onlyEntered} onChange={e=>{setOnlyEntered(e.target.checked);setPage(1);}}/>{t('count_only_entered')}</label>
  </div>
  <p>{t('count_progress',{count:entered.length,total:countable.length})}</p>
  {message&&<p role="status" className="inv-message">{message}</p>}{error&&<p role="alert" className="inv-message">{error}</p>}
  <div className="table-wrap catalog-table-scroll"><table className="table inv-count-entry"><thead><tr><th>{uiTitle(t('inv_part'))}</th><th className="inv-description-cell">{uiTitle(t('name'))}</th><th>{uiTitle(t('inv_unit'))}</th><th>{uiTitle(t('inv_expected'))}</th><th>{uiTitle(t('inv_physical'))}</th><th>{uiTitle(t('inv_difference'))}</th>{area==='FG'&&<><th>{t('inv_packing_count_returnable')}</th><th>{t('inv_packing_count_expendable')}</th><th>{t('inv_packing_unclassified')}</th></>}</tr></thead><tbody>
   {filtered.slice((currentPage-1)*pageSize,currentPage*pageSize).map((i,index,rows)=><React.Fragment key={i.id}>{serviceDivider(i,index,rows)&&<tr><td colSpan={area==="FG"?9:6} style={{background:"#e5e7eb",fontWeight:700,textAlign:"center"}}>{t("service_part")}</td></tr>}<tr><td>{i.part_number}</td><td className="inv-description-cell">{i.part_name||i.description}</td><td>{i.uom}</td><td>{fmt(qty(i.id))}</td>
    <td><input aria-label={uiTitle(t('inv_physical'))+' '+i.part_number} disabled={busy} className="count-quantity" type="number" min="0" step="any" placeholder="—" value={physicalValue(physical[i.id])??''} onChange={e=>setPhysical({...physical,[i.id]:updateCountTotal(physical[i.id],e.target.value)})}/></td>
    <td className={physical[i.id]!==undefined&&physical[i.id]!==''&&Number(physicalValue(physical[i.id]))-qty(i.id)<0?'inv-negative':''}>{physical[i.id]===undefined||physical[i.id]===''?'—':fmt(Number(physicalValue(physical[i.id]))-qty(i.id))}</td>{area==='FG'&&<>{['returnable','expendable'].map(type=><td key={type} className="inv-packing-count-cell">{optionsFor(i.id).filter(o=>o.packing_type===type).map(o=><label key={countOptionKey(o)}><span>{countInputLabel(o,t)}</span><input aria-label={i.part_number+' '+type+' '+countInputLabel(o,t)} className="count-quantity" disabled={busy} type="number" min="0" step="1" placeholder="—" value={physical[i.id]?.packing?.[countOptionKey(o)]?.boxes??''} onChange={e=>setPhysical({...physical,[i.id]:updateCountBoxes(physical[i.id],o,e.target.value,qty(i.id),optionsFor(i.id))})}/></label>)}{!optionsFor(i.id).some(o=>o.packing_type===type)&&'—'}</td>)}<td className={packingCountSummary(physical[i.id])?.remaining<0?'inv-negative':''}>{packingCountSummary(physical[i.id])?fmt(packingCountSummary(physical[i.id]).remaining):'—'}</td></>}</tr></React.Fragment>)}
   {!filtered.length&&<tr><td colSpan={area==='FG'?9:6}>{t('no_results_found')}</td></tr>}
  </tbody></table><TablePagination totalRows={filtered.length} page={currentPage} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={s=>{setPageSize(s);setPage(1);}}/></div>
  <div className="catalog-actions"><BtnPrimary intent="confirm" disabled={busy||!can(department)||!totalEntered} onClick={()=>act(async()=>{
   const lines=groups.flatMap(g=>g.lines);
   if(lines.some(l=>!validCountLine(l)))throw Error('inv_packing_count_invalid');
   await unwrap(supabase.rpc('inventory_submit_counts',{p_groups:groups}));
   setCaptures({});setOnlyEntered(false);
  },t('inv_count_submitted'))}>{t('inv_submit_count')}</BtnPrimary></div>
  <p>{t('inv_count_ready',{count:totalEntered})}</p>
  {pendingDepartments.map(dept=>{const batch=pending;return <section className="inv-card" key={dept}><h3>{uiTitle(t('inv_count_batch'))}</h3><div className="table-wrap"><table className="table"><thead><tr>{['inv_department','inv_area','inv_part','inv_expected','inv_physical','inv_difference'].map(k=><th key={k}>{uiTitle(t(k))}</th>)}</tr></thead><tbody>{batch.flatMap(c=>c.inventory_count_lines.map(l=><tr key={c.id+l.item_id}><td>{t('inv_dept_'+c.department)}</td><td>{t('inv_area_'+c.area)}</td><td>{items.find(i=>i.id===l.item_id)?.part_number}</td><td>{fmt(l.expected_quantity)}</td><td>{fmt(l.physical_quantity)}{l.packing_capture&&<small className="inv-count-breakdown">{t('inv_packing_count_breakdown',{ret:fmt(l.returnable_quantity),exp:fmt(l.expendable_quantity)})}</small>}</td><td>{fmt(Number(l.physical_quantity)-Number(l.expected_quantity))}</td></tr>))}</tbody></table></div>{batch.every(c=>can(c.department,true))&&<div className="catalog-actions"><BtnPrimary intent="confirm" disabled={busy} onClick={()=>{if(window.confirm(t('count_confirm_apply')))act(()=>unwrap(supabase.rpc('inventory_review_counts',{p_counts:batch.map(c=>c.id),p_approve:true,p_note:t('inv_mobile_approved_note')})),t('inv_count_approved'));}}>{t('inv_approve_apply')}</BtnPrimary><BtnDanger intent="danger" disabled={busy} onClick={()=>act(()=>unwrap(supabase.rpc('inventory_review_counts',{p_counts:batch.map(c=>c.id),p_approve:false,p_note:t('inv_mobile_rejected_note')})),t('inv_count_rejected'))}>{t('inv_reject')}</BtnDanger></div>}</section>;})}
  <h3>{uiTitle(t('inv_count_reports'))}</h3>
  <div className="table-wrap"><table className="table"><thead><tr><th>{uiTitle(t('inv_day'))}</th><th>{uiTitle(t('inv_area'))}</th><th>{uiTitle(t('inv_department'))}</th><th>{uiTitle(t('status'))}</th><th>{uiTitle(t('actions'))}</th></tr></thead><tbody>
   {counts.filter(c=>c.status!=='submitted').map(c=><React.Fragment key={c.id}><tr><td>{new Date(c.counted_at||c.submitted_at).toLocaleString(i18n.language)}</td><td>{t('inv_area_'+c.area)}</td><td>{t('inv_dept_'+c.department)}</td><td>{t('inv_status_'+c.status)}</td><td>
    <BtnSecondary intent="neutral" onClick={()=>setReport(report===c.id?null:c.id)}>{t('count_view')}</BtnSecondary>
    <BtnSecondary intent="neutral" onClick={()=>saveCsv('physical_count_'+c.id+'.csv',countCsvRows(c,items,t))}>{t('inv_download_report')}</BtnSecondary>
    {c.status==='submitted'&&can(c.department,true)&&<><BtnPrimary intent="confirm" disabled={busy} onClick={()=>{if(window.confirm(t('count_confirm_apply')))act(()=>unwrap(supabase.rpc('inventory_review_count',{p_count:c.id,p_approve:true,p_note:t('inv_mobile_approved_note')})),t('inv_count_approved'));}}>{t('inv_approve_apply')}</BtnPrimary>
     <BtnDanger intent="danger" disabled={busy} onClick={()=>act(()=>unwrap(supabase.rpc('inventory_review_count',{p_count:c.id,p_approve:false,p_note:t('inv_mobile_rejected_note')})),t('inv_count_rejected'))}>{t('inv_reject')}</BtnDanger></>}
   </td></tr>
   {report===c.id&&<tr><td colSpan="5"><table className="table"><thead><tr><th>{uiTitle(t('inv_part'))}</th><th>{uiTitle(t('inv_expected'))}</th><th>{uiTitle(t('inv_physical'))}</th><th>{uiTitle(t('inv_difference'))}</th></tr></thead><tbody>
    {c.inventory_count_lines.map(l=><tr key={l.item_id}><td>{items.find(i=>i.id===l.item_id)?.part_number}</td><td>{fmt(l.expected_quantity)}</td><td>{fmt(l.physical_quantity)}{l.packing_capture&&<small className="inv-count-breakdown">{t('inv_packing_count_breakdown',{ret:fmt(l.returnable_quantity),exp:fmt(l.expendable_quantity)})}</small>}</td><td>{fmt(Number(l.physical_quantity)-Number(l.expected_quantity))}</td></tr>)}
   </tbody></table></td></tr>}
   </React.Fragment>)}
  </tbody></table></div>
 </section>;
}

