import {moduleAllowed} from '../access';
import {allRows} from '../dataExport.mjs';
import {recipeMatches} from '../catalog/recipeSearch.mjs';
import {registerRevisionWords} from '../catalog/revisionWords';
import {useMachineTypes,machineTypeOptions} from '../catalog/useMachineTypes';
import {uiTitle} from './actionTheme.mjs';
import {registerShippingPacking} from '../inventory/shippingPackingTranslations';
import {registerDowntime} from '../production/downtimeCodes.mjs';
import {materialItemIds,groupWorkstationMaterials,expandWorkstationMaterials,materialClientLabel,validWorkstationMaterials} from '../production/workstationMaterials.mjs';
import ErrorPopup from './ErrorPopup';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { duplicateCatalogRow, hasDuplicateIdentifier } from '../catalog/duplication';
import Modal from 'react-modal';
import Papa from 'papaparse';
import RecipePackingFields from './RecipePackingFields';
import { recipeSelect, normalizeRecipes } from '../production/queries.mjs';
import { blankIngredient,recipePacking } from '../production/model.mjs';
import { registerProduction } from '../production/translations';
import i18nInstance from '../i18n/i18n';
registerProduction(i18nInstance);registerDowntime(i18nInstance);registerRevisionWords(i18nInstance);
import { productionExport } from '../catalog/productionExport.mjs';
import { useTranslation } from 'react-i18next';
import { supabase } from '../supabase/client';
import { subscribeUpdates } from '../realtime';
import { CatalogInput, CatalogSelect } from './SharedCatalogFields';
import { BtnPrimary, BtnSecondary, BtnEditDark, BtnDanger, TablePagination } from './controls';

