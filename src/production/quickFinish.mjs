export function closingProducts(runs,items,station,now=new Date()){
 return runs.filter(r=>r.station_code===station&&!r.closed_at&&!r.deleted_at&&r.can_continue!==false&&new Date(r.started_at)<=now).map(r=>{
  const item=items.find(i=>i.id===r.item_id);
  return {item_id:r.id,run:r,part_number:item?.part_number||r.item_id,name:item?.productos?.nombre||item?.part_name||item?.description||''};
 });
}
export function quickFinishSubmission(products,quantities,request,newId,now=new Date()){
 if(!products.length)return {error:'qp_no_open_line'};
 if(products.some(p=>!/^\d{1,12}$/.test(quantities[p.item_id]??'')||Number(quantities[p.item_id])<Number(p.run.latest_quantity||0)))return {error:'pl_quantity_invalid'};
 const finished_at=now.toISOString(),timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 return {action:'finish_batch',payload:{products:products.map(p=>({id:newId(),capture_group_id:request,run_id:p.run.id,item_id:p.run.item_id,quantity:quantities[p.item_id],finished_at,timezone}))}};
}
