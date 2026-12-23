import {uiTitle} from './actionTheme.mjs';
import ProductionRework from '../production/ProductionRework';
import QuarantineCapture from './QuarantineCapture';
import {registerRework} from '../production/reworkTranslations';
import i18n from '../i18n/i18n';
registerRework(i18n);
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../supabase/client';
import { subscribeUpdates, inventoryTables } from '../realtime';
import { unwrap } from '../receiving/api';
import {CatalogInput} from './SharedCatalogFields';
import { BtnPrimary, BtnDanger, BtnSecondary } from './controls';
export default function QualityHolds({items,access}){
 const {t}=useTranslation();
 const [holds,setHolds]=useState([]),[lines,setLines]=useState([]),[receipts,setReceipts]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [choice,setChoice]=useState(null),[quantity,setQuantity]=useState('');
 const remaining=h=>Number(h.quantity)-Number(h.released_quantity||0)-Number(h.rejected_quantity||0);
 const selectHold=(hold,release)=>{setError('');setChoice({hold,release,remaining:remaining(hold)});setQuantity(String(remaining(hold)));};
 const manage=access.admin||access.memberships.some(m=>m.department==='quality'&&m.role==='supervisor');
 const load=useCallback(async()=>{
  try{
   const [h,l,r]=await Promise.all([unwrap(supabase.from('inventory_quality_holds').select('id,item_id,source_area,quantity,released_quantity,rejected_quantity,reason,lot,status,created_at,review_note').order('created_at',{ascending:false})),unwrap(supabase.from('receiving_lines').select('id,receipt_id,hold_id')),unwrap(supabase.from('receiving_receipts').select('id,code'))]);
   setHolds(h);setLines(l);setReceipts(r);setError('');
  }catch(e){setError(e.message);}
 },[]);
 useEffect(()=>{load();return subscribeUpdates(supabase,'quality-web',inventoryTables,load);},[load]);
 async function resolve(event){
  event.preventDefault();if(busy||!choice)return;
  const amount=Number(quantity);
  if(!Number.isFinite(amount)||amount<=0||amount>choice.remaining){setError(t('quality_quantity_invalid'));return;}
  setBusy(true);setError('');
  try{await unwrap(supabase.rpc('inventory_quality_resolve_quantity',{p_hold:choice.hold.id,p_release:choice.release,p_quantity:amount,p_expected_remaining:choice.remaining,p_note:''}));setChoice(null);await load();}
  catch(e){setError(t(e.message,{defaultValue:e.message}));}finally{setBusy(false);}
 }
 return <>{(access.admin||access.memberships.some(m=>m.department==='quality'))&&<><QuarantineCapture items={items} onChanged={load}/><ProductionRework reviewOnly canReview={manage}/></>}<p>{t('rc_quarantine_help')}</p>{choice&&<section className="inv-quality-action"><h3>{t(choice.release?'rc_release':'inv_reject')} · {items.find(i=>i.id===choice.hold.item_id)?.part_number}</h3><p>{t('quality_remaining')}: {choice.remaining}</p><form onSubmit={resolve}><CatalogInput type="number" min="0.000001" max={choice.remaining} step="any" required label={t('quality_quantity')} value={quantity} onChange={e=>setQuantity(e.target.value)} disabled={busy}/><BtnPrimary type="submit" intent={choice.release?'confirm':'danger'} disabled={busy||!(Number(quantity)>0)||Number(quantity)>choice.remaining}>{t(choice.release?'rc_release':'inv_reject')}</BtnPrimary><BtnSecondary type="button" intent="neutral" disabled={busy} onClick={()=>setChoice(null)}>{t('rw_cancel')}</BtnSecondary></form></section>}{error&&<p role="alert">{error}</p>}<div className="inv-table-wrap"><table className="inv-quality-table"><thead><tr>{['inv_part','rc_receipt','quality_remaining','rc_reason','rc_type','actions'].map(k=><th key={k}>{uiTitle(t(k))}</th>)}</tr></thead><tbody>
 {holds.map(h=><tr key={h.id} style={{background:h.status==='held'?'#fde7e7':undefined}}><td>{items.find(i=>i.id===h.item_id)?.part_number}<small>{items.find(i=>i.id===h.item_id)?.description}</small></td><td>{receipts.find(r=>r.id===lines.find(l=>l.hold_id===h.id)?.receipt_id)?.code||'—'}</td><td>{Number(h.quantity)-Number(h.released_quantity||0)-Number(h.rejected_quantity||0)} {items.find(i=>i.id===h.item_id)?.uom}</td><td>{h.reason}</td><td>{t(h.status==='resolved'?'rw_resolved':`rc_${h.status}`)}</td><td>{manage&&h.status==='held'&&<div><BtnPrimary intent="confirm" disabled={busy} onClick={()=>selectHold(h,true)}>{t('rc_release')}</BtnPrimary><BtnDanger intent="danger" disabled={busy} onClick={()=>selectHold(h,false)}>{t('inv_reject')}</BtnDanger></div>}</td></tr>)}
 </tbody></table></div>{!holds.length&&<p>{t('rc_no_data')}</p>}</>;
}
