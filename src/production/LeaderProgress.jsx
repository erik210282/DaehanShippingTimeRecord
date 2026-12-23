import {groupedReportRows,turntableCode} from './multi.mjs';
import {closingProducts,closingStationOptions,quickFinishSubmission} from './quickFinish.mjs';
import {formatTimeInput} from './capture.mjs';
import React,{useEffect,useRef,useState} from 'react';
import Modal from 'react-modal';
import {useTranslation} from 'react-i18next';
import {CatalogInput,CatalogSelect as Select} from '../components/SharedCatalogFields';
import {BtnPrimary,BtnSecondary} from '../components/controls';
import {ProductionClockInput} from '../components/ProductionCaptureFields';
import {productionRpc} from './commit';
import {workstationOptions} from './supply.mjs';
import {useQuickProducts} from './useQuickProducts';
import {useDowntimeCodes} from './useDowntimeCodes';
import {registerQuickWords} from './quickWords.mjs';
import i18n from '../i18n/i18n';
registerQuickWords(i18n);
const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone;
const newId=()=>crypto.randomUUID();
export default function LeaderProgress({stations,schedule,onSaved,onClose,initialStation='',finishing=false,runs=[],items=[]}){
 const {t}=useTranslation(),[station,setStation]=useState(''),[quantities,setQuantities]=useState({}),[version,setVersion]=useState(0),[request,setRequest]=useState(newId),[busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
 const [turns,setTurns]=useState(''),[omitted,setOmitted]=useState([]),[serviceSelection,setServiceSelection]=useState([]);
 const tt=turntableCode(stations.find(s=>s.code===station)||station);
 const [finishTime,setFinishTime]=useState(()=>new Date().toTimeString().slice(0,5));
 const [reportTime,setReportTime]=useState(()=>new Date().toTimeString().slice(0,5));
 const reportTimeValid=/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(reportTime);
 const loaded=useQuickProducts(finishing?'':station,version),context=finishing?{products:closingProducts(runs,items,station),loading:false,error:''}:loaded,lock=useRef(false),pending=useRef(null);
 const serviceMode=station==="SERVICE-PART"&&!finishing;
 const shownProducts=serviceMode?context.products.filter(p=>serviceSelection.includes(p.item_id)):context.products;
 const selectedProducts=shownProducts.filter(p=>!omitted.includes(p.item_id));
 useEffect(()=>{setStation(initialStation);setOmitted([]);setServiceSelection([]);},[initialStation]);
 function toggle(ids,remove){setOmitted(old=>remove?[...new Set([...old,...ids])]:old.filter(id=>!ids.includes(id)));setRequest(newId());setError('');}
 function reset(){setReportTime(new Date().toTimeString().slice(0,5));setStation('');setTurns('');setOmitted([]);setServiceSelection([]);setQuantities({});setError('');setStatus('');setRequest(newId());}
 async function save(e){e.preventDefault();if(lock.current||context.loading||!selectedProducts.length||(!finishing&&!reportTimeValid))return;lock.current=true;setBusy(true);setError('');setStatus('');try{
  let response;if(finishing){if(pending.current?.key!==request){const result=quickFinishSubmission(selectedProducts,quantities,request,newId,new Date(),finishTime);if(result.error)throw Error(result.error);pending.current={key:request,...result};}response=await productionRpc('production_live_action',{p_action:pending.current.action,p_data:pending.current.payload});}else response=await productionRpc('production_quick_save',{p_data:{id:request,action:'progress',station_code:station,timezone:zone(),report_time:reportTime,...(!finishing&&tt?{turns}:{}),products:selectedProducts.map(p=>({item_id:p.item_id,quantity:quantities[p.item_id]??''}))}});const {error}=response;
  if(error)throw error;
  setStatus(t('qp_saved'));setReportTime(new Date().toTimeString().slice(0,5));setTurns('');setOmitted([]);setServiceSelection([]);setQuantities({});setVersion(v=>v+1);setRequest(newId());onSaved?.();onClose?.();
 }catch(e){setError(t(e.message,{defaultValue:t('pr_save_error')}));}finally{lock.current=false;setBusy(false);}}
 return <section className="production-report-surface" style={{padding:24}}><h2>{t(finishing?'qp_close_line':'qp_title')}</h2>
  <form onSubmit={save}><fieldset disabled={busy} style={{border:0,padding:0,minWidth:0}}>
   <div style={{display:'grid',gridTemplateColumns:finishing?'minmax(0,1fr) 104px':'minmax(0,1fr) minmax(120px,160px)',gap:12,alignItems:'start'}}>
   <Select disabled={busy} label={t('pr_station')} value={station} onChange={value=>{setStation(value);setTurns('');setOmitted([]);setServiceSelection([]);setQuantities({});setRequest(newId());setError('');setStatus('');}} options={finishing?closingStationOptions(stations,schedule,runs,station,t('ps_unscheduled_stations')):workstationOptions(stations,schedule,'',station,t('ps_unscheduled_stations'))}/>
   {!finishing&&<CatalogInput required label={t('qp_report_time')} value={reportTime} inputMode="numeric" maxLength={5} pattern="([01][0-9]|2[0-3]):[0-5][0-9]" onChange={e=>{setReportTime(formatTimeInput(e.target.value));setRequest(newId());setError('');setStatus('');}}/>}
   {finishing&&<CatalogInput required label={t('pl_finish_time')} value={finishTime} inputMode="numeric" maxLength={5} pattern="([01][0-9]|2[0-3]):[0-5][0-9]" onChange={e=>{setFinishTime(formatTimeInput(e.target.value));setRequest(newId());setError('');}}/>}
   </div>
   {context.loading&&<p role="status">{t('loading')}</p>}
   {(error||context.error)&&<p role="alert">{error||t(context.error,{defaultValue:t('pr_load_error')})}</p>}
   {!!station&&!context.loading&&!context.error&&!context.products.length&&<p>{t(finishing?'qp_no_open_line':'qp_no_products')}</p>}
   {serviceMode&&<Select multi label={t('qp_parts')} value={serviceSelection} disabled={busy||context.loading} onChange={ids=>{setServiceSelection(ids);setOmitted([]);setRequest(newId());setError('');}} options={context.products.map(p=>({value:p.item_id,label:p.part_number+' · '+p.name}))}/>}
   <div className="live-form-grid">{groupedReportRows(shownProducts).map(p=><div key={p.item_id} className={"production-quantity-remove"+(p.groupIds.every(id=>omitted.includes(id))?" is-omitted":"")}><div style={{flex:1,minWidth:0}}>{p.groupIds.every(id=>omitted.includes(id))?<span style={{color:"#64748b"}}>{p.groupLabel||p.part_number+" · "+p.name}</span>:<CatalogInput required preserveLabel type="text" inputMode="numeric" pattern="[0-9]{1,12}" label={p.groupLabel||p.part_number+' · '+p.name} value={quantities[p.item_id]??''} onChange={e=>{setQuantities(q=>({...q,...Object.fromEntries(p.groupIds.map(id=>[id,e.target.value.replace(/\D/g,'').slice(0,12)]))}));setRequest(newId());setStatus('');}}/>}</div><button type="button" disabled={busy} aria-label={t(p.groupIds.every(id=>omitted.includes(id))?"qp_restore_part":"qp_omit_part")} title={t(p.groupIds.every(id=>omitted.includes(id))?"qp_restore_part":"qp_omit_part")} onClick={()=>toggle(p.groupIds,!p.groupIds.every(id=>omitted.includes(id)))} className={"production-omit-control"+(p.groupIds.every(id=>omitted.includes(id))?" is-restore":"")}>{p.groupIds.every(id=>omitted.includes(id))?"+":"×"}</button></div>)}
   {!finishing&&tt&&<CatalogInput required type="text" inputMode="numeric" pattern="[0-9]{1,12}" label={t('pr_turns')+' · '+tt} value={turns} onChange={e=>{setTurns(e.target.value.replace(/\D/g,'').slice(0,12));setRequest(newId());}}/>}</div>
  </fieldset><div className="report-actions"><BtnPrimary type="submit" intent={finishing?'danger':'confirm'} disabled={busy||context.loading||!selectedProducts.length||!!context.error||(!finishing&&!reportTimeValid)}>{t(finishing?'pl_close_run':'save')}</BtnPrimary><BtnSecondary type="button" intent="danger" disabled={busy} onClick={onClose||reset}>{t('cancel')}</BtnSecondary></div></form>
  {status&&<p role="status">{status}</p>}
 </section>;
}
export function QuickDowntime({stations,schedule,initialStation='',editRow=null,editPayload=null,onClose,onSaved}){
 const {t}=useTranslation(),{codes,error:codeError}=useDowntimeCodes();
 const [station,setStation]=useState(editRow?.station_code||initialStation),[ids,setIds]=useState(editRow?.item_ids||[]),[code,setCode]=useState(editRow?.code_id||''),[minutes,setMinutes]=useState(editRow?String((+new Date(editRow.end_at)-+new Date(editRow.start_at))/60000):'15'),[time,setTime]=useState(()=>new Date(editRow?.start_at||Date.now()-900000).toTimeString().slice(0,5)),[notes,setNotes]=useState(editRow?.notes||''),[request,setRequest]=useState(newId),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const context=useQuickProducts(station),lock=useRef(false);useEffect(()=>{if(!editRow)setIds(station==="SERVICE-PART"?[]:context.products.map(p=>p.item_id));},[context.products,station]);
 function change(set,value){set(value);setRequest(newId());}
 async function save(e){e.preventDefault();if(lock.current)return;lock.current=true;setBusy(true);setError('');try{
  const start=new Date(editRow?.start_at||Date.now());const [h,m]=time.split(':').map(Number);start.setHours(h,m,0,0);const end=new Date(+start+Number(minutes)*60000);if(editRow&&(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!Number.isFinite(+end)||Number(minutes)<=0))throw Error('pr_downtime_invalid');const {error}=editRow?await productionRpc('production_live_action',{p_action:'downtime_edit',p_data:{...editPayload,code_id:code,start_at:start.toISOString(),end_at:end.toISOString(),notes}}):await productionRpc('production_quick_save',{p_data:{id:request,action:'downtime',station_code:station,item_ids:ids,code_id:code,start_time:time,minutes,notes,timezone:zone()}});if(error)throw error;onSaved();onClose();
 }catch(e){setError(t(e.message,{defaultValue:t('pr_save_error')}));}finally{lock.current=false;setBusy(false);}}
 return <Modal isOpen contentLabel={t('qp_downtime')} onRequestClose={()=>!busy&&onClose()} style={{overlay:{zIndex:11000,background:'#0f172a99'},content:{inset:'5vh max(12px, calc((100vw - 760px) / 2))',overflow:'auto'}}}><h2>{editRow?t('edit')+' · '+t('qp_downtime'):t('qp_downtime')}</h2><form onSubmit={save}><fieldset disabled={busy} style={{border:0,padding:0,minWidth:0}}>
  <Select disabled={busy||!!editRow} label={t('pr_station')} value={station} onChange={value=>change(setStation,value)} options={workstationOptions(stations,schedule,'',station,t('ps_unscheduled_stations'))}/>
  <Select disabled={busy||!!editRow} multi label={t('qp_parts')} value={ids} onChange={value=>change(setIds,value)} options={context.products.map(p=>({value:p.item_id,label:p.part_number+' · '+p.name}))}/>
  <Select disabled={busy} label={t('qp_code')} value={code} onChange={value=>change(setCode,value)} options={codes.filter(c=>c.active&&!c.fixed_type).map(c=>({value:c.id,label:c.code+' · '+c.name}))}/>
  <div className="live-form-grid"><ProductionClockInput label={t('qp_start')} value={time} onChange={value=>change(setTime,value)}/><CatalogInput required type="number" min="0.01" max="1440" step="any" label={t('qp_minutes')} value={minutes} onChange={e=>change(setMinutes,e.target.value)}/></div>
  <CatalogInput label={t('qp_notes')} maxLength={2000} value={notes} onChange={e=>change(setNotes,e.target.value)}/>
 </fieldset>{(error||context.error||codeError)&&<p role="alert">{error||t(context.error||codeError,{defaultValue:t('pr_load_error')})}</p>}<div className="report-actions"><BtnPrimary intent="confirm" type="submit" disabled={busy||(!editRow&&(context.loading||!!context.error))||!ids.length||!code||!!codeError}>{t('save')}</BtnPrimary><BtnSecondary intent="danger" type="button" disabled={busy} onClick={onClose}>{t('cancel')}</BtnSecondary></div></form></Modal>;
}



