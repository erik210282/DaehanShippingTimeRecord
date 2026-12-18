create table if not exists rls_internal.production_report_return_audit (id uuid primary key default gen_random_uuid(), report_id uuid not null, returned_by uuid not null, returned_at timestamptz not null default now(), snapshot jsonb not null);
alter table rls_internal.production_report_return_audit enable row level security;
revoke all on rls_internal.production_report_return_audit from public, anon, authenticated;
CREATE OR REPLACE FUNCTION rls_internal.production_station_action_supply_base(p_action text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid:=(p_data->>'id')::uuid;v_old public.production_station_reports%rowtype;v_report public.production_station_reports%rowtype;v_station public.inventory_workstations%rowtype;v_item public.inventory_items%rowtype;v_bom public.inventory_boms%rowtype;v_profile public.inventory_bom_packaging%rowtype;v_row record;v_elapsed numeric;v_repack boolean;v_ledger uuid;v_qty numeric;v_balance numeric;v_can_manage boolean;v_packing jsonb;v_good integer;v_carry_used integer;v_station_balance numeric;v_line jsonb;v_lines jsonb;
begin
 if auth.uid() is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 if v_id is null then raise exception 'pr_invalid';end if;
 v_can_manage:=public.inventory_access('production',true) or exists(select 1 from public.global_department_memberships where user_id=auth.uid() and department='production' and active and role='lider');
 perform pg_advisory_xact_lock(hashtextextended('station-report:'||v_id,0));
 select * into v_old from public.production_station_reports where id=v_id for update;
 if v_old.id is not null and v_old.created_by<>auth.uid() and not v_can_manage and p_action not in ('save','submit','auto_post') then raise exception 'pr_forbidden';end if;
 if p_action='delete' then
  if v_old.id is null or v_old.status<>'draft' then raise exception 'pr_locked';end if;
  delete from public.production_station_reports where id=v_id;return v_id;
 end if;
 if p_action in ('save','submit') then
  if v_old.status in ('posted','submitted') then raise exception 'pr_locked';end if;
  select * into v_station from public.inventory_workstations where code=p_data->>'station_code' and active;
  if not found then raise exception 'pr_station_required';end if;
  perform pg_advisory_xact_lock(hashtextextended('production-station:'||v_station.code,0));
  select * into v_item from public.inventory_items where id=(p_data->>'item_id')::uuid and active;
  if not found then raise exception 'pr_item_required';end if;
  select * into v_bom from public.inventory_boms where finished_item_id=v_item.id and active and not archived;
  v_report:=jsonb_populate_record(null::public.production_station_reports,p_data);
  if v_item.category='FG' and v_report.report_mode='production' and not exists(select 1 from public.inventory_bom_lines where bom_id=v_bom.id and ingredient_id=v_item.id) then
   v_report.carryover_quantity:=coalesce(v_report.carryover_quantity,v_old.carryover_quantity);
  else
   v_report.carryover_quantity:=null;
  end if;
  v_report.rework_completed:=case when p_data ? 'rework_completed' then (p_data->>'rework_completed')::boolean else v_old.rework_completed end;v_report.catalog_packing:=coalesce((p_data->>'catalog_packing')::boolean,v_old.catalog_packing,false);
  v_good:=v_report.machine_quantity-v_report.scrap_quantity+case when v_report.rework_completed is true then v_report.rework_quantity when v_report.rework_completed is false then -v_report.rework_quantity else 0 end;
  v_elapsed:=extract(epoch from (v_report.end_time-v_report.start_time))/60+case when v_report.ends_next_day then 1440 else 0 end;
  if v_report.production_date is null or v_report.start_time is null or v_report.end_time is null or v_elapsed<=0 or v_elapsed>1440 or v_report.people is null or v_report.people<=0 or v_report.machine_minutes is null or v_report.machine_minutes<0 or v_report.downtime_minutes is null or v_report.downtime_minutes<0 or v_report.break_minutes is null or v_report.break_minutes<0 or v_report.machine_minutes+v_report.downtime_minutes+v_report.break_minutes>v_elapsed or v_report.break_count is null or v_report.break_count<0 or (v_report.break_count=0)<>(v_report.break_minutes=0) or (v_report.downtime_minutes>0 and nullif(btrim(v_report.downtime_reason),'') is null) or v_report.report_mode not in ('production','packing') then raise exception 'pr_time_invalid';end if;
  if v_report.machine_quantity is null or v_report.scrap_quantity is null or v_report.rework_quantity is null or v_report.full_boxes is null or v_report.pallets is null or least(v_report.machine_quantity,v_report.scrap_quantity,v_report.rework_quantity,v_report.full_boxes,v_report.pallets)<0 or v_report.scrap_quantity>v_report.machine_quantity or v_good<0 then raise exception 'pr_quantity_invalid';end if;
  if v_station.name ~* '(turn[ ]?table|t/t)' and (v_report.turns is null or v_report.turns<0) then raise exception 'pr_turns_required';end if;
  v_report.packing_breakdown:=coalesce(p_data->'packing_breakdown','[]');
  v_report.break_work:=coalesce(p_data->'break_work','[]');
  if jsonb_array_length(v_report.packing_breakdown)>0 then
   v_report.packing_breakdown:=rls_internal.production_daily_packing(v_report.packing_breakdown,v_bom.id,v_item.id,v_report.catalog_packing);
   select coalesce(sum((x->>'full_boxes')::integer),0),coalesce(sum((x->>'full_boxes')::integer*(x->>'pieces_per_box')::integer),0),coalesce(sum((x->>'pallets')::integer),0) into v_report.full_boxes,v_report.packing_pieces,v_report.pallets from jsonb_array_elements(v_report.packing_breakdown)x;
   v_report.packaging_type:=v_report.packing_breakdown->0->>'packaging_type';
   v_report.pieces_per_box:=coalesce((v_report.packing_breakdown->0->>'pieces_per_box')::integer,0);
   select string_agg((x->>'box_name')||' x '||(x->>'full_boxes'),' / ') into v_report.packing_box_name from jsonb_array_elements(v_report.packing_breakdown)x;
   if v_report.packing_pieces>v_good::bigint+coalesce(v_report.carryover_quantity,0) then raise exception 'pr_quantity_invalid';end if;
  elsif v_report.full_boxes>0 then
   if v_item.category<>'FG' then raise exception 'pr_pack_invalid';end if;
   select * into v_profile from public.inventory_bom_packaging where bom_id=v_bom.id and packaging_type=v_report.packaging_type;
   if v_report.catalog_packing then
    v_packing:=rls_internal.production_packing_profile(v_item.id,v_report.packaging_type,v_bom.id);
    if v_packing is null then raise exception 'pr_pack_catalog_required';end if;
    v_report.pieces_per_box:=(v_packing->>'pieces_per_box')::integer;
    v_report.packing_item_id:=(v_packing->>'packing_item_id')::uuid;v_report.packing_box_name:=v_packing->>'box_name';
   else
    if v_profile.bom_id is null then raise exception 'pr_pack_missing';end if;
    v_report.pieces_per_box:=v_profile.pieces_per_box;
    v_report.packing_item_id:=null;v_report.packing_box_name:=v_profile.box_name;
   end if;
   if v_report.full_boxes*v_report.pieces_per_box>v_good::bigint+coalesce(v_report.carryover_quantity,0) then raise exception 'pr_quantity_invalid';end if;
   if exists(select 1 from public.inventory_bom_packaging_lines where bom_id=v_bom.id and packaging_type=v_profile.packaging_type and basis='pallet') and v_report.pallets<=0 then raise exception 'pr_pallets_required';end if;
  else v_report.pieces_per_box:=0;v_report.packaging_type:=null;v_report.packing_item_id:=null;v_report.packing_box_name:=null;if v_report.pallets<>0 then raise exception 'pr_quantity_invalid';end if;end if;
  if p_action='submit' then
   if v_bom.id is null or not exists(select 1 from public.inventory_bom_lines where bom_id=v_bom.id) then raise exception 'pr_recipe_missing';end if;
   if v_item.category not in ('FG','SEMI') then raise exception 'pr_output_required';end if;
   if exists(select 1 from public.production_station_reports r where r.id<>v_id and (v_report.capture_group_id is null or r.capture_group_id is distinct from v_report.capture_group_id) and r.station_code=v_station.code and (v_report.machine_session_id is null or r.machine_session_id is distinct from v_report.machine_session_id) and r.status in ('submitted','posted') and not exists(select 1 from public.production_live_runs a join public.production_live_runs b on b.session_id=a.session_id and b.item_id<>a.item_id where a.id=v_report.live_run_id and b.id=r.live_run_id) and tsrange(r.production_date+r.start_time,r.production_date+r.end_time+case when r.ends_next_day then interval '1 day' else interval '0' end,'[)') && tsrange(v_report.production_date+v_report.start_time,v_report.production_date+v_report.end_time+case when v_report.ends_next_day then interval '1 day' else interval '0' end,'[)')) then raise exception 'pr_overlap';end if;
  end if;
  insert into public.production_station_reports(id,capture_group_id,station_code,item_id,bom_id,production_date,start_time,end_time,ends_next_day,elapsed_minutes,machine_minutes,downtime_minutes,downtime_reason,break_count,break_minutes,people,machine_quantity,scrap_quantity,rework_quantity,packaging_type,full_boxes,pallets,pieces_per_box,turns,report_mode,note,status,created_by,rework_completed,catalog_packing,packing_item_id,packing_box_name,packing_breakdown,packing_pieces,break_work,carryover_quantity)
  values(v_id,v_report.capture_group_id,v_station.code,v_item.id,v_bom.id,v_report.production_date,v_report.start_time,v_report.end_time,v_report.ends_next_day,v_elapsed,v_report.machine_minutes,v_report.downtime_minutes,coalesce(v_report.downtime_reason,''),v_report.break_count,v_report.break_minutes,v_report.people,v_report.machine_quantity,v_report.scrap_quantity,v_report.rework_quantity,v_report.packaging_type,v_report.full_boxes,v_report.pallets,v_report.pieces_per_box,v_report.turns,v_report.report_mode,coalesce(v_report.note,''),case when p_action='submit' then 'submitted' else 'draft' end,coalesce(v_old.created_by,auth.uid()),v_report.rework_completed,v_report.catalog_packing,v_report.packing_item_id,v_report.packing_box_name,v_report.packing_breakdown,v_report.packing_pieces,v_report.break_work,v_report.carryover_quantity)
  on conflict(id) do update set carryover_quantity=excluded.carryover_quantity,packing_breakdown=excluded.packing_breakdown,packing_pieces=excluded.packing_pieces,break_work=excluded.break_work,capture_group_id=excluded.capture_group_id,rework_completed=excluded.rework_completed,catalog_packing=excluded.catalog_packing,packing_item_id=excluded.packing_item_id,packing_box_name=excluded.packing_box_name,station_code=excluded.station_code,item_id=excluded.item_id,bom_id=excluded.bom_id,production_date=excluded.production_date,start_time=excluded.start_time,end_time=excluded.end_time,ends_next_day=excluded.ends_next_day,elapsed_minutes=excluded.elapsed_minutes,machine_minutes=excluded.machine_minutes,downtime_minutes=excluded.downtime_minutes,downtime_reason=excluded.downtime_reason,break_count=excluded.break_count,break_minutes=excluded.break_minutes,people=excluded.people,machine_quantity=excluded.machine_quantity,scrap_quantity=excluded.scrap_quantity,rework_quantity=excluded.rework_quantity,packaging_type=excluded.packaging_type,full_boxes=excluded.full_boxes,pallets=excluded.pallets,pieces_per_box=excluded.pieces_per_box,turns=excluded.turns,report_mode=excluded.report_mode,note=excluded.note,status=excluded.status,updated_at=now();
  return v_id;
 end if;
 if p_action='return' then
  if not public.inventory_access('production',true) or v_old.status not in ('submitted','posted','draft') then raise exception 'pr_forbidden';end if;
  if v_old.status='draft' then return v_id;end if;
  if v_old.status='posted' then
   perform pg_advisory_xact_lock(hashtextextended('production-station:'||v_old.station_code,0));
   perform pg_advisory_xact_lock(hashtextextended('supply-station:'||v_old.station_code,0));
   -- Preserve exact original ledger entries before reversing only this report.
   insert into rls_internal.production_report_return_audit(report_id,returned_by,snapshot)
   select v_id,auth.uid(),jsonb_build_object('report',to_jsonb(v_old),
    'movements',(select coalesce(jsonb_agg(to_jsonb(m)),'[]') from public.inventory_movements m where m.reference_key in ('station-fg:'||v_id,'station-wip:'||v_id) or m.reference_key like 'station-input:'||v_id||':%'),
    'consumptions',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.production_station_consumptions c where c.report_id=v_id),
    'station_usage',(select coalesce(jsonb_agg(to_jsonb(u)),'[]') from public.production_material_usages u where u.report_id=v_id),
    'inventory_report',(select to_jsonb(r) from public.inventory_production_reports r where r.id=v_old.inventory_report_id),
    'inventory_inputs',(select coalesce(jsonb_agg(to_jsonb(i)),'[]') from public.inventory_production_inputs i where i.report_id=v_old.inventory_report_id));
   delete from public.inventory_movements m where m.reference_key in ('station-fg:'||v_id,'station-wip:'||v_id) or m.reference_key like 'station-input:'||v_id||':%';
   delete from public.production_material_usages where report_id=v_id;
   delete from public.production_station_consumptions where report_id=v_id;
   update public.production_station_reports set status='draft',inventory_report_id=null,reviewed_by=null,reviewed_at=null,updated_at=now() where id=v_id;
   if v_old.inventory_report_id is not null then
    delete from public.inventory_production_inputs where report_id=v_old.inventory_report_id;
    delete from public.inventory_production_reports where id=v_old.inventory_report_id;
   end if;
  else
   update public.production_station_reports set status='draft',reviewed_by=null,reviewed_at=null,updated_at=now() where id=v_id;
  end if;
  return v_id;
 end if;
 if (p_action<>'auto_post' and (p_action<>'post' or not public.inventory_access('production',true))) or v_old.id is null then raise exception 'pr_forbidden';end if;
 if v_old.status='posted' then return v_id;end if;
 if v_old.status<>'submitted' then raise exception 'pr_locked';end if;
 select * into v_bom from public.inventory_boms where id=v_old.bom_id and active and not archived for share;
 if not found then raise exception 'pr_recipe_changed';end if;
 select * into v_item from public.inventory_items where id=v_old.item_id and active;
 if not found then raise exception 'pr_item_required';end if;
 if not exists(select 1 from public.inventory_workstations where code=v_old.station_code and active) then raise exception 'pr_station_required';end if;
 v_repack:=exists(select 1 from public.inventory_bom_lines l where l.bom_id=v_bom.id and l.ingredient_id=v_item.id);
 if v_old.report_mode='packing' then
  if v_repack or v_old.scrap_quantity<>0 or (v_old.rework_completed is not null and v_old.rework_quantity<>0) or v_old.good_quantity<>v_old.packed_quantity or v_old.packed_quantity<=0 then raise exception 'pr_packing_only_invalid';end if;
  insert into public.production_station_consumptions values(v_id,v_item.id,'WIP','wip',v_old.packed_quantity);
 elsif v_repack then
  if v_old.good_quantity<>v_old.packed_quantity or (v_old.rework_completed is not null and v_old.rework_quantity<>0) then raise exception 'pr_repack_boxes';end if;
  if v_old.machine_quantity>0 then insert into public.production_station_consumptions values(v_id,v_item.id,'FG','repack',v_old.machine_quantity);end if;
 else
  insert into public.production_station_consumptions(report_id,ingredient_id,area,source,quantity)
   select v_id,l.ingredient_id,case when i.category='SEMI' then 'WIP' else i.category end,'manufacturing',v_old.machine_quantity*l.quantity_per_unit*(1+l.waste_rate)
   from public.inventory_bom_lines l join public.inventory_items i on i.id=l.ingredient_id where l.bom_id=v_bom.id and v_old.machine_quantity>0;
 end if;
 v_carry_used:=least(coalesce(v_old.carryover_quantity,0),v_old.packed_quantity);
 if v_carry_used>0 then
  insert into public.production_station_consumptions values(v_id,v_item.id,'WIP','wip',v_carry_used);
 end if;
 if jsonb_array_length(v_old.packing_breakdown)>0 then
  v_lines:=rls_internal.production_daily_packing(v_old.packing_breakdown,v_bom.id,v_item.id,v_old.catalog_packing);
  if v_lines is distinct from v_old.packing_breakdown or v_old.packed_quantity is distinct from (select coalesce(sum((x->>'full_boxes')::integer*(x->>'pieces_per_box')::integer),0) from jsonb_array_elements(v_lines)x) or v_old.full_boxes is distinct from (select coalesce(sum((x->>'full_boxes')::integer),0) from jsonb_array_elements(v_lines)x) or v_old.pallets is distinct from (select coalesce(sum((x->>'pallets')::integer),0) from jsonb_array_elements(v_lines)x) then raise exception 'pr_recipe_changed';end if;
  for v_line in select value from jsonb_array_elements(v_lines) loop
   if (v_line->>'full_boxes')::integer=0 then continue;end if;
   insert into public.production_station_consumptions(report_id,ingredient_id,area,source,quantity)
    select v_id,ingredient_id,'PACKAGING','packing',sum(quantity*(1+waste_rate)*case basis when 'piece' then (v_line->>'full_boxes')::numeric*(v_line->>'pieces_per_box')::numeric when 'box' then (v_line->>'full_boxes')::numeric when 'pallet' then (v_line->>'pallets')::numeric end)
    from public.inventory_bom_packaging_lines where bom_id=v_bom.id and packaging_type=v_line->>'packaging_type' group by ingredient_id
    on conflict(report_id,ingredient_id,area,source) do update set quantity=production_station_consumptions.quantity+excluded.quantity;
   if nullif(v_line->>'packing_item_id','') is not null and not exists(select 1 from public.inventory_bom_packaging_lines where bom_id=v_bom.id and packaging_type=v_line->>'packaging_type' and ingredient_id=(v_line->>'packing_item_id')::uuid) then
    insert into public.production_station_consumptions(report_id,ingredient_id,area,source,quantity) values(v_id,(v_line->>'packing_item_id')::uuid,'PACKAGING','packing',(v_line->>'full_boxes')::numeric)
    on conflict(report_id,ingredient_id,area,source) do update set quantity=production_station_consumptions.quantity+excluded.quantity;
   end if;
  end loop;
  if v_old.full_boxes>0 and not exists(select 1 from public.production_station_consumptions where report_id=v_id and source='packing') then raise exception 'pr_pack_missing';end if;
 elsif v_old.full_boxes>0 then
  if v_old.catalog_packing then
   v_packing:=rls_internal.production_packing_profile(v_item.id,v_old.packaging_type,v_bom.id);
   if v_packing is null or (v_packing->>'pieces_per_box')::integer<>v_old.pieces_per_box or (v_packing->>'packing_item_id')::uuid is distinct from v_old.packing_item_id then raise exception 'pr_recipe_changed';end if;
  elsif not exists(select 1 from public.inventory_bom_packaging where bom_id=v_bom.id and packaging_type=v_old.packaging_type and pieces_per_box=v_old.pieces_per_box) then raise exception 'pr_recipe_changed';end if;
  insert into public.production_station_consumptions(report_id,ingredient_id,area,source,quantity)
   select v_id,ingredient_id,'PACKAGING','packing',sum(quantity*(1+waste_rate)*case basis when 'piece' then v_old.packed_quantity when 'box' then v_old.full_boxes when 'pallet' then v_old.pallets end)
   from public.inventory_bom_packaging_lines where bom_id=v_bom.id and packaging_type=v_old.packaging_type group by ingredient_id;
  if v_old.packing_item_id is not null and not exists(select 1 from public.production_station_consumptions where report_id=v_id and ingredient_id=v_old.packing_item_id) then
   insert into public.production_station_consumptions(report_id,ingredient_id,area,source,quantity) values(v_id,v_old.packing_item_id,'PACKAGING','packing',v_old.full_boxes);
  end if;
  if not exists(select 1 from public.production_station_consumptions where report_id=v_id and source='packing') then raise exception 'pr_pack_missing';end if;
 end if;
 -- Lock each item in a consistent order; physical inventory remains untouched on failure.
 for v_row in select distinct ingredient_id from public.production_station_consumptions where report_id=v_id order by ingredient_id loop
  perform 1 from public.inventory_items where id=v_row.ingredient_id and active for update;
  if not found then raise exception 'catalog_recipe_ingredient';end if;
 end loop;
 -- The item row lock serializes carryover confirmations for the same product.
 if v_carry_used>0 then
  select coalesce(sum(w.quantity),0),
         coalesce(sum(w.quantity) filter (where w.production_date<=v_old.production_date),0)
    into v_station_balance,v_balance
    from (select r.production_date,case when r.report_mode='packing' then -r.packed_quantity else r.good_quantity-r.packed_quantity end quantity
      from public.production_station_reports r
      where r.status='posted' and r.station_code=v_old.station_code and r.item_id=v_old.item_id) w;
  if least(v_station_balance,v_balance)<v_carry_used or
    (select coalesce(sum(m.quantity_delta),0) from public.inventory_movements m
      where m.item_id=v_old.item_id and m.area='WIP')<v_carry_used or
    (select coalesce(sum(m.quantity_delta),0) from public.inventory_movements m
      where m.item_id=v_old.item_id and m.area='WIP' and m.effective_date<=v_old.production_date)<v_carry_used
  then raise exception 'dx_carryover_changed';end if;
 end if;
 for v_row in select ingredient_id,area,sum(quantity) quantity from public.production_station_consumptions where report_id=v_id group by ingredient_id,area loop
  select coalesce(sum(quantity_delta),0) into v_balance from public.inventory_movements where item_id=v_row.ingredient_id and area=v_row.area;
  -- Production must be recorded even when the current stock is insufficient.
  -- Keep the consumption ledger and allow its balance to become negative.
 end loop;
 if v_old.report_mode='production' and v_old.machine_quantity>0 then
  insert into public.inventory_production_reports(item_id,bom_id,production_date,good_quantity,waste_quantity,note,created_by)
   values(v_item.id,v_bom.id,v_old.production_date,v_old.good_quantity+case when v_old.rework_completed is false then v_old.rework_quantity else 0 end,v_old.scrap_quantity,v_old.note,v_old.created_by) returning id into v_ledger;
  insert into public.inventory_production_inputs(report_id,ingredient_id,theoretical_quantity)
   select v_ledger,ingredient_id,sum(quantity) from public.production_station_consumptions where report_id=v_id and source<>'wip' group by ingredient_id;
 end if;
 for v_row in select * from public.production_station_consumptions where report_id=v_id loop
  insert into public.inventory_movements(item_id,area,quantity_delta,kind,reference_key,note,effective_date,created_by)
   values(v_row.ingredient_id,v_row.area,-v_row.quantity,'CONSUMPTION','station-input:'||v_id||':'||v_row.ingredient_id||':'||v_row.source,'Production '||v_id,v_old.production_date,auth.uid());
 end loop;
 if v_old.packed_quantity>0 then
  insert into public.inventory_movements(item_id,area,quantity_delta,kind,reference_key,note,effective_date,created_by) values(v_item.id,'FG',v_old.packed_quantity,'PRODUCTION','station-fg:'||v_id,v_old.note,v_old.production_date,auth.uid());
 end if;
 if not v_repack and v_old.report_mode='production' and v_old.good_quantity::bigint+v_carry_used>v_old.packed_quantity then
  insert into public.inventory_movements(item_id,area,quantity_delta,kind,reference_key,note,effective_date,created_by) values(v_item.id,'WIP',v_old.good_quantity::bigint+v_carry_used-v_old.packed_quantity,'WIP_IN','station-wip:'||v_id,v_old.note,v_old.production_date,auth.uid());
 end if;
 update public.production_station_reports set status='posted',reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now(),inventory_report_id=v_ledger where id=v_id;
 return v_id;
