import {readDailyReports} from '../production/snapshotDelta.mjs';
import {productionReferences} from '../production/referenceCache.mjs';
import ProductionForceClose from '../production/ProductionForceClose';
import {localDate,productionDate} from '../production/live.mjs';
import {reportActionState,reportNeedsCompletion,machineReviewState,machineReviewPayload,datedStationSummary,summaryPrintReport,machineReviewRows,machineReportGroups} from '../production/machineReports.mjs';
import {dailyReportClock} from '../production/reportClock.mjs';
import {registerReportClock} from '../production/reportClockWords';
import {productionRpc} from '../production/commit';
import {allRows} from '../dataExport.mjs';
import {userCsvTable} from '../businessCsv.mjs';
import KpiTracker from '../production/KpiTracker';
import {ProductionPackingDetails,ProductionExtraWork} from '../components/ProductionDailyDetails';
import {stationLabel,packingRows,blankRawLot} from '../production/dailyDetails.mjs';
import {uiTitle} from '../components/actionTheme.mjs';
import '../production/reportLayout.css';
import {exportWorkbook,registerReportTools} from '../production/reportTools.mjs';
import {stationTypeOptions,workstationProductIds} from '../production/workstationDefaults.mjs';
import DailyPrintDialog from '../production/DailyPrintDialog';
import {codeLabel} from '../production/downtimeCodes.mjs';
import {affectedIds,selectedDowntime,applySelectedDowntime} from '../production/downtimeSelection.mjs';
import {partLabel,lotPartOptions} from '../production/supply.mjs';
import ProductionRework from '../production/ProductionRework';
import {SectionPermission,useRoleAccess} from '../RoleAccess';
import ProductionParameters from '../production/ProductionParameters';
import {groupedReportRows,groupQuantity,dailyProducts,dailyProductOptions,selectProducts,switchProduct,openCapture,sharedTimeRows,registerMulti,changeDailyShared,dailyMissing,addDailyMissing,dailyMachineKey} from '../production/multi.mjs';

import ProductionSupply,{ProductionSupplyAlerts} from '../production/ProductionSupply';
import {useSupply} from '../production/useSupply';
import {changeDailyStation,workstationOptions} from '../production/supply.mjs';
import {registerSupply} from '../production/supplyTranslations';
import ProductionLive from '../production/ProductionLive';

import ErrorPopup from '../components/ErrorPopup';



import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';

import { Navigate,useNavigate } from 'react-router-dom';

import Modal from 'react-modal';

import Papa from 'papaparse';

import {useTranslation} from 'react-i18next';

import ModuleHeading from '../components/ModuleHeading';

import DepartmentNav from '../components/DepartmentNav';

import {CatalogInput,CatalogSelect} from '../components/SharedCatalogFields';

import {BtnPrimary,BtnSecondary,BtnEditDark,BtnDanger,TableFilterPagination} from '../components/controls';

import {supabase} from '../supabase/client';

import {subscribeUpdates,readCatalogVersion} from '../realtime';

import {usePageSection} from '../usePageSection';

import {registerProduction,registerCaptureHints} from '../production/translations';

import {recipeSelect,normalizeRecipes} from '../production/queries.mjs';

import {reportMetrics,consumptionPreview,dailyCarryover,withoutSemiPacking,isRepack,isTurntable,validateReport,prepareReport,reportDowntimes,automaticPallets,packingProfiles,packingLabel} from '../production/model.mjs';

import {ProductionClockInput,ProductionStaffNames,ProductionDowntimes,ProductionCompleteBoxes} from '../components/ProductionCaptureFields';

import {downtimeSchedule,normalizeCapture} from '../production/capture.mjs';

import i18n from '../i18n/i18n';

import './Production.css';

import './Catalogos.css';

registerReportTools(i18n);registerSupply(i18n);registerProduction(i18n);registerCaptureHints(i18n);registerMulti(i18n);

const signedRework=r=>(r.rework_completed===true?1:r.rework_completed===false?-1:0)*Number(r.rework_quantity||0);
const displayRework=r=>r.rework_completed==null?Number(r.rework_quantity||0):signedRework(r);
const unwrap=async q=>{const {data,error}=await q;if(error)throw error;return data;};

const day=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};

registerReportClock(i18n);
const blank=()=>({...dailyReportClock(),id:crypto.randomUUID(),station_code:'',raw_material_lots:[],item_id:'',start_time:'',ends_next_day:false,machine_minutes:'',downtime_minutes:'0',downtime_reason:'',break_count:'0',break_minutes:'0',people:'',machine_quantity:'',scrap_quantity:'0',rework_quantity:'0',packaging_type:'',full_boxes:'',pallets:'0',pieces_per_box:0,turns:'',report_mode:'production',note:'',staff_names:'',status:'draft',downtime_events:[],rework_completed:null,catalog_packing:false});

const productionModalStyle={

 overlay:{position:'fixed',top:0,right:0,bottom:0,left:0,zIndex:10000,backgroundColor:'#0f172a99',display:'flex',alignItems:'center',justifyContent:'center',padding:'16px',boxSizing:'border-box'},

 content:{position:'relative',top:'auto',right:'auto',bottom:'auto',left:'auto',transform:'none',width:'min(1040px, 100%)',maxHeight:'calc(100dvh - 32px)',overflow:'auto',boxSizing:'border-box',padding:'20px',background:'#fff',border:'1px solid #cbd5e1',borderRadius:14}

};

const tables=['production_station_reports','production_station_consumptions','inventory_production_reports','inventory_workstations','inventory_items','inventory_boms','inventory_bom_lines','inventory_bom_packaging','inventory_bom_packaging_lines','inventory_movements','catalog_updates','productos'];

export default function Production({access}) {

 const {t,i18n:lang}=useTranslation(),navigate=useNavigate();
 const roleAccess=useRoleAccess();

 const allowed=access.admin||access.memberships.some(m=>m.department==='production');

 const supervisor=access.admin||access.memberships.some(m=>m.department==='production'&&m.role==='supervisor');

 const manage=supervisor||access.memberships.some(m=>m.department==='production'&&m.role==='lider');

 const [tab,setTab]=usePageSection('production',manage?'dashboard':'partial',['records','summary','partial','dashboard','materials','shifts','parameters','rework','kpi']);

 const supply=useSupply();
 const [finishRun,setFinishRun]=useState(null);
 const [data,setData]=useState({reports:[],items:[],stations:[],boms:[],balances:[],consumptions:[],reporters:[]});

 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');

 const [filter,setFilter]=useState(''),[stationFilter,setStationFilter]=useState(''),[machineType,setMachineType]=useState(''),[statusFilter,setStatusFilter]=useState(''),[dateFilters,setDateFilters]=useState({});
 const defaultsToToday = tab === 'records' ? productionDate() : '';
 const {from=defaultsToToday,to=defaultsToToday}=dateFilters[tab]||{};
 const setFrom=from=>setDateFilters(previous=>({...previous,[tab]:{...previous[tab],from}}));
 const setTo=to=>setDateFilters(previous=>({...previous,[tab]:{...previous[tab],to}}));

 const [page,setPage]=useState(1),[pageSize,setPageSize]=useState(10),[edit,setEdit]=useState(null),[dailyStationLocked,setDailyStationLocked]=useState(false),[review,setReview]=useState(null);

 const [dailyChoice,setDailyChoice]=useState(null),[confirming,setConfirming]=useState(false),[printReport,setPrintReport]=useState(null);

 const lock=useRef(false),live=useRef(true),request=useRef(0),form=useRef(null);

 const fmt=value=>Number(value||0).toLocaleString('en-US',{maximumFractionDigits:3});

 const referenceCache=useRef(null),reportsCache=useRef(null);
 const needsDaily=['records','summary'].includes(tab);
 const scope=JSON.stringify([access.userId,access.admin,access.memberships]);
 const refresh=useCallback(async()=>{
  if(!allowed)return;const n=++request.current;
  
  const [reference,reports,balances]=await Promise.all([
   readCatalogVersion(supabase).then(row=>productionReferences(referenceCache,scope,row?.production_reference_version,needsDaily,async()=>{
    const [items,stations,reporters]=await Promise.all([
     allRows(()=>supabase.from('inventory_items').select('id,producto_id,part_number,part_name,description,category,uom,active,packing_type,productos(nombre,descripcion,tipo_empaque_retornable,tipo_empaque_expendable,cantidad_por_caja_retornable,cantidad_por_caja_expendable)').order('part_number').order('id')),
     allRows(()=>supabase.from('inventory_workstations').select('*').order('code')),
     unwrap(supabase.from('operadores').select('uid,nombre'))
    ]);
    return {items:items.map(i=>({...i,part_name:i.productos?.nombre||i.part_name,description:i.productos?.descripcion??i.description})),stations,reporters};
   },async()=>normalizeRecipes(await allRows(()=>supabase.from('inventory_boms').select(recipeSelect).eq('archived',false).order('id'))))),
   needsDaily?readDailyReports(supabase,reportsCache,()=>allRows(()=>supabase.from('production_station_reports').select('*').order('production_date',{ascending:false}).order('created_at',{ascending:false}).order('id'))):Promise.resolve([]),
   needsDaily?unwrap(supabase.from('inventory_balances').select('item_id,area,quantity')):Promise.resolve([])
  ]);
  if(live.current&&n===request.current){setData({...reference,reports,balances});setError('');setLoading(false);}
  
 },[allowed,needsDaily,scope]);
 useEffect(()=>{live.current=true;setLoading(true);refresh().catch(e=>{if(live.current){setError(e.message);setLoading(false);}});const off=subscribeUpdates(supabase,'production-web',tables,()=>refresh().catch(e=>live.current&&setError(e.message)));return()=>{live.current=false;++request.current;reportsCache.current=null;off();};},[refresh]);

 const [reportConsumption,setReportConsumption]=useState({id:null,rows:[],loading:false,error:''});
 const postedReviewId=review?.status==='posted'?review.id:null;
 useEffect(()=>{
  if(!postedReviewId){setReportConsumption({id:null,rows:[],loading:false,error:''});return;}
  let active=true;setReportConsumption({id:postedReviewId,rows:[],loading:true,error:''});
  allRows(()=>supabase.from('production_station_consumptions').select('ingredient_id,area,source,quantity,report_id').eq('report_id',postedReviewId).order('ingredient_id').order('area').order('source'))
   .then(rows=>{if(active)setReportConsumption({id:postedReviewId,rows,loading:false,error:''});})
   .catch(e=>{if(active)setReportConsumption({id:postedReviewId,rows:[],loading:false,error:e.message||t('pr_load_error')});});
  return()=>{active=false;};
 },[postedReviewId,data.reports,scope,t]);

 const reporterName=uid=>data.reporters.find(person=>person.uid===uid)?.nombre||'—';
 const lotMaterials=lotPartOptions(supply.data,data.stations,data.items,edit?.station_code);
 const itemFor=r=>data.items.find(i=>i.id===r.item_id),stationFor=r=>data.stations.find(s=>s.code===r.station_code);
 const captureWithCarryover=(r,bom)=>withoutSemiPacking({...normalizeCapture(r),carryover_quantity:dailyCarryover(r,itemFor(r),bom,data.reports)},itemFor(r));

 const bomFor=r=>data.boms.find(b=>b.id===r.bom_id)||data.boms.find(b=>b.finished_item_id===r.item_id&&b.active);

 const profilesFor=(r,bom=bomFor(r))=>r.catalog_packing===false?(bom?.inventory_bom_packaging||[]):packingProfiles(itemFor(r),bom,data.items);

 const profileFor=(r,bom=bomFor(r))=>profilesFor(r,bom).find(p=>p.packaging_type===r.packaging_type);

 const packingName=r=>r.packing_breakdown?.length?r.packing_breakdown.map(p=>(p.box_name||packingLabel(profilesFor(r).find(x=>x.packaging_type===p.packaging_type)))+' × '+p.full_boxes).join(' / '):r.packing_box_name||packingLabel(profileFor(r))||(['returnable','expendable'].includes(r.packaging_type)?t('pr_'+r.packaging_type):'');

 const editable=r=>r.status==='draft';
 const reviewState=machineReviewState(review,data.reports,supply.data.runs);
 const completeReport=r=>{setDailyStationLocked(true);setReview(null);setError('');const capture={...openCapture(r,data.reports,supply.data.runs),turns:r.turns??'',packaging_type:r.packaging_type||'',downtime_events:reportDowntimes(r,{forEdit:true})};const missing=dailyMissing(capture,data.reports,supply.data.runs,r.station_code==='SERVICE-PART'?[]:workstationProductIds(stationFor(r),data.items,['FG','SEMI'],[]));if(missing.length)setDailyChoice({capture,missing});else setEdit(capture);};

 const filtered=useMemo(()=>data.reports.filter(r=>{

  const i=data.items.find(i=>i.id===r.item_id),s=data.stations.find(s=>s.code===r.station_code);

  return (!machineType||s?.machine_type===machineType)&&(tab==='records'&&!supervisor||!stationFilter||r.station_code===stationFilter)&&(tab==='records'&&!supervisor||!statusFilter||r.status===statusFilter)&&(!from||r.production_date>=from)&&(!to||r.production_date<=to)&&(tab==='records'&&!supervisor||!filter.trim()||[i?.part_number,i?.part_name,s?.name,r.station_code,r.note].join(' ').toLowerCase().includes(filter.trim().toLowerCase()));

 }),[data,stationFilter,machineType,statusFilter,from,to,filter,tab,supervisor]);

 const dailyGroups=machineReportGroups(filtered,supply.data.runs);
 const dailyRows=dailyGroups.flatMap(group=>group.reports.map(r=>({group,r})));

 useEffect(()=>setPage(1),[filter,stationFilter,machineType,statusFilter,from,to]);

 async function action(type,r) {
  if(['save','submit'].includes(type)&&dailyProducts(r).some(p=>!workstationProductIds(data.stations.find(s=>s.code===r.station_code),data.items).includes(p.item_id)&&!data.reports.some(old=>old.id===p.id&&old.station_code===r.station_code&&old.item_id===p.item_id))){setError(t('pr_output_required'));return;}

  if((type==='save'||type==='submit')&&(r.products?.length>1||r.capture_group_id)){return saveProducts(type,r);}

  if(type==='save'||type==='submit'){

   const bom=data.boms.find(b=>b.finished_item_id===r.item_id&&b.active);

   const schedule=downtimeSchedule(r);if(schedule.error){setError(t(schedule.error));return;}

   r=prepareReport(captureWithCarryover(r,bom),bom,profileFor(r,bom));

  }

  if(lock.current)return;lock.current=true;setBusy(true);setError('');setMessage('');

  try {

   const payload=type==='save'||type==='submit'?{timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,...Object.fromEntries(Object.entries(r).filter(([k])=>!['products','created_by','created_at','updated_at','reviewed_by','reviewed_at','inventory_report_id','good_quantity','packed_quantity','elapsed_minutes','bom_id','status'].includes(k)))}:['post','return'].includes(type)?machineReviewPayload(r,data.reports,supply.data.runs):{id:r.id};

   if(type==='save'||type==='submit'){

    const selectedBom=data.boms.find(b=>b.finished_item_id===r.item_id&&b.active);

    const validation=validateReport(r,{station:stationFor(r),bom:selectedBom,profile:profileFor(r,selectedBom),forSubmit:type==='submit'});

    if(validation)throw Error(validation);

    for(const k of ['machine_minutes','downtime_minutes','break_count','break_minutes','people','machine_quantity','scrap_quantity','rework_quantity','full_boxes','pallets'])payload[k]=Number(payload[k]);

    payload.turns=payload.turns===''||payload.turns==null?null:Number(payload.turns);

    payload.packaging_type=payload.packaging_type||null;
    if(payload.carryover_quantity!=null)payload.carryover_quantity=Number(payload.carryover_quantity);

   }

   await unwrap(productionRpc('production_station_action',{p_action:type,p_data:payload}));

   await refresh();setEdit(null);setReview(null);setConfirming(false);setMessage('');

  } catch(e){const translated=t(e.message,{defaultValue:''});setError(translated&&translated!==e.message?translated:t('pr_save_error'));}finally{lock.current=false;setBusy(false);}

 }

 async function saveProducts(type,edit){

  if(lock.current)return;

  const products=[];

  try{

   for(const row of dailyProducts(edit)){

    const bom=data.boms.find(b=>b.finished_item_id===row.item_id&&b.active),profile=profileFor(row,bom);

    const schedule=downtimeSchedule(row);if(schedule.error)throw Error(schedule.error);

    const r=prepareReport(captureWithCarryover(row,bom),bom,profile),problem=validateReport(r,{station:stationFor(r),bom,profile,forSubmit:type==='submit'});

    if(problem){setEdit(switchProduct(edit,row.item_id));throw Error(problem);}

    const payload={timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,...Object.fromEntries(Object.entries(r).filter(([k])=>!['products','created_by','created_at','updated_at','reviewed_by','reviewed_at','inventory_report_id','good_quantity','packed_quantity','elapsed_minutes','bom_id','status','packing_item_id','packing_box_name'].includes(k)))};

    for(const k of ['machine_minutes','downtime_minutes','break_count','break_minutes','people','machine_quantity','scrap_quantity','rework_quantity','full_boxes','pallets'])payload[k]=Number(payload[k]);

    payload.turns=payload.turns===''||payload.turns==null?null:Number(payload.turns);payload.packaging_type=payload.packaging_type||null;
    if(payload.carryover_quantity!=null)payload.carryover_quantity=Number(payload.carryover_quantity);

    products.push(payload);

   }

   lock.current=true;setBusy(true);

   await unwrap(productionRpc('production_station_action',{p_action:type,p_data:{capture_group_id:edit.capture_group_id||edit.group_id,machine_session_id:edit.machine_session_id,products}}));

   await refresh();setEdit(null);setMessage('');

  }catch(e){setError(t(e.message,{defaultValue:t('pr_save_error')}));}finally{lock.current=false;setBusy(false);}

 }

 const timeRowIds=useMemo(()=>new Set(sharedTimeRows(filtered).map(r=>r.id)),[filtered]);

 const totals=filtered.reduce((a,r)=>{

  const m=reportMetrics(r);

  for(const key of ['machine_quantity','scrap_quantity','rework_quantity','good_quantity','full_boxes','packed_quantity'])a[key]+=key==='rework_quantity'?signedRework(r):Number(r[key]||0);

  if(timeRowIds.has(r.id)){a.elapsed+=Number(r.elapsed_minutes||0);a.machine+=Number(r.machine_minutes||0);a.downtime+=m.totalDowntime;a.breaks+=Number(r.break_minutes||0);a.labor+=m.laborHours;}

  return a;

 },{machine_quantity:0,scrap_quantity:0,rework_quantity:0,good_quantity:0,full_boxes:0,packed_quantity:0,elapsed:0,machine:0,downtime:0,breaks:0,labor:0});

 const byStation=Object.values(filtered.reduce((a,r)=>{

  const key=JSON.stringify([r.production_date,r.station_code]);const s=a[key]||(a[key]={code:r.station_code,production_date:r.production_date,pieces:0,scrap:0,rework:0,boxes:0,machine:0,downtime:0,labor:0});

  s.pieces+=Number(r.machine_quantity);s.scrap+=Number(r.scrap_quantity);s.rework+=signedRework(r);s.boxes+=Number(r.full_boxes);if(timeRowIds.has(r.id)){s.machine+=Number(r.machine_minutes);s.downtime+=reportMetrics(r).totalDowntime;s.labor+=reportMetrics(r).laborHours;}return a;

 },{}));

 async function exportCsv(excel=false) {

  const records=filtered.map(r=>({

   [t('pr_date')]:r.production_date,[t('pr_station')]:r.station_code,[t('name')]:stationFor(r)?.name,

   [t('inv_part')]:partLabel(itemFor(r)),[t('pr_reporter')]:reporterName(r.created_by),[t('description')]:itemFor(r)?.description,

   [t('pr_start')]:r.start_time,[t('rp_time')]:r.end_time,[t('rp_saved')]:r.created_at,

   [t('pr_total_hours')]:r.elapsed_minutes/60,[t('pr_worked_hours')]:reportMetrics(r).worked/60,[t('pr_labor_hours')]:reportMetrics(r).laborHours,

   [t('pr_machine_minutes')]:r.machine_minutes,[t('pr_total_downtime')]:reportMetrics(r).totalDowntime,[t('pr_downtime_section')]:reportDowntimes(r).map(d=>codeLabel(d,t)+': '+d.minutes+' '+(d.note||'')).join(' / '),[t('pr_people')]:r.people,

   [t('pr_machine_quantity')]:r.machine_quantity,[t('pr_good')]:r.good_quantity,[t('pr_scrap')]:r.scrap_quantity,[t('pr_rework')]:displayRework(r),

   [t('pr_packing_type')]:packingName(r),[t('pr_boxes')]:r.full_boxes,[t('pr_pallets')]:r.pallets,[t('pr_packed')]:r.packed_quantity,

   [t('pr_turns')]:r.turns??'',[t('status')]:t('pr_'+r.status),[t('inv_notes')]:r.note,[t('pr_staff_names')]:r.staff_names||'','Extra Work':(r.break_work||[]).map(w=>w.minutes+' min × '+w.people+' '+t('pr_people')).join(' / ')

  }));const table=userCsvTable(records,[t('pr_date')]);const csv=Papa.unparse(table,{escapeFormulae:true});

  if(excel===true){try{await exportWorkbook('Production_'+tab,table.fields,table.data);}catch(e){setError(t('pr_save_error'));}return;}
  const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='production.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);

 }

 const eBom=edit?data.boms.find(b=>b.finished_item_id===edit.item_id&&b.active):null;

 const eProfile=edit?profileFor(edit,eBom):null;

 const semiOutput=edit&&itemFor(edit)?.category==='SEMI';
 
 const captured=edit?captureWithCarryover(edit,eBom):null;

 const metrics=edit?reportMetrics(captured,eProfile):null;

 const scheduleError=edit?downtimeSchedule(edit).error:null;

 const repack=edit&&isRepack(eBom,edit.item_id);

 const preview=r=>r.status==='posted'?(reportConsumption.id===r.id?reportConsumption.rows:[]):consumptionPreview(withoutSemiPacking(normalizeCapture(r),itemFor(r)),bomFor(r),data.items,profileFor(r));

 const stock=(id,area)=>Number(data.balances.find(b=>b.item_id===id&&b.area===area)?.quantity||0);

 const summaryRows=datedStationSummary(filtered,uid=>data.reporters.find(person=>person.uid===uid)?.nombre).flatMap(group=>group.products.map((product,index)=>({group,product,index})));
 const tableRows=tab==='summary'?summaryRows:dailyRows,tablePages=Math.max(1,Math.ceil(tableRows.length/pageSize)),tablePage=Math.min(page,tablePages),tableSlice={rows:tableRows.slice((tablePage-1)*pageSize,tablePage*pageSize),current:tablePage,pages:tablePages,total:tableRows.length};
 const tablePaging=<TableFilterPagination slice={tableSlice} query={filter} size={pageSize} pageSizeOptions={[10,25,50,100]} onQueryChange={setFilter} onSizeChange={size=>{setPageSize(size);setPage(1);}} onPageChange={setPage}/>;
 const baseKeys=['pr_date','pr_station','pr_part_name','pr_reporter','pr_machine_quantity','pr_good','pr_scrap','pr_rework','pr_boxes'];
 const dailyKeys=[...baseKeys,'pr_packing_type','pr_machine_minutes','pr_downtime','pr_people','pr_total_hours','pr_labor_hours','pr_turns','status','actions'],summaryKeys=[...baseKeys,'pr_machine_minutes','pr_downtime','pr_labor_hours','actions'];
 const colWidths={pr_date:110,pr_station:180,pr_part_name:255,pr_reporter:125,pr_machine_quantity:94,pr_good:78,pr_scrap:74,pr_rework:90,pr_boxes:72,pr_packing_type:130,pr_machine_minutes:100,pr_downtime:100,pr_people:88,pr_total_hours:85,pr_labor_hours:102,pr_turns:96,status:138,actions:170};
 const reportTableHead=keys=><><colgroup>{keys.map(key=><col key={key} style={{width:colWidths[key]}}/>)}</colgroup><thead><tr>{keys.map(key=><th key={key}>{uiTitle(t(key,{defaultValue:key==='pr_part_name'?'Part - Name':key}))}</th>)}</tr></thead></>;
 const numeric=(key,label,{min=0,step='1',required=true}={})=><CatalogInput key={key} label={uiTitle(t(label))} placeholder={t(key==='people'?'pr_enter_people':'pr_enter_value',{field:t(label)})} required={required} inputMode={step==='1'?'numeric':'decimal'} type="number" min={min} step={step} value={edit[key]??''} onChange={ev=>setEdit(groupQuantity(edit,{[key]:ev.target.value},data.items))}/>;

 const consumptionTable=r=>r.status==='posted'&&(reportConsumption.id!==r.id||reportConsumption.loading||reportConsumption.error)?<p role={reportConsumption.error?'alert':'status'}>{reportConsumption.error||t('loading')}</p>:<div className="table-wrap"><table className="table"><thead><tr><th>{uiTitle(t('inv_part'))}</th><th>{uiTitle(t('name'))}</th><th>{uiTitle(t('inv_area'))}</th><th>{uiTitle(t('pr_consume'))}</th><th>{uiTitle(t('inv_unit'))}</th>{r.status!=='posted'&&<th>{uiTitle(t('inv_balance'))}</th>}</tr></thead><tbody>

  {preview(r).map(c=>{const i=data.items.find(i=>i.id===c.ingredient_id);return <tr key={c.ingredient_id+c.area+c.source}><td>{i?.part_number}</td><td>{i?.part_name}</td><td>{t('inv_area_'+c.area)}</td><td>{fmt(c.quantity)}</td><td>{i?.uom}</td>{r.status!=='posted'&&<td className={stock(c.ingredient_id,c.area)<c.quantity?'production-short':''}>{fmt(stock(c.ingredient_id,c.area))}</td>}</tr>;})}

 </tbody></table></div>;

 if(!allowed)return <Navigate to="/inicio" replace/>;

 return <>{printReport&&<DailyPrintDialog report={printReport} onClose={()=>setPrintReport(null)}/>}<div className="module-department-nav"><ModuleHeading title={uiTitle(t('global_production'))}/><DepartmentNav department="production" value={tab} onChange={setTab} label={uiTitle(t('global_production'))} items={[...(manage||roleAccess?.can('production','dashboard')?[{key:'dashboard',label:t('pl_dashboard')}]:[]),{key:'summary',label:t('pr_summary')},...(manage?[{key:'kpi',label:'Daehan KPI Tracker'}]:[]),{key:'partial',label:t('pl_partial')},{key:'records',label:t('pr_records')},{key:'materials',label:t('ps_materials')},...(manage?[{key:'parameters',label:t('pp_capture')}]:[]),{key:'rework',label:t('rw_title')},...(manage?[{key:'shifts',label:t('ps_shifts')}]:[])]} /></div>

 <ProductionSupplyAlerts enabled={manage&&!edit&&!review} items={data.items} rows={supply.rows}/>
 <main className="page-container page-container--fluid production-page production-report-surface">

  {access.memberships.some(m=>m.active!==false&&m.department==='production'&&m.role==='supervisor')&&<ProductionForceClose supply={supply} stations={data.stations} items={data.items} onClosed={refresh}/>}
  <SectionPermission department="production" activity={tab}>{tab==='kpi'?<KpiTracker/>:tab==='rework'?<ProductionRework reporterName={access.name} canReview={access.admin||access.memberships.some(m=>m.department==='quality'&&m.role==='supervisor')}/>:tab==='parameters'?<ProductionParameters stationSchedule={supply.data} mode={tab} manage={manage} supervisor={supervisor} reporterName={reporterName(access.userId)} items={data.items} stations={data.stations}/>:['materials','shifts'].includes(tab)?<ProductionSupply supply={supply} onCloseShift={r=>{setFinishRun(r);setTab('partial');}} mode={tab} items={data.items} stations={data.stations} manage={manage}/>:['partial','dashboard'].includes(tab)?<ProductionLive supply={supply} finishRun={finishRun} onFinishHandled={()=>setFinishRun(null)} key={tab} reporterName={reporterName(access.userId)} reporters={data.reporters} items={data.items} stations={data.stations} supervisor={supervisor} leader={!supervisor&&access.memberships.some(m=>m.department==='production'&&m.role==='lider'&&m.active!==false)} mode={tab}/>:<section className="card">

   <div className="catalog-toolbar"><header className="live-page-header"><div><p className="live-eyebrow">{t('global_production')}</p><h2 className="module-title">{uiTitle(t(tab==='summary'?'pr_summary':'pr_records'))}</h2></div></header>

   <div className="report-filters">{(tab==='summary'||supervisor)&&<>

    <CatalogInput label={uiTitle(t('pr_from'))} type="date" value={from} onChange={ev=>setFrom(ev.target.value)}/>

    <CatalogInput label={uiTitle(t('pr_to'))} type="date" value={to} onChange={ev=>setTo(ev.target.value)}/>

    <CatalogSelect label={uiTitle(t('pr_station'))} value={stationFilter} onChange={setStationFilter} options={[{value:'',label:t('rc_all')},...data.stations.map(s=>({value:s.code,label:s.code+' · '+s.name}))]}/>

    <CatalogSelect label={uiTitle(t('pr_machine_type_filter'))} value={machineType} onChange={setMachineType} options={stationTypeOptions(data.stations,t('pl_all'))}/>
    <CatalogSelect label={uiTitle(t('status'))} value={statusFilter} onChange={setStatusFilter} options={[{value:'',label:t('rc_all')},...['draft','submitted','posted'].map(value=>({value,label:t('pr_'+value)}))]}/>



   </>}{tab==='records'&&!supervisor&&<CatalogSelect label={uiTitle(t('pr_machine_type_filter'))} value={machineType} onChange={setMachineType} options={stationTypeOptions(data.stations,t('pl_all'))}/>}</div><div className="report-actions">

    {(tab==='summary'||supervisor)&&<><BtnSecondary intent="neutral" data-report-action="clear" onClick={()=>{setFilter('');setStationFilter('');setMachineType('');setStatusFilter('');setDateFilters(previous=>({...previous,[tab]:{}}));}}>{t('clear_filters')}</BtnSecondary>

    <BtnSecondary intent="neutral" data-report-action="export" onClick={()=>exportCsv(true)}>{t('rt_excel')}</BtnSecondary></>}<BtnPrimary intent="create" disabled={busy||loading} onClick={()=>{setError('');setDailyStationLocked(false);setEdit({...blank(),group_id:crypto.randomUUID()});}}>➕ {t('pr_new_report')}</BtnPrimary>

    

   </div></div>

   {message&&<p role="status" className="inv-message">{message}</p>}

   <p className="inv-muted">{t('pr_workflow_hint')}</p>

   {tab==='records'&&!loading&&filtered.some(r=>r.progress_draft&&r.status==='draft')&&<div className="production-pending-reports"><h3>{uiTitle(t('ps_pending_daily'))}</h3>{filtered.filter((r,index,rows)=>r.progress_draft&&r.status==='draft'&&rows.findIndex(other=>dailyMachineKey(other,supply.data.runs)===dailyMachineKey(r,supply.data.runs))===index).map(r=><div className="production-pending-report" key={r.id}><span>{r.production_date} · {stationLabel(r,data.stations)}</span><BtnPrimary intent="danger" onClick={()=>completeReport(r)}>{t('ps_complete_daily')}</BtnPrimary></div>)}</div>}
   {loading?<p>{t('loading')}</p>:tab==='summary'?<>

    <p className="inv-muted">{t('pr_summary_hint')}</p><div className="production-metrics">{[['pr_machine_quantity',totals.machine_quantity],['pr_good',totals.good_quantity],['pr_scrap',totals.scrap_quantity],['pr_rework',totals.rework_quantity],['pr_boxes',totals.full_boxes],['pr_labor_hours',totals.labor]].map(([label,value])=><div key={label}><span>{t(label)}</span><strong>{fmt(value)}</strong></div>)}</div>

    {tablePaging}<div className="table-wrap catalog-table-scroll"><table className="table production-summary-table standardized-production-table" style={{minWidth:summaryKeys.reduce((sum,k)=>sum+colWidths[k],0)}}>{reportTableHead(summaryKeys)}<tbody>{tableSlice.rows.map(({group,product,index})=>{const machine=byStation.find(s=>s.code===group.code&&s.production_date===group.production_date),incomplete=group.reports.find(reportNeedsCompletion),actionState=reportActionState(group.reports);return <tr key={group.key+'|'+product.item_id}><td>{group.production_date}</td><td>{stationLabel({station_code:group.code},data.stations)}</td><td>{partLabel(data.items.find(i=>i.id===product.item_id))}</td><td>{[...product.reporters].join(', ')||'—'}</td>{['machine_quantity','good_quantity','scrap_quantity','rework_quantity','full_boxes'].map(key=><td key={key}>{fmt(product[key])}</td>)}{['machine','downtime','labor'].map(key=><td key={key}>{index===0?fmt(machine?.[key]):'—'}</td>)}<td>{manage&&<div className="production-row-actions">{incomplete?<BtnEditDark intent="danger" disabled={busy} onClick={()=>completeReport(incomplete)}>{t('ps_complete_daily')}</BtnEditDark>:<><BtnSecondary intent={actionState.intent} disabled={busy} onClick={()=>{setError('');setConfirming(false);setReview(group.reports.find(r=>r.status!=='posted')||group.reports[0]);}}>{t(actionState.detailKey)}</BtnSecondary><BtnEditDark intent="neutral" disabled={busy} onClick={()=>setPrintReport(summaryPrintReport(group,supply.data.runs))}>{t('dt_print')}</BtnEditDark></>}</div>}</td></tr>;})}{!tableSlice.total&&<tr><td colSpan={summaryKeys.length}>{t('no_results_found')}</td></tr>}</tbody></table></div>
   </>:<>{tablePaging}<div className="table-wrap catalog-table-scroll"><table className="table production-daily-table standardized-production-table" style={{minWidth:dailyKeys.reduce((sum,k)=>sum+colWidths[k],0)}}>{reportTableHead(dailyKeys)}<tbody>
    {tableSlice.rows.map(({group,r})=>{const anchor=group.reports[0],incomplete=group.reports.find(reportNeedsCompletion),actionState=reportActionState(group.reports);return <tr key={r.id}><td>{r.production_date}</td><td>{stationLabel(r,data.stations)}</td><td>{partLabel(itemFor(r))}</td><td>{data.reporters.find(person=>person.uid===r.created_by)?.nombre||'—'}</td>{['machine_quantity','good_quantity','scrap_quantity','rework_quantity','full_boxes'].map(k=><td key={k}>{fmt(k==='rework_quantity'?displayRework(r):r[k])}</td>)}<td>{packingName(r)||'—'}</td><td>{fmt(r.machine_minutes)}</td><td>{fmt(reportMetrics(r).totalDowntime)}</td><td>{r.people}</td><td>{fmt(r.elapsed_minutes/60)}</td><td>{fmt(reportMetrics(r).laborHours)}</td><td>{r.turns??'—'}</td><td><span className={'production-status production-status-'+r.status}>{t('pr_'+r.status)}</span></td><td><div className="production-row-actions">{incomplete?<BtnPrimary intent="danger" disabled={busy} onClick={()=>completeReport(incomplete)}>{t('ps_complete_daily')}</BtnPrimary>:<><BtnSecondary intent={actionState.intent} disabled={busy} onClick={()=>{setError('');setConfirming(false);setReview(anchor);}}>{t(actionState.detailKey)}</BtnSecondary>{manage&&<BtnEditDark intent="neutral" disabled={busy} onClick={()=>setPrintReport(anchor)}>{t('dt_print')}</BtnEditDark>}</>}</div></td></tr>;})}
    {!tableSlice.total&&<tr><td colSpan={dailyKeys.length}>{t('no_results_found')}</td></tr>}
   </tbody></table></div></>}

  </section>}</SectionPermission></main>

<Modal portalClassName="production-report-portal" isOpen={!!dailyChoice} onRequestClose={()=>setDailyChoice(null)} style={productionModalStyle} contentLabel={uiTitle(t('dx_missing_title'))}>{dailyChoice&&<><h2>{uiTitle(t('dx_missing_title'))}</h2><p>{t('dx_missing_hint')}</p>{dailyChoice.missing.map((part,index)=><label className="catalog-checkbox" key={part.item_id}><input type="checkbox" checked={part.selected} onChange={e=>setDailyChoice({...dailyChoice,missing:dailyChoice.missing.map((p,i)=>i===index?{...p,selected:e.target.checked}:p)})}/>{partLabel(data.items.find(i=>i.id===part.item_id))}</label>)}<div className="live-row-actions" style={{marginTop:20}}><BtnPrimary intent="confirm" onClick={()=>{setEdit(addDailyMissing(dailyChoice.capture,dailyChoice.missing,data.reports,()=>crypto.randomUUID()));setDailyChoice(null);}}>{t('dx_add_parts')}</BtnPrimary><BtnSecondary intent="neutral" onClick={()=>{setEdit(dailyChoice.capture);setDailyChoice(null);}}>{t('dx_only_ready')}</BtnSecondary><BtnSecondary intent="danger" onClick={()=>setDailyChoice(null)}>{t('cancel')}</BtnSecondary></div></>}</Modal>
 <Modal portalClassName="production-report-portal" className="production-modal" isOpen={!!edit} contentLabel={uiTitle(t('pr_new_report'))} onRequestClose={()=>!busy&&setEdit(null)} style={productionModalStyle}>

 {edit&&<form ref={form} className="production-form production-dialog" onSubmit={ev=>{ev.preventDefault();action('save',edit);}}>

  <header className="production-dialog-header"><h2>{uiTitle(t('pr_new_report'))}</h2><p className="inv-muted">{t('pr_current_reporter')}: {reporterName(access.userId)}</p></header>

  <fieldset disabled={busy} className="production-editor">
  <section className="production-section"><h3>{uiTitle(t('pr_identity_section'))}</h3><div className="production-form-grid">

   <CatalogSelect disabled={busy||dailyStationLocked} label={uiTitle(t('pr_station'))} value={edit.station_code} onChange={station_code=>setEdit(current=>changeDailyStation(current,station_code,{locked:dailyStationLocked,blank,runs:supply.data.runs,reports:data.reports,configured:station_code==="SERVICE-PART"?[]:workstationProductIds(data.stations.find(s=>s.code===station_code),data.items),newId:()=>crypto.randomUUID()}))} options={workstationOptions(data.stations,supply.data,edit.production_date||localDate(),edit.station_code,t('ps_unscheduled_stations'))}/>

   <CatalogSelect multi disabled={busy||!!edit.created_at} label={uiTitle(t('inv_part'))} value={dailyProducts(edit).map(r=>r.item_id)} onChange={ids=>setEdit(current=>selectProducts(current,ids,()=>crypto.randomUUID(),supply.data.runs,data.reports))} options={data.items.filter(i=>dailyProductOptions(edit,supply.data.runs,workstationProductIds(data.stations.find(s=>s.code===edit.station_code),data.items)).includes(i.id)).map(i=>({value:i.id,label:i.part_number+' · '+i.part_name}))}/>

 

   

  </div></section>

  <section className="production-section"><h3>{uiTitle(t('pr_shift_section'))}</h3><div className="production-form-grid production-form-grid-four">

   <CatalogInput hint={t('dx_date_hint')} readOnly={!!edit.shift_session_id||!!edit.live_run_id} label={uiTitle(t('pl_start_date'))} required type="date" value={edit.start_calendar_date||edit.production_date} onChange={ev=>setEdit(changeDailyShared(edit,{start_calendar_date:ev.target.value}))}/>

   <ProductionClockInput disabled={!!edit.shift_session_id||!!edit.live_run_id} label={uiTitle(t('pr_start'))} value={edit.start_time} onChange={start_time=>setEdit(changeDailyShared(edit,{start_time}))}/>

   {edit.start_calendar_date&&edit.production_date!==edit.start_calendar_date&&<p className="inv-muted">{t("pr_date")}: {edit.production_date}</p>}<ProductionClockInput label={uiTitle(t('rp_daily'))} value={edit.end_time} onChange={end_time=>setEdit(changeDailyShared(edit,{end_time}))}/><p className="inv-muted">{t('rp_help')}</p>

   {numeric('people','pr_people',{min:0.01,step:'0.01'})}

   {isTurntable(stationFor(edit))&&numeric('turns','pr_turns')}

  </div><ProductionStaffNames report={edit} onChange={report=>setEdit(changeDailyShared(edit,{staff_names:report.staff_names}))}/></section>

  {dailyProducts(edit).length>1&&<CatalogSelect multi label={uiTitle(t('pl_downtime_product'))} value={affectedIds(edit,dailyProducts(edit))} onChange={downtime_item_ids=>setEdit({...edit,downtime_item_ids})} options={dailyProducts(edit).map(r=>({value:r.item_id,label:partLabel(itemFor(r))}))}/>}<ProductionDowntimes disabled={dailyProducts(edit).length>1&&!affectedIds(edit,dailyProducts(edit)).length} report={{...edit,downtime_events:selectedDowntime(edit,dailyProducts(edit))}} captured={captured} onChange={report=>setEdit(applySelectedDowntime(edit,report.downtime_events,dailyProducts(edit)))}/><ProductionExtraWork report={edit} onChange={report=>setEdit(changeDailyShared(edit,{break_work:report.break_work}))}/>

  {scheduleError&&edit.start_time&&edit.end_time&&<p role="alert" className="inv-message">{t(scheduleError)}</p>}

  <section className="production-section"><p className="inv-muted">{t('pm_shared_hint')}</p><div className="production-product-tabs">{groupedReportRows(dailyProducts(edit),data.items,['machine_quantity','scrap_quantity','rework_quantity','rework_completed','carryover_quantity']).map(r=><BtnEditDark preserveLabel intent={r.groupIds.includes(edit.item_id)?"confirm":"neutral"} key={r.item_id} type="button" aria-pressed={r.groupIds.includes(edit.item_id)} style={r.groupIds.includes(edit.item_id)?{background:'#28a745',color:'#fff'}:undefined} onClick={()=>setEdit(switchProduct(edit,r.item_id))}>{r.groupLabel||partLabel(itemFor(r))}</BtnEditDark>)}</div><h3>{groupedReportRows(dailyProducts(edit),data.items,['machine_quantity','scrap_quantity','rework_quantity','rework_completed','carryover_quantity']).find(r=>r.groupIds.includes(edit.item_id))?.groupLabel||partLabel(itemFor(edit))} · {uiTitle(t('pr_quantities'))}</h3><p className="inv-muted">{t('pr_quantity_hint')}</p><div className="production-form-grid production-quantity-equation">

   {numeric('machine_quantity','pr_machine_quantity')}<span className="production-equation-symbol" aria-hidden="true">−</span>{numeric('scrap_quantity','pr_scrap')}<div className="production-rework-sign">{[true,false].map(add=><button key={String(add)} type="button" className={'production-rework-toggle '+(add?'is-add':'is-remove')} aria-label={t(add?'pr_rework_add':'pr_rework_remove')} title={t(add?'pr_rework_add':'pr_rework_remove')} aria-pressed={edit.rework_completed===add} onClick={()=>setEdit(current=>groupQuantity(current,{rework_completed:current.rework_completed===add?null:add},data.items))}>{add?'+':'−'}</button>)}</div><CatalogInput label={uiTitle(t('pr_rework'))} required type="number" min="0" max="2147483647" step="1" inputMode="numeric" value={edit.rework_quantity??''} onChange={e=>setEdit(groupQuantity(edit,{rework_quantity:e.target.value},data.items))}/><span className="production-equation-symbol" aria-hidden="true">=</span><CatalogInput label={uiTitle(t('pr_good'))} readOnly value={fmt(metrics.good)}/>{captured.carryover_quantity!=null&&<div className="production-equation-carryover"><CatalogInput label={uiTitle(t('dx_carryover'))} type="number" min="0" max="2147483647" step="1" value={captured.carryover_quantity} onChange={ev=>setEdit({...edit,carryover_quantity:ev.target.value})}/></div>}

  </div></section>

  {!semiOutput&&<section className="production-section"><h3>{uiTitle(t('pr_packing'))}</h3><p className="inv-muted">{t('pr_packing_capture_hint')}</p><div className="production-form-grid production-form-grid-four">

   <ProductionPackingDetails report={edit} profiles={profilesFor(edit,eBom)} onChange={setEdit}/>
  </div>{metrics.packed>metrics.good+Number(captured.carryover_quantity||0)&&<p role="alert" className="inv-message">{t('pr_quantity_invalid')}</p>}<p className="inv-muted">{t('pr_pallet_auto_hint')}</p>{metrics.carryoverUsed>0&&<p>{t('dx_carryover_used')} · {fmt(metrics.carryoverUsed)}</p>}

   {!eBom&&edit.item_id&&<p className="inv-message">{t('pr_recipe_missing')}</p>}

   {edit.item_id&&!profilesFor(edit,eBom).length&&<p className="inv-message">{t('pr_pack_missing')}</p>}

   {automaticPallets(edit,eBom,eProfile)===null&&<p role="alert" className="inv-message">{t('pr_pallet_capacity')}</p>}

   {repack&&<p className="inv-message">{t('pr_repack_boxes')}</p>}

   {edit.report_mode==='packing'&&<p className="inv-muted">{t('pr_packing_only_hint')}</p>}

  </section>}


  {!!edit.station_code&&<section className="production-section"><h3>{uiTitle(t('dx_lots_title'))}</h3>
   {(edit.raw_material_lots||[]).map((lot,index)=><div key={index} style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:10,alignItems:'end',marginBottom:10}}>
    <CatalogSelect label={uiTitle(t('dx_lots_part'))} disabled={busy} value={lot.part_number||''} options={lotPartOptions(supply.data,data.stations,data.items,edit.station_code,lot.part_number)} onChange={part_number=>setEdit(current=>changeDailyShared(current,{raw_material_lots:current.raw_material_lots.map((r,j)=>j===index?{...r,part_number}:r)}))}/>
    {['lot_number','quantity'].map((key,i)=><CatalogInput key={key} label={uiTitle(t(['dx_lots_number','dx_lots_qty'][i]))} value={lot[key]??''} maxLength={key==='quantity'?19:120} inputMode={key==='quantity'?'decimal':'text'} onChange={ev=>setEdit(current=>changeDailyShared(current,{raw_material_lots:current.raw_material_lots.map((r,j)=>j===index?{...r,[key]:key==='quantity'?ev.target.value.replace(',','.'):ev.target.value}:r)}))}/>)}
    <BtnDanger preserveLabel intent="danger" type="button" className="production-omit-control" aria-label={t('dx_lots_remove')} title={t('dx_lots_remove')} onClick={()=>setEdit(current=>changeDailyShared(current,{raw_material_lots:current.raw_material_lots.filter((_,j)=>j!==index)}))}>×</BtnDanger>
   </div>)}
   {!lotMaterials.length&&<p className="inv-muted">{t('dx_lots_no_materials')}</p>}
   <BtnPrimary intent="create" type="button" disabled={busy||!lotMaterials.length||(edit.raw_material_lots||[]).length>=80} onClick={()=>setEdit(current=>changeDailyShared(current,{raw_material_lots:[...(current.raw_material_lots||[]),{...blankRawLot(),part_number:lotMaterials.length===1?lotMaterials[0].value:''}]}))}>+ {t('dx_lots_add')}</BtnPrimary>
  </section>}
  <section className="production-section production-calculated"><h3>{uiTitle(t('pr_hours'))}</h3><div className="production-metrics">{[['pr_total_hours',metrics.elapsed/60],['pr_total_downtime',metrics.totalDowntime],['pr_machine_minutes',metrics.machine],['pr_labor_hours',metrics.laborHours]].map(([label,value])=><div key={label}><span>{t(label)}</span><strong>{Number.isFinite(value)?fmt(value):'—'}</strong></div>)}</div></section>

  <details className="production-section production-consumption"><summary>{t('pr_consumption_preview')}</summary>{consumptionTable({...edit,bom_id:eBom?.id,pieces_per_box:eProfile?.pieces_per_box||0})}</details>

  <section className="production-section"><CatalogInput label={uiTitle(t('inv_notes'))} value={edit.note} onChange={ev=>setEdit({...edit,note:ev.target.value})}/></section>

  </fieldset>

  <footer className="catalog-actions production-dialog-actions">

   <BtnSecondary intent="warning" disabled={busy} type="submit">{t('pr_save_draft')}</BtnSecondary>

   <BtnPrimary intent="confirm" disabled={busy||!eBom} type="button" onClick={()=>{if(form.current.reportValidity())action('submit',edit);}}>{t('pr_submit')}</BtnPrimary>

   <BtnSecondary intent="danger" style={{backgroundColor:'#dc3545',color:'#fff',borderColor:'#dc3545'}} disabled={busy} type="button" onClick={()=>setEdit(null)}>{t('cancel')}</BtnSecondary>

  </footer>

 </form>}

 </Modal>

 <Modal portalClassName="production-report-portal" className="production-modal" isOpen={!!review} onRequestClose={()=>!busy&&setReview(null)} style={productionModalStyle}>

 {review&&<div className="production-form"><h2>{uiTitle(t(reportActionState(reviewState.rows).detailKey))} · {review.production_date}</h2>

  {reviewState.rows.map(product=><section className="production-section" key={product.id}>{(()=>{const review=product;return <>  <p><strong>{review.station_code} · {stationFor(review)?.name}</strong></p><p>{itemFor(review)?.part_number} · {itemFor(review)?.part_name}</p>

  <div className="production-metrics">{[['pr_machine_quantity',review.machine_quantity],['pr_good',review.good_quantity],['pr_scrap',review.scrap_quantity],['pr_rework',displayRework(review)],['pr_boxes',review.full_boxes],['pr_packed',review.packed_quantity],...(review.carryover_quantity==null?[]:[['dx_carryover_used',Math.min(review.carryover_quantity,review.packed_quantity)]]),['pr_total_hours',review.elapsed_minutes/60],['pr_machine_minutes',review.machine_minutes],['pr_total_downtime',reportMetrics(review).totalDowntime],['pr_people',review.people],['pr_labor_hours',reportMetrics(review).laborHours]].map(([label,value])=><div key={label}><span>{t(label)}</span><strong>{fmt(value)}</strong></div>)}</div>

  <p>{t('pr_reporter')}: {reporterName(review.created_by)}</p><p>{t('pr_start')}: {review.start_time} · {t('pr_end')}: {review.end_time}{review.ends_next_day?' (+1)':''}</p>

  {!!review.raw_material_lots?.length&&<section className="production-section"><h3>{t('dx_lots_title')}</h3>{review.raw_material_lots.map((lot,i)=><p key={i}>{lot.part_number} · {lot.lot_number} · {lot.quantity}</p>)}</section>}
  <p>{t('pr_packing_type')}: {packingName(review)||'—'} · {t('pr_pallets')}: {review.pallets} · {t('pr_turns')}: {review.turns??'—'}</p>

  <section className="production-section"><h3>{uiTitle(t('pr_downtime_section'))}</h3>{reportDowntimes(review).length?<ul>{reportDowntimes(review).map((d,k)=><li key={k}>{codeLabel(d,t)}{d.start_time&&d.end_time?' · '+d.start_time+' — '+d.end_time:''} · {fmt(d.minutes)} min{d.note?' · '+d.note:''}</li>)}</ul>:<p>{t('pr_downtime_empty')}</p>}</section>{review.staff_names&&<p>{t('pr_staff_names')}: {review.staff_names}</p>}<p>{t('inv_notes')}: {review.note||'—'}</p>

  <h3>{uiTitle(t(review.status==='posted'?'pr_consumed':'pr_consumption_preview'))}</h3>{consumptionTable(review)}{editable(review)&&(manage||review.created_by===access.userId)&&<BtnDanger intent="danger" disabled={busy} onClick={()=>window.confirm(t('pr_delete_confirm'))&&action('delete',review)}>{t('delete')}</BtnDanger>}

  

</>;})()}</section>)}

  <div className="catalog-actions">

   {reviewState.draft&&<BtnPrimary intent="danger" disabled={busy} onClick={()=>completeReport(reviewState.draft)}>{t('ps_complete_daily')}</BtnPrimary>}
   {supervisor&&reviewState.canPost&&<BtnPrimary intent="confirm" disabled={busy} onClick={()=>setConfirming(true)}>{t('pr_post_inventory')}</BtnPrimary>}
   {supervisor&&reviewState.canReturn&&<BtnSecondary intent="warning" disabled={busy} onClick={()=>action('return',review)}>{t('pr_return_draft')}</BtnSecondary>}

   <BtnSecondary intent={supervisor?'danger':'neutral'} disabled={busy} onClick={()=>{setReview(null);setConfirming(false);}}>{t(supervisor?'cancel':'pr_close_details')}</BtnSecondary>

  </div>

 </div>}

 </Modal>

 <Modal portalClassName="production-report-portal" className="production-modal production-confirmation" isOpen={!!review&&confirming} contentLabel={uiTitle(t('pr_confirm_title'))} onRequestClose={()=>!busy&&setConfirming(false)} style={{...productionModalStyle,overlay:{...productionModalStyle.overlay,zIndex:12000},content:{...productionModalStyle.content,width:'min(560px,100%)'}}}>
  <h2>{uiTitle(t('pr_confirm_title'))}</h2><p>{t('pr_confirm_post')}</p><p className="inv-message">{t('pr_negative_stock')}</p>
  <div className="catalog-actions"><BtnPrimary intent="confirm" disabled={busy} onClick={()=>action('post',review)}>{t('pr_confirm_inventory')}</BtnPrimary><BtnSecondary intent="danger" disabled={busy} onClick={()=>setConfirming(false)}>{t('cancel')}</BtnSecondary></div>
 </Modal>
 <ErrorPopup message={error} onClose={()=>setError('')}/>

 </>;

}





