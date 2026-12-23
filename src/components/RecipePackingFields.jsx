import {uiTitle} from './actionTheme.mjs';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { CatalogInput,CatalogSelect } from './SharedCatalogFields';
import { BtnSecondary,BtnDanger } from './controls';
import { blankPackingLine } from '../production/model.mjs';
export default function RecipePackingFields({packing,setPacking,items}) {
 const {t}=useTranslation();
 const update=(index,patch)=>setPacking(packing.map((p,k)=>k===index?{...p,...patch}:p));
 return <section className="recipe-packing"><h3>{uiTitle(t('pr_packing_recipe'))}</h3><p className="inv-muted">{t('pr_packing_hint')}</p>
 {!items.some(i=>i.category==='PACKAGING'&&i.active)&&<p className="inv-message">{t('pr_no_packing_items')}</p>}
 {packing.map((p,index)=><fieldset key={p.packaging_type} className="recipe-packing-variant">
  <legend>{p.box_name||t('pr_new_packing')}</legend>
  <><div className="catalog-fields recipe-packing-fields">
   <CatalogSelect label={uiTitle(t('pr_packing_type'))} value={p.box_name} onChange={box_name=>update(index,{box_name})} options={['Returnable','Expendable'].map(value=>({value,label:t('pr_'+value.toLowerCase())}))}/>
   <CatalogInput label={uiTitle(t('pr_pieces_per_box'))} required type="number" min="1" step="1" value={p.pieces_per_box} onChange={e=>update(index,{pieces_per_box:e.target.value})}/>
   {p.lines.some(l=>l.basis==='pallet')&&<CatalogInput label={uiTitle(t('pr_boxes_per_pallet'))} required type="number" min="1" step="1" value={p.boxes_per_pallet??''} onChange={e=>update(index,{boxes_per_pallet:e.target.value})}/>}
  </div><details className="recipe-packing-dimensions"><summary>{t('sp_assembly_dimensions')} · {p.shipping_dimensions||t('sp_dimensions_automatic')}</summary><p className="inv-muted">{t('sp_dimensions_reason')}</p><CatalogInput label={uiTitle(t('sp_assembly_dimensions'))} placeholder={t('sp_assembly_dimensions_hint')} value={p.shipping_dimensions||''} onChange={e=>update(index,{shipping_dimensions:e.target.value})}/></details><div className="recipe-materials-grid">
  {p.lines.map((l,k)=>{const set=(field,value)=>update(index,{lines:p.lines.map((x,j)=>j===k?{...x,[field]:value}:x)});return <div className="recipe-material-row" key={k}>
   <div><CatalogSelect multi label={uiTitle(t('pr_packing_material'))} value={l.ingredient_id?[l.ingredient_id]:[]} onChange={ids=>update(index,{lines:[...p.lines.slice(0,k),...ids.filter(id=>!p.lines.some((other,j)=>j!==k&&other.ingredient_id===id)).map(ingredient_id=>ingredient_id===l.ingredient_id?l:{...blankPackingLine(),ingredient_id}),...p.lines.slice(k+1)]})} options={items.filter(i=>i.category==='PACKAGING'&&(i.active||i.id===l.ingredient_id)&&(i.id===l.ingredient_id||!p.lines.some((other,j)=>j!==k&&other.ingredient_id===i.id))).map(i=>({value:i.id,label:i.part_number+' · '+(i.part_name||i.description)+' ('+i.uom+')'}))}/></div>
   <div><CatalogInput label={uiTitle(t('quantity'))} required type="number" min="0.000001" step="any" value={l.quantity} onChange={e=>set('quantity',e.target.value)}/></div>
   <div><CatalogSelect label={uiTitle(t('pr_basis'))} value={l.basis} onChange={v=>set('basis',v)} options={['piece','box','pallet'].map(value=>({value,label:t('pr_per_'+value)}))}/></div>
   <div><CatalogInput label={uiTitle(t('cat_waste'))} required type="number" min="0" max="99.99" step="any" value={l.waste} onChange={e=>set('waste',e.target.value)}/></div>
   <div><BtnDanger intent="danger" style={{background:'#dc3545',color:'#fff',borderColor:'#dc3545'}} type="button" onClick={()=>update(index,{lines:p.lines.filter((_,j)=>j!==k)})}>{t('delete')}</BtnDanger></div>
  </div>;})}</div>
  <div className="catalog-actions recipe-packing-actions"><BtnSecondary intent="create" type="button" onClick={()=>update(index,{lines:[...p.lines,blankPackingLine()]})}>{t('pr_add_packing')}</BtnSecondary>
  <BtnDanger intent="danger" style={{background:'#dc3545',color:'#fff',borderColor:'#dc3545'}} type="button" onClick={()=>setPacking(packing.filter((_,k)=>k!==index))}>{t('pr_delete_packing')}</BtnDanger></div>
  </>
 </fieldset>)}
 <div className="catalog-actions recipe-packing-add"><BtnSecondary intent="create" type="button" onClick={()=>setPacking([...packing,{packaging_type:crypto.randomUUID(),enabled:true,box_name:'',pieces_per_box:'',boxes_per_pallet:'',lines:[blankPackingLine()]}])}>{t('pr_add_packing_type')}</BtnSecondary></div>
 </section>;
}