const unwrap = async query => { const { data, error } = await query; if(error) throw error; return data; };
const ProductionCatalog=forwardRef(function ProductionCatalog({ mode, access, filter='', hideInactive=false, externalControls=false }, ref) {
 const {types:machineTypes,error:typeError}=useMachineTypes();
 const {t,i18n}=useTranslation();registerShippingPacking(i18n);
 const [rows,setRows]=useState([]),[items,setItems]=useState([]),[products,setProducts]=useState([]);
 const [search,setSearch]=useState(''),[machineFilter,setMachineFilter]=useState(''),[edit,setEdit]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [page,setPage]=useState(1),[pageSize,setPageSize]=useState(25),[expanded,setExpanded]=useState(null);
 const manage=!!(moduleAllowed(access?.memberships,access?.admin,'catalogs',true));
 const stations=mode==='stations',outputCategory=mode==='bom-semi'?'SEMI':'FG';
 const refresh=useCallback(async()=>{
  const [r,i,p]=await Promise.all([
   allRows(()=>supabase.from(stations?'inventory_workstations':'inventory_boms').select(stations?'*':recipeSelect).order(stations?'code':'product_part_number')),
   allRows(()=>supabase.from('inventory_items').select('id,producto_id,part_number,part_name,description,category,uom,active').order('part_number')),
   allRows(()=>supabase.from('productos').select('id,part_number,nombre,descripcion,activo,tipo_empaque_retornable,tipo_empaque_expendable,cantidad_por_caja_retornable,cantidad_por_caja_expendable').order('id')),
  ]);
  setRows((stations?(r||[]):normalizeRecipes(r)).filter(x=>!x.archived));setItems(i||[]);setProducts(p||[]);setError('');
 },[stations]);
 useEffect(()=>{let live=true;const load=()=>live&&refresh().catch(e=>setError(e.message));load();setEdit(null);setSearch('');setExpanded(null);
  const off=subscribeUpdates(supabase,'production-catalog-'+mode,['inventory_workstations','inventory_boms','inventory_bom_lines','inventory_bom_packaging','inventory_bom_packaging_lines','catalog_updates','productos'],load);
  return()=>{live=false;off();};},[mode,refresh]);
 const productFor=r=>products.find(p=>p.id===items.find(i=>i.id===r.finished_item_id)?.producto_id || (p.part_number===r.product_part_number && p.part_number!=='NA'));
 const itemFor=r=>items.find(i=>i.id===r.finished_item_id||i.part_number===r.product_part_number);
 const nameFor=r=>itemFor(r)?.part_name||productFor(r)?.nombre||itemFor(r)?.description||'-';
 const categoryFor=r=>itemFor(r)?.category||'FG';
 const status=r=>!r.finished_item_id?'cat_pending_product':productFor(r)?.activo===false?'cat_inactive_product':r.active?'inv_active':'inv_draft';
 const query=(externalControls?filter:search).trim().toLowerCase();
 const visible=rows.filter(r=>(!stations||!machineFilter||r.machine_type===machineFilter)&&(stations||categoryFor(r)===outputCategory)&&(!hideInactive||(r.active&&(stations||productFor(r)?.activo!==false)))&&(stations?(JSON.stringify(r).toLowerCase().includes(query)||(r.raw_material_ids||[]).some(id=>{const i=items.find(x=>x.id===id);return [i?.part_number,i?.part_name,i?.description].join(' ').toLowerCase().includes(query);})):recipeMatches(r,query,items,nameFor(r))));
 useEffect(()=>{setPage(1);},[filter,hideInactive,machineFilter]);
 const totalPages=Math.max(1,Math.ceil(visible.length/pageSize)),currentPage=Math.min(page,totalPages);
 const fmt=value=>Number(value||0).toLocaleString('en-US',{maximumFractionDigits:6});
 async function perform(action){
  if(busy)return;setBusy(true);setError('');
  try{await action();await refresh();setEdit(null);}catch(e){setError(t(e.message,{defaultValue:e.message}));}finally{setBusy(false);}
 }
 function add(){
  if(!manage||busy)return;
  setEdit(stations?{code:'',name:'',machine_type:'',materials:[],raw_material_ids:[],active:true,isNew:true}:{product_part_number:'',version:'',active:true,notes:'',lines:[blankIngredient()],packing:recipePacking({}),isNew:true});
 }
 function editRow(r){
  setEdit(stations?{...r,materials:groupWorkstationMaterials(r.materials),isNew:false}:{...r,lines:r.inventory_bom_lines.length?r.inventory_bom_lines.map(l=>({...l,waste:String(Number(l.waste_rate)*100)})):[blankIngredient()],packing:recipePacking(r,products),isNew:false});
 }
 function duplicate(r){
  if(!manage||busy)return;
  const copy=duplicateCatalogRow(r,stations?'code':'product_part_number');
  setEdit(stations?{...copy,materials:groupWorkstationMaterials(r.materials),isNew:true,duplicated:true}:{...copy,version:'',lines:r.inventory_bom_lines.length?r.inventory_bom_lines.map(l=>({...l,waste:String(Number(l.waste_rate)*100)})):[blankIngredient()],packing:recipePacking(r).map(p=>({...p,packaging_type:crypto.randomUUID()})),isNew:true,duplicated:true});
 }
 async function save(){
  const key=stations?'code':'product_part_number';
  if(!edit[key]?.trim())throw Error('catalog_identifier_required');
  if(edit.isNew&&hasDuplicateIdentifier(rows,key,edit[key]))throw Error('catalog_duplicate_identifier');
  if(stations){
   if(!edit.code.trim()||!edit.name.trim()||!edit.machine_type.trim())throw Error('fill_all_fields');
   const materials=expandWorkstationMaterials(edit.materials,items);
   if(!validWorkstationMaterials(materials,items))throw Error('dt_link_required');
   if(materials.some((m,k)=>!m.item_id&&(edit.isNew||!rows.find(r=>r.code===edit.code)?.materials?.some(old=>old.erp_material===m.erp_material))))throw Error('dt_link_required');
   const raw_material_ids=[...new Set(edit.raw_material_ids||[])];
   if(raw_material_ids.some(id=>!items.some(i=>i.id===id&&['RAW','SEMI'].includes(i.category))))throw Error('dt_raw_invalid');
   if(typeError)throw Error(typeError);
   if(!machineTypes.some(row=>row.name===edit.machine_type&&(row.active||!edit.isNew&&rows.some(r=>r.code===edit.code&&r.machine_type===row.name))))throw Error('mt_invalid');
   const payload={raw_material_ids,code:edit.code.trim().toUpperCase(),name:edit.name.trim(),machine_type:edit.machine_type.trim(),materials,active:!!edit.active};
   if(edit.isNew)await unwrap(supabase.from('inventory_workstations').insert(payload));
   else {const updated=await unwrap(supabase.from('inventory_workstations').update(payload).eq('code',edit.code).select('code'));if(!updated.length)throw Error('receiving_forbidden');}
  }else{
   if(edit.packing.some(p=>p.enabled&&p.lines.some((l,k)=>l.ingredient_id&&p.lines.some((other,j)=>j!==k&&other.ingredient_id===l.ingredient_id))))throw Error('pr_pack_material_duplicate');
   const lines=edit.lines.map(l=>({ingredient_id:l.ingredient_id,quantity_per_unit:Number(l.quantity_per_unit),waste_rate:Number(l.waste)/100}));
   if(!edit.product_part_number.trim()||!items.some(i=>i.part_number===edit.product_part_number&&i.category===outputCategory)||!lines.length||lines.some(l=>!l.ingredient_id||!Number.isFinite(l.quantity_per_unit)||l.quantity_per_unit<=0||!Number.isFinite(l.waste_rate)||l.waste_rate<0||l.waste_rate>=1))throw Error('catalog_recipe_required');
   await unwrap(supabase.rpc('inventory_catalog_recipe',{p_action:'save',p_data:{id:edit.id,product_part_number:edit.product_part_number,version:edit.version||null,active:edit.active,notes:edit.notes,lines,packaging:edit.packing.filter(p=>p.enabled).map(p=>({packaging_type:p.packaging_type,box_name:p.box_name,shipping_dimensions:p.shipping_dimensions||null,pieces_per_box:Number(p.pieces_per_box),boxes_per_pallet:p.lines.some(l=>l.basis==='pallet')?Number(p.boxes_per_pallet):null,lines:p.lines.map(l=>({ingredient_id:l.ingredient_id,quantity:Number(l.quantity),basis:l.basis,waste_rate:Number(l.waste)/100}))}))}}));
  }
 }
 function remove(r){
  if(!window.confirm(t('cat_confirm_delete')))return;
  perform(async()=>{if(stations){const deleted=await unwrap(supabase.from('inventory_workstations').delete().eq('code',r.code).select('code'));if(!deleted.length)throw Error('receiving_forbidden');}
   else await unwrap(supabase.rpc('inventory_catalog_recipe',{p_action:'delete',p_data:{id:r.id}}));});
 }
 function updateLine(index,field,value){
  if(field==='ingredient_id'&&items.find(i=>i.id===value)?.category==='FG'){
   setEdit({...edit,lines:[{ingredient_id:value,quantity_per_unit:'1',waste:'0'}]});return;
  }
  setEdit({...edit,lines:edit.lines.map((l,k)=>k===index?{...l,[field]:value}:l)});
 }
 const outputFor=part=>items.find(i=>i.part_number===part&&['FG','SEMI'].includes(i.category));
 const repackEdit=!!edit&&!stations&&edit.lines.some(l=>items.find(i=>i.id===l.ingredient_id)?.category==='FG');
 function changeOutput(part){
  const item=outputFor(part);
  setEdit({...edit,product_part_number:part,...(repackEdit?{lines:[{ingredient_id:item?.category==='FG'?item.id:'',quantity_per_unit:'1',waste:'0'}]}:{}),...(edit.isNew&&!edit.packing.some(p=>p.enabled)?{packing:recipePacking({product_part_number:part},products)}:{})});
 }
 const existingFor=part=>rows.filter(r=>r.product_part_number.trim().toUpperCase()===part.trim().toUpperCase()).sort((a,b)=>Number(b.active)-Number(a.active)||b.version-a.version)[0];
 const openRecipe=p=>{const existing=existingFor(p.part_number);if(existing){editRow(existing);return;}setEdit({product_part_number:p.part_number,version:'',active:true,notes:'',lines:[blankIngredient()],packing:recipePacking({}),isNew:true});};
 function removeUnconfiguredProduct(p){
  if(!manage||busy||!window.confirm(t('pr_delete_unconfigured_product',{part:p.part_number})))return;
  perform(async()=>{
   const updated=await unwrap(supabase.from(outputCategory==='SEMI'?'inventory_items':'productos').update(outputCategory==='SEMI'?{active:false}:{activo:false}).eq('id',p.id).select('id'));
   if(!updated?.length)throw Error('receiving_forbidden');
  });
 }
 const recipeActions=p=>{const existing=existingFor(p.part_number);return <div className="catalog-row-actions"><BtnEditDark intent="neutral" disabled={!manage||busy} onClick={()=>openRecipe(p)}>{t(existing?'edit':'add')}</BtnEditDark>{existing&&<BtnSecondary intent="create" disabled={!manage||busy} onClick={()=>duplicate(existing)}>{t('cat_duplicate')}</BtnSecondary>}<BtnDanger intent="danger" style={{background:'#dc3545',color:'#fff',borderColor:'#dc3545'}} disabled={!manage||busy} onClick={()=>existing?remove(existing):removeUnconfiguredProduct(p)}>{t('delete')}</BtnDanger></div>;};
 const duplicateRecipe=edit?.isNew&&!stations?existingFor(edit.product_part_number||''):null;
 const noticeMatch=p=>!query||[p.part_number,p.nombre,p.descripcion].join(' ').toLowerCase().includes(query);
 const recipeProducts=outputCategory==='SEMI'?items.filter(i=>i.category==='SEMI').map(i=>({...i,nombre:i.part_name||i.description,descripcion:i.description,activo:i.active})):products;
 const missing=recipeProducts.filter(p=>p.activo&&p.part_number!=='NA'&&!rows.some(r=>r.product_part_number===p.part_number&&r.active&&r.inventory_bom_lines?.length));
 const missingPacking=(outputCategory==='FG'?recipeProducts:[]).filter(p=>p.activo&&p.part_number!=='NA'&&!rows.some(r=>r.product_part_number===p.part_number&&r.active&&r.inventory_bom_packaging?.length));
 const editProduct=edit&&!stations?recipeProducts.find(p=>p.part_number===edit.product_part_number):null;
 function clearFilters(){setMachineFilter('');setSearch('');setPage(1);setExpanded(null);}
 function exportCSV(){
  const data=productionExport({stations,rows:visible,items,nameFor,status,t});
  const csv=Papa.unparse(data,{escapeFormulae:true});
  const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8;'}));
  const a=document.createElement('a');a.href=url;a.download=stations?'workstations.csv':outputCategory==='SEMI'?'bom_semi.csv':'bom_fg.csv';
  document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
 }
 useImperativeHandle(ref,()=>({add,clearFilters,exportCSV}));
 return <div className="catalog-production">
  {!externalControls&&<div className="catalog-actions">
   <CatalogInput label={uiTitle(t('search'))} value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
   <BtnSecondary intent="neutral" onClick={clearFilters}>{t('clear_filters')}</BtnSecondary>
   <BtnSecondary intent="neutral" onClick={exportCSV}>{t('export_csv')}</BtnSecondary>
   <BtnPrimary intent="create" disabled={!manage||busy} onClick={add}>{t('add')}</BtnPrimary>
  </div>}
  {stations&&<div className="catalog-actions"><CatalogSelect label={uiTitle(t('inv_station_type'))} value={machineFilter} onChange={setMachineFilter} options={[{value:'',label:t('pp_all',{defaultValue:t('pl_all')})},...[...new Set(rows.map(r=>r.machine_type).filter(Boolean))].sort().map(value=>({value,label:value}))]}/></div>}
  <ErrorPopup message={error} onClose={()=>setError('')}/>
  {!stations&&query&&!visible.length&&items.some(i=>[i.part_number,i.part_name,i.description].join(' ').toLowerCase().includes(query))&&<div className="inv-message" role="status"><strong>{t('cr_matching_parts')}</strong><p>{t('cr_no_recipe_match')}</p><ul>{items.filter(i=>[i.part_number,i.part_name,i.description].join(' ').toLowerCase().includes(query)).slice(0,10).map(i=><li key={i.id}>{i.part_number} · {i.part_name||i.description} · {i.category}</li>)}</ul></div>}
  {!stations&&<div className="catalog-recipe-notices">
   <details open><summary>{t('cat_missing_recipes',{count:missing.length})}</summary><div className="table-wrap"><table className="table"><thead><tr><th>{uiTitle(t('inv_ref_fg'))}</th><th>{uiTitle(t('name'))}</th><th>{uiTitle(t('description'))}</th><th>{uiTitle(t('actions'))}</th></tr></thead><tbody>{missing.filter(noticeMatch).map(p=><tr key={p.id}><td>{p.part_number}</td><td>{p.nombre}</td><td>{p.descripcion}</td><td>{recipeActions(p)}</td></tr>)}</tbody></table></div></details>
   <details><summary>{t('pr_missing_packing',{count:missingPacking.length})}</summary><div className="table-wrap"><table className="table"><thead><tr><th>{uiTitle(t('inv_ref_fg'))}</th><th>{uiTitle(t('name'))}</th><th>{uiTitle(t('actions'))}</th></tr></thead><tbody>{missingPacking.filter(noticeMatch).map(p=><tr key={p.id}><td>{p.part_number}</td><td>{p.nombre}</td><td>{recipeActions(p)}</td></tr>)}</tbody></table></div></details>
  </div>}
  <div className="table-wrap catalog-table-scroll"><table className={'table '+(stations?'catalog-workstations-table':'catalog-bom-table')}>{stations&&<colgroup><col className="station-code"/><col className="station-name"/><col className="station-type"/><col className="station-materials"/><col className="station-raw"/><col className="station-status"/><col className="station-actions"/></colgroup>}<thead><tr>
   {stations?<><th scope="col">{uiTitle(t('inv_station_code'))}</th><th scope="col">{uiTitle(t('name'))}</th><th scope="col">{uiTitle(t('inv_station_type'))}</th><th scope="col">{uiTitle(t('inv_station_materials'))}</th><th scope="col">{uiTitle(t('dt_raw_materials'))}</th></>:<><th scope="col">{uiTitle(t('inv_ref_fg'))}</th><th scope="col">{uiTitle(t('name'))}</th><th scope="col">{uiTitle(t('inv_version'))}</th><th scope="col">{uiTitle(t('inv_recipe'))}</th></>}
   <th scope="col">{uiTitle(t('status'))}</th><th scope="col">{uiTitle(t('actions'))}</th>
  </tr></thead><tbody>
   {visible.slice((currentPage-1)*pageSize,currentPage*pageSize).map(r=><React.Fragment key={r.id||r.code}><tr>
    {stations?<><td>{r.code}</td><td>{r.name}</td><td>{r.machine_type}</td><td><ul className="station-material-list">{groupWorkstationMaterials(r.materials).map((m,k)=><li key={k}><strong>{m.erp_material}</strong>{(m.product||m.operation)&&<> · {m.product||m.operation}</>}{materialClientLabel(m,items)&&<div>{materialClientLabel(m,items)}</div>}</li>)}</ul></td><td><ul className="station-material-list">{(r.raw_material_ids||[]).map(id=>{const i=items.find(x=>x.id===id);return <li key={id}><strong>{i?.part_number||id}</strong><div>{i?.part_name||i?.description||'—'}</div></li>;})}</ul>{!r.raw_material_ids?.length&&<span className="inv-muted">{t('dt_raw_none')}</span>}</td></>:<><td>{r.product_part_number}</td><td>{nameFor(r)}</td><td>{r.version}</td><td><BtnSecondary intent="neutral" onClick={()=>setExpanded(expanded===r.id?null:r.id)}>{t('cat_ingredients',{count:r.inventory_bom_lines.length})}</BtnSecondary></td></>}
    <td>{t(stations?(r.active?'active':'inactive'):status(r))}</td>
    <td><div className="catalog-row-actions"><BtnEditDark intent="neutral" disabled={!manage||busy} onClick={()=>editRow(r)}>{t('edit')}</BtnEditDark> <BtnSecondary intent="create" disabled={!manage||busy} onClick={()=>duplicate(r)}>{t('cat_duplicate')}</BtnSecondary> <BtnDanger intent="danger" disabled={!manage||busy} onClick={()=>remove(r)}>{t('delete')}</BtnDanger></div></td>
   </tr>
   {!stations&&expanded===r.id&&<tr><td colSpan="6"><table className="table"><thead><tr><th>{uiTitle(t('inv_part'))}</th><th>{uiTitle(t('name'))}</th><th>{uiTitle(t('inv_qty_per_fg'))}</th><th>{uiTitle(t('inv_unit'))}</th><th>{uiTitle(t('cat_waste'))}</th><th>{uiTitle(t('pr_packing_type'))}</th><th>{uiTitle(t('pr_basis'))}</th></tr></thead><tbody>
    {r.inventory_bom_lines.map(l=>{const i=items.find(x=>x.id===l.ingredient_id);return <tr key={l.id}><td>{i?.part_number}</td><td>{i?.part_name||i?.description}</td><td>{fmt(l.quantity_per_unit)}</td><td>{i?.uom}</td><td>{fmt(Number(l.waste_rate)*100)}</td><td>—</td><td>{t('pr_per_piece')}</td></tr>;})}
    {(r.inventory_bom_packaging_lines||[]).map(l=>{const i=items.find(x=>x.id===l.ingredient_id),profile=r.inventory_bom_packaging.find(p=>p.packaging_type===l.packaging_type);return <tr key={l.id}><td>{i?.part_number}</td><td>{i?.part_name||i?.description}</td><td>{fmt(l.quantity)}</td><td>{i?.uom}</td><td>{fmt(Number(l.waste_rate)*100)}</td><td>{profile?.box_name} · {profile?.pieces_per_box} {t('pr_pieces_per_box')}</td><td>{t('pr_per_'+l.basis)}</td></tr>;})}
   </tbody></table></td></tr>}
   </React.Fragment>)}
   {!visible.length&&<tr><td colSpan={stations?7:6}>{t('no_results_found')}</td></tr>}
  </tbody></table><TablePagination totalRows={visible.length} page={currentPage} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={size=>{setPageSize(size);setPage(1);}}/></div>
  <Modal isOpen={!!edit} onRequestClose={()=>!busy&&setEdit(null)} style={{overlay:{zIndex:10000,backgroundColor:'#0008',display:'flex',alignItems:'center',justifyContent:'center',padding:16,boxSizing:'border-box'},content:{position:'relative',top:'auto',right:'auto',bottom:'auto',left:'auto',width:'min(1100px, 100%)',maxHeight:'calc(100dvh - 32px)',transform:'none',boxSizing:'border-box',borderRadius:14,padding:24}}}>
   {edit&&<form className="catalog-page catalog-dialog catalog-recipe-dialog" onSubmit={e=>{e.preventDefault();perform(save);}}>
    <h2>{uiTitle(t(stations?'inv_workstations':outputCategory==='SEMI'?'cat_bom_semi':'cat_bom_fg'))} · {uiTitle(t(edit.isNew?'add':'edit'))}</h2>
    {edit.duplicated&&<p>{t('cat_duplicate_help')}</p>}
    {edit.isNew&&edit[stations?'code':'product_part_number']?.trim()&&hasDuplicateIdentifier(rows,stations?'code':'product_part_number',edit[stations?'code':'product_part_number'])&&<p role="alert" className="inv-message">{t('catalog_duplicate_identifier')}</p>}
    {duplicateRecipe&&<div className="catalog-existing-recipe" role="status"><span>{t('pr_existing_recipe')}</span><BtnEditDark intent="neutral" type="button" disabled={busy} onClick={()=>editRow(duplicateRecipe)}>{t('pr_edit_existing_recipe')}</BtnEditDark></div>}
    <fieldset disabled={busy}><div className="catalog-fields">
    {stations?<><CatalogInput required label={uiTitle(t('inv_station_code'))} disabled={!edit.isNew} value={edit.code} onChange={e=>setEdit({...edit,code:e.target.value})}/>
     <CatalogInput required label={uiTitle(t('name'))} value={edit.name} onChange={e=>setEdit({...edit,name:e.target.value})}/>
     <CatalogSelect disabled={!!typeError} label={uiTitle(t('inv_station_type'))} value={edit.machine_type} onChange={machine_type=>setEdit({...edit,machine_type})} options={machineTypeOptions(machineTypes,[edit.machine_type])}/></>:<>
     <CatalogInput required label={uiTitle(t('inv_ref_fg'))} list="recipe-products" value={edit.product_part_number} onChange={e=>changeOutput(e.target.value.toUpperCase())}/>
     <datalist id="recipe-products">{items.filter(i=>i.category===outputCategory).map(i=><option key={i.id} value={i.part_number}>{i.part_name||products.find(p=>p.id===i.producto_id)?.nombre||i.description}</option>)}</datalist>
     <CatalogInput label={uiTitle(t('name'))} readOnly value={editProduct?.nombre||t('cat_pending_product')}/>
     <CatalogInput label={uiTitle(t('inv_version'))} type="number" min="1" step="1" value={edit.version} onChange={e=>setEdit({...edit,version:e.target.value})}/>
     <CatalogInput label={uiTitle(t('inv_notes'))} value={edit.notes||''} onChange={e=>setEdit({...edit,notes:e.target.value})}/></>}
     <label className="catalog-checkbox"><input type="checkbox" checked={edit.active} onChange={e=>setEdit({...edit,active:e.target.checked})}/>{t('active')}</label>
    </div>
    {stations?<><h3>{uiTitle(t('dt_raw_materials'))}</h3><p className="inv-muted">{t('dt_raw_hint')}</p><CatalogSelect multi label={uiTitle(t('dt_raw_materials'))} value={edit.raw_material_ids||[]} onChange={raw_material_ids=>setEdit(current=>({...current,raw_material_ids}))} options={items.filter(i=>['RAW','SEMI'].includes(i.category)&&(i.active||(edit.raw_material_ids||[]).includes(i.id))).map(i=>({value:i.id,label:i.part_number+' - '+(i.part_name||i.description||'')+' ('+i.category+') · '+(i.uom||'')}))}/><h3>{uiTitle(t('inv_station_materials'))}</h3><p className="inv-muted">{t('dt_product_multi_hint')}</p>{edit.materials.map((m,k)=><div className="catalog-fields" key={k}>
     <CatalogInput label={uiTitle(t('dt_erp'))} value={m.erp_material||''} onChange={e=>setEdit({...edit,materials:edit.materials.map((x,j)=>j===k?{...x,erp_material:e.target.value}:x)})}/>
     <CatalogInput label={uiTitle(t('dt_erp_name'))} value={m.product||m.operation||''} onChange={e=>setEdit({...edit,materials:edit.materials.map((x,j)=>j===k?{...x,product:e.target.value}:x)})}/>
     <CatalogSelect multi label={uiTitle(t('dt_product'))} value={materialItemIds(m)} onChange={item_ids=>setEdit(current=>({...current,materials:current.materials.map((x,j)=>j===k?{...x,item_ids}:x)}))} options={items.filter(i=>['SEMI','FG'].includes(i.category)&&(i.active||materialItemIds(m).includes(i.id))).map(i=>({value:i.id,label:i.part_number+' - '+(i.part_name||i.description)+' ('+i.category+')'}))}/>
     <BtnDanger intent="danger" type="button" onClick={()=>setEdit({...edit,materials:edit.materials.filter((_,j)=>j!==k)})}>{t('delete')}</BtnDanger>
    </div>)}<BtnSecondary intent="create" type="button" onClick={()=>setEdit({...edit,materials:[...edit.materials,{erp_material:'',product:''}]})}>{t('add')}</BtnSecondary></>:<>
     <h3>{uiTitle(t('inv_recipe'))}</h3><p className="inv-muted">{t('pr_repack_hint')}</p>{repackEdit&&<p className="inv-message">{t('pr_repack_exclusive')}</p>}<div className="table-wrap"><table className="table"><thead><tr><th>{uiTitle(t('inv_part'))}</th><th>{uiTitle(t('inv_qty_per_fg'))}</th><th>{uiTitle(t('cat_waste'))}</th><th>{uiTitle(t('actions'))}</th></tr></thead><tbody>
     {edit.lines.map((l,k)=><tr key={k}><td><CatalogSelect multi label={uiTitle(t('inv_part'))} value={l.ingredient_id?[l.ingredient_id]:[]} onChange={ids=>{const fg=ids.find(id=>items.find(i=>i.id===id)?.category==='FG');if(fg){updateLine(k,'ingredient_id',fg);return;}setEdit(v=>({...v,lines:[...v.lines.slice(0,k),...ids.filter(id=>!v.lines.some((other,index)=>index!==k&&other.ingredient_id===id)).map(ingredient_id=>ingredient_id===l.ingredient_id?l:{...blankIngredient(),ingredient_id}),...v.lines.slice(k+1)]}));}} options={items.filter(i=>(['RAW','PACKAGING','SEMI'].includes(i.category)||(i.category==='FG'&&i.id===outputFor(edit.product_part_number)?.id))&&(i.active||i.id===l.ingredient_id)).map(i=>({value:i.id,label:i.part_number+' · '+(i.part_name||i.description)+' ('+i.uom+')'}))}/></td>
      <td><CatalogInput required disabled={repackEdit} label={uiTitle(t('inv_qty_per_fg'))} type="number" min="0.000001" step="any" value={l.quantity_per_unit} onChange={e=>updateLine(k,'quantity_per_unit',e.target.value)}/></td>
      <td><CatalogInput required disabled={repackEdit} label={uiTitle(t('cat_waste'))} type="number" min="0" max="99.99" step="any" value={l.waste} onChange={e=>updateLine(k,'waste',e.target.value)}/></td>
      <td><BtnDanger type="button" onClick={()=>setEdit({...edit,lines:edit.lines.filter((_,j)=>j!==k)})}>{t('delete')}</BtnDanger></td></tr>)}
     </tbody></table></div>
     <BtnSecondary intent="create" disabled={repackEdit} type="button" onClick={()=>setEdit({...edit,lines:[...edit.lines,blankIngredient()]})}>{t('inv_add_ingredient')}</BtnSecondary>
     <RecipePackingFields packing={edit.packing} setPacking={packing=>setEdit({...edit,packing})} items={items}/>
    </>}
    </fieldset>
    
    <div className="catalog-actions catalog-recipe-footer"><BtnPrimary intent="confirm" disabled={busy||!manage||!edit[stations?'code':'product_part_number']?.trim()||(edit.isNew&&hasDuplicateIdentifier(rows,stations?'code':'product_part_number',edit[stations?'code':'product_part_number']))} type="submit">{t('save')}</BtnPrimary><BtnDanger intent="danger" style={{background:'#dc3545',color:'#fff',borderColor:'#dc3545'}} disabled={busy} type="button" onClick={()=>setEdit(null)}>{t('cancel')}</BtnDanger></div>
   </form>}
  </Modal>
 </div>;
});
export default ProductionCatalog;