end $function$
;
CREATE OR REPLACE FUNCTION rls_internal.production_station_action(p_action text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare entry jsonb;first_row jsonb;result uuid;review_session_id uuid;this_session uuid;draft public.production_station_reports; candidate public.production_station_reports;chosen_group uuid;ids uuid[]:=array[]::uuid[];
begin
 if auth.uid() is null or not public.inventory_access('production') or not rls_internal.role_activity_access('production','records') then raise exception 'pr_forbidden';end if;
 if p_action not in ('save','submit','post','return','delete') then raise exception 'pr_invalid';end if;
 if p_action in('post','return') and p_data?'products' then
  if not public.inventory_access('production',true) then raise exception 'pr_forbidden';end if;
  if jsonb_typeof(p_data->'products') is distinct from 'array' then raise exception 'pr_invalid';end if;
  if jsonb_array_length(p_data->'products') not between 1 and 1000
   or (select count(distinct value->>'id') from jsonb_array_elements(p_data->'products'))<>jsonb_array_length(p_data->'products') then raise exception 'pr_invalid';end if;
  select * into draft from public.production_station_reports where id=(p_data->'products'->0->>'id')::uuid;
  if draft.id is null then raise exception 'pr_invalid';end if;
  perform pg_advisory_xact_lock(hashtextextended('daily-machine:'||draft.station_code,0));
  review_session_id:=coalesce(draft.machine_session_id,(select r.session_id from public.production_live_runs r where r.id=draft.live_run_id),draft.capture_group_id);
  -- Authorize and lock the whole selection before posting or returning any product.
  for entry in select value from jsonb_array_elements(p_data->'products') order by value->>'id' loop
   select * into candidate from public.production_station_reports where id=(entry->>'id')::uuid for update;
   if candidate.id is null or candidate.station_code<>draft.station_code or candidate.production_date<>draft.production_date then raise exception 'pr_invalid';end if;
   this_session:=coalesce(candidate.machine_session_id,(select r.session_id from public.production_live_runs r where r.id=candidate.live_run_id),candidate.capture_group_id);
   if review_session_id is distinct from this_session then raise exception 'pr_invalid';end if;
   if review_session_id is null and row(candidate.start_time,candidate.end_time,candidate.ends_next_day,candidate.people,candidate.staff_names,candidate.turns,candidate.report_mode,candidate.downtime_events,candidate.break_work)
     is distinct from row(draft.start_time,draft.end_time,draft.ends_next_day,draft.people,draft.staff_names,draft.turns,draft.report_mode,draft.downtime_events,draft.break_work) then raise exception 'pr_invalid';end if;
   if p_action='post' and candidate.status not in('submitted','posted') or p_action='return' and candidate.status not in('submitted','draft','posted') then raise exception 'pr_locked';end if;
  end loop;
  if exists(
   select 1 from public.production_station_reports r left join public.production_live_runs lr on lr.id=r.live_run_id
   where r.station_code=draft.station_code and r.production_date=draft.production_date
    and coalesce(r.machine_session_id,lr.session_id,r.capture_group_id) is not distinct from review_session_id
    and (review_session_id is not null or row(r.start_time,r.end_time,r.ends_next_day,r.people,r.staff_names,r.turns,r.report_mode,r.downtime_events,r.break_work)
      is not distinct from row(draft.start_time,draft.end_time,draft.ends_next_day,draft.people,draft.staff_names,draft.turns,draft.report_mode,draft.downtime_events,draft.break_work))
    and not exists(select 1 from jsonb_array_elements(p_data->'products') selected where selected->>'id'=r.id::text)
  ) then raise exception 'pr_locked';end if;
  for entry in select value from jsonb_array_elements(p_data->'products') order by value->>'id' loop
   if p_action='return' and exists(select 1 from public.production_station_reports where id=(entry->>'id')::uuid and status='draft') then continue;end if;
   perform rls_internal.production_daily_single(p_action,entry,null);
  end loop;
  return draft.id;
 end if;
 if p_action in('save','submit') and p_data?'products' then
  if jsonb_typeof(p_data->'products') is distinct from 'array' or jsonb_array_length(p_data->'products') not between 1 and 30 then raise exception 'pr_invalid';end if;
  first_row:=p_data->'products'->0;
  if (select count(distinct value->>'item_id') from jsonb_array_elements(p_data->'products'))<>jsonb_array_length(p_data->'products') or (select count(distinct value->>'id') from jsonb_array_elements(p_data->'products'))<>jsonb_array_length(p_data->'products') then raise exception 'pr_invalid';end if;
  chosen_group:=coalesce(nullif(p_data->>'capture_group_id','')::uuid,gen_random_uuid());
  perform pg_advisory_xact_lock(hashtextextended('daily-machine:'||(first_row->>'station_code'),0));
  for entry in select value from jsonb_array_elements(p_data->'products') order by value->>'id' loop
   if entry->>'station_code' is distinct from first_row->>'station_code' or entry->>'production_date' is distinct from first_row->>'production_date' then raise exception 'pr_invalid';end if;
   if nullif(entry->>'live_run_id','') is not null then
    select coalesce(r.session_id,r.id) into this_session from public.production_live_runs r where r.id=(entry->>'live_run_id')::uuid and r.deleted_at is null;
    if this_session is null or review_session_id is not null and review_session_id<>this_session then raise exception 'pr_invalid';end if;
    review_session_id:=this_session;
   end if;
  end loop;
  review_session_id:=coalesce(review_session_id,nullif(p_data->>'machine_session_id','')::uuid,chosen_group);

  for entry in select value from jsonb_array_elements(p_data->'products') order by value->>'id' loop
   result:=rls_internal.production_daily_single(p_action,entry-'products',review_session_id);
   update public.production_station_reports set machine_session_id=review_session_id,capture_group_id=coalesce(capture_group_id,chosen_group) where id=result;
   ids:=array_append(ids,result);
  end loop;
  if p_action='submit' then
   foreach result in array ids loop
    perform rls_internal.production_station_action_supply_base('auto_post',jsonb_build_object('id',result));
   end loop;
  end if;
  return chosen_group;
 end if;
 result:=rls_internal.production_daily_single(p_action,p_data,null);
 if p_action='submit' then
  perform rls_internal.production_station_action_supply_base('auto_post',jsonb_build_object('id',result));
 end if;
 return result;
end $function$
;
revoke all on function rls_internal.production_station_action_supply_base(text,jsonb) from public, anon, authenticated;