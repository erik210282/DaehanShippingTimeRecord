import {uiTitle} from './actionTheme.mjs';
import {AppAction} from './controls';
import React from 'react';
import './ShippingPacking.css';
import {useTranslation} from 'react-i18next';
import {allocationsFor,resolvePacking,optionLabel,packingError} from '../inventory/shippingPacking';
export default function ShippingPacking({model,disabled=false}) {
 const {t}=useTranslation();const {context,draft,change,add,remove}=model;
 if(model.loading)return <p role="status">{t('loading')}</p>;
 if(model.error)return <p role="alert">{packingError(model.error,t)} <AppAction intent="neutral" type="button" onClick={model.reload}>{t('sp_reload')}</AppAction></p>;
 if(!context)return null;
 return <section className="inv-card shipping-packing-card"><h3>{uiTitle(t('sp_title'))}</h3><p>{t('sp_help')}</p>
 {!context.lines.length&&<p role="alert">{t('sp_no_lines')}</p>}
 {context.lines.map(line=><fieldset key={line.id} disabled={disabled||(context.confirmed&&!line.historical)} className="shipping-packing-line">
 <legend>{[line.product.part_number,line.product.descripcion||line.product.nombre].filter(Boolean).join(' - ')} | {line.cantidad_cajas} {t('inv_boxes')}</legend>
 {!line.options.length&&!line.allocations&&<p role="alert">{t('sp_unavailable')}</p>}
 {allocationsFor(line,draft).map((row,index)=>{
  const option=line.options.find(o=>o.option_id===row.option_id);
  const resolved=resolvePacking(line,[row])[0];
  return <div key={index} className="shipping-packing-row">
   <label className="shipping-packing-boxes"><span>{t('inv_boxes')}</span><input aria-label={uiTitle(t('inv_boxes'))} type="number" min="1" max={Number(line.cantidad_cajas)-allocationsFor(line,draft).length+1} step="1" value={row.boxes} onChange={e=>change(line,index,{boxes:e.target.value})}/></label>
   <label className="shipping-packing-option"><span>{t('sp_variant')}</span><select aria-label={uiTitle(t('sp_variant'))} value={row.option_id} onChange={e=>{const o=line.options.find(o=>o.option_id===e.target.value);change(line,index,{option_id:e.target.value,material_id:o?.materials.length===1?o.materials[0].id:''});}}>
    <option value="">{t('select_pack')}</option>
    {row.pieces_per_box!=null&&!option&&<option value={row.option_id}>{row.material_part_number} | {row.pieces_per_box} {t('inv_pieces_per_box')}</option>}
    {line.options.filter(o=>o.option_id===row.option_id||!allocationsFor(line,draft).some(other=>other.option_id===o.option_id)).map(o=><option key={o.option_id} value={o.option_id}>{optionLabel(o,t)}</option>)}
   </select>{resolved.dimensions&&<small>{resolved.dimensions}</small>}</label>
   {allocationsFor(line,draft).length>1&&<AppAction intent="danger" type="button" onClick={()=>remove(line,index)}>{t('delete')}</AppAction>}
  </div>;
 })}
 <p>{allocationsFor(line,draft).reduce((sum,row)=>sum+Number(row.boxes||0),0)} / {line.cantidad_cajas} {t('inv_boxes')}</p>
 {Number(line.cantidad_cajas)>allocationsFor(line,draft).length&&line.options.length>allocationsFor(line,draft).length&&<AppAction intent="create" type="button" onClick={()=>add(line)}>{t('sp_split')}</AppAction>}
 </fieldset>)}
 </section>;
}
