ALTER TABLE public.production_station_reports ALTER COLUMN rework_completed DROP NOT NULL, ALTER COLUMN rework_completed DROP DEFAULT;
ALTER TABLE public.production_station_reports ALTER COLUMN good_quantity SET EXPRESSION AS (machine_quantity - scrap_quantity + CASE WHEN rework_completed IS TRUE THEN rework_quantity WHEN rework_completed IS FALSE THEN -rework_quantity ELSE 0 END);

CREATE OR REPLACE FUNCTION rls_internal.production_break_work(p_rows jsonb, p_break_minutes numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare row jsonb;minutes numeric;people integer;total numeric:=0;result jsonb:='[]';
begin
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>30 then raise exception 'dx_extra_invalid';end if;
 for row in select value from jsonb_array_elements(p_rows) loop
  if coalesce(row->>'minutes','')!~'^\d{1,4}(\.\d{1,3})?$' or coalesce(row->>'people','')!~'^\d{1,4}$' then raise exception 'dx_extra_invalid';end if;
  minutes:=(row->>'minutes')::numeric;people:=(row->>'people')::integer;
  if minutes<=0 or minutes>1440 or people<1 or people>1000 then raise exception 'dx_extra_invalid';end if;
  total:=total+minutes;result:=result||jsonb_build_array(jsonb_build_object('minutes',minutes,'people',people));
 end loop;

 return result;
end $function$
;

CREATE OR REPLACE FUNCTION rls_internal.production_live_action_progress_base(p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid();manager boolean;v_now timestamptz:=clock_timestamp();report_at timestamptz;v_id uuid;v_item uuid;v_station text;v_start timestamptz;v_quantity bigint;v_hours integer;v_target numeric;r public.production_live_runs;t public.production_targets;c public.production_checkpoints;v_session uuid; anchor public.production_live_runs; entry jsonb;result jsonb;results jsonb:='[]'::jsonb;existed boolean;closing boolean:=p_action in ('finish','finish_batch');event jsonb;events jsonb;event_start timestamptz;event_end timestamptz;seen tstzrange[]:=array[]::tstzrange[];
begin
 if uid is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 manager:=public.inventory_access('production',true) or exists(select 1 from public.global_department_memberships where user_id=auth.uid() and department='production' and active and role='lider');
 if p_action in('checkpoint','checkpoint_batch') then
  v_now:=coalesce(nullif(p_data->>'recorded_at','')::timestamptz,case when p_action='checkpoint_batch' then nullif(p_data->'products'->0->>'recorded_at','')::timestamptz end,v_now);
  if not isfinite(v_now) then raise exception 'rp_time_invalid';end if;
 end if;
 if closing then
  if p_action='finish_batch' then v_now:=nullif(p_data->'products'->0->>'finished_at','')::timestamptz;
  else v_now:=nullif(p_data->>'finished_at','')::timestamptz;end if;
  if v_now is null or not isfinite(v_now) then raise exception 'pl_finish_invalid';end if;
 end if;
 if p_action='finish' then p_action:='checkpoint';end if;
 if p_action in ('checkpoint_batch','target_batch','close_batch','finish_batch') then
  if jsonb_typeof(p_data->'products') is distinct from 'array' or jsonb_array_length(p_data->'products') not between 1 and 30 or (select count(distinct value->>'item_id') from jsonb_array_elements(p_data->'products'))<>jsonb_array_length(p_data->'products') then raise exception 'pr_invalid';end if;
  for entry in select value from jsonb_array_elements(p_data->'products') order by value->>'item_id' loop
   if p_action='finish_batch' and nullif(entry->>'finished_at','')::timestamptz is distinct from v_now then raise exception 'pr_time_invalid';end if;
   if p_action='checkpoint_batch' then
    if nullif(entry->>'recorded_at','')::timestamptz is not null and (entry->>'recorded_at')::timestamptz is distinct from v_now then raise exception 'rp_time_invalid';end if;
    entry:=entry||jsonb_build_object('recorded_at',v_now);
   end if;
   existed:=exists(select 1 from public.production_checkpoints where id=nullif(entry->>'id','')::uuid);
   result:=rls_internal.production_live_action(case when p_action='target_batch' then 'target' when p_action='close_batch' then 'close' when p_action='finish_batch' then 'finish' else 'checkpoint' end,entry);
   if p_action='checkpoint_batch' and not existed then
    update public.production_checkpoints set recorded_at=v_now where id=(entry->>'id')::uuid;
    perform rls_internal.production_live_recalculate((entry->>'run_id')::uuid);
    select to_jsonb(x) into result from public.production_checkpoints x where id=(entry->>'id')::uuid;
   end if;
   results:=results||jsonb_build_array(result);
  end loop;
  return jsonb_build_object('saved',true,'products',results);
 end if;
 if p_action in('target','delete_target','restore_target') then
  if not manager then raise exception 'pr_forbidden';end if;
  v_item:=(p_data->>'item_id')::uuid;
  if p_action<>'target' then
   update public.production_targets set deleted_at=case when p_action='delete_target' then v_now else null end,updated_by=uid,updated_at=v_now where item_id=v_item;
   return jsonb_build_object('saved',true);
  end if;
  if not exists(select 1 from public.inventory_items where id=v_item and active and category in('FG','SEMI')) then raise exception 'pr_item_required';end if;
  -- Preserve compatibility with installed older mobile clients during rollout.
  if p_data ? 'target_8h' then
   if coalesce(p_data->>'target_8h','') !~ '^[0-9]+([.][0-9]+)?$' or coalesce(p_data->>'target_10h','') !~ '^[0-9]+([.][0-9]+)?$' then raise exception 'pl_target_invalid';end if;
   t.target_8h:=(p_data->>'target_8h')::numeric;t.target_10h:=(p_data->>'target_10h')::numeric;
  else
   if coalesce(p_data->>'pieces_per_hour','') !~ '^[0-9]+([.][0-9]+)?$' then raise exception 'pl_target_invalid';end if;
   t.target_8h:=round((p_data->>'pieces_per_hour')::numeric*8);t.target_10h:=round((p_data->>'pieces_per_hour')::numeric*10);
  end if;
  if coalesce(p_data->>'warning_percent','') !~ '^[0-9]+([.][0-9]+)?$' or coalesce(p_data->>'critical_percent','') !~ '^[0-9]+([.][0-9]+)?$' then raise exception 'pl_target_invalid';end if;
  t.warning_percent:=(p_data->>'warning_percent')::numeric;t.critical_percent:=(p_data->>'critical_percent')::numeric;
  if t.target_8h<=0 or t.target_10h<=0 or t.target_8h>100000000 or t.target_10h>100000000 or t.warning_percent>100 or t.critical_percent<=0 or t.critical_percent>=t.warning_percent then raise exception 'pl_target_invalid';end if;
  t.target_10h:=t.target_8h/7.5*9.3;
  insert into public.production_targets(item_id,target_8h,target_10h,pieces_per_hour,interval_hours,warning_percent,critical_percent,updated_by,updated_at)
  values(v_item,t.target_8h,t.target_10h,t.target_8h::numeric/7.5,2,t.warning_percent,t.critical_percent,uid,v_now)
  on conflict(item_id) do update set target_8h=excluded.target_8h,target_10h=excluded.target_10h,pieces_per_hour=excluded.pieces_per_hour,warning_percent=excluded.warning_percent,critical_percent=excluded.critical_percent,updated_by=uid,updated_at=v_now,deleted_at=null;
  return jsonb_build_object('saved',true);
 end if;
 if p_action in('edit_checkpoint','delete_checkpoint','restore_checkpoint') then
  v_id:=(p_data->>'id')::uuid;
  select * into c from public.production_checkpoints where id=v_id;
  if c.id is null then raise exception 'pr_invalid';end if;
  select * into r from public.production_live_runs where id=c.run_id for update;
  if r.deleted_at is not null or (not manager and r.created_by<>uid) then raise exception 'pr_forbidden';end if;
  if p_action='edit_checkpoint' then
   if c.deleted_at is not null then raise exception 'pl_report_deleted';end if;
   if coalesce(p_data->>'quantity','') !~ '^[0-9]{1,12}$' then raise exception 'pl_quantity_invalid';end if;
   report_at:=coalesce(nullif(p_data->>'recorded_at','')::timestamptz,c.recorded_at);
   if not isfinite(report_at) then raise exception 'rp_time_invalid';end if;
   if report_at is distinct from c.recorded_at then
    if c.recorded_at=r.closed_at then raise exception 'rp_final_locked';end if;
    if report_at<r.started_at or report_at=r.started_at and (p_data->>'quantity')::bigint>0 or r.closed_at is not null and report_at>r.closed_at or exists(select 1 from jsonb_array_elements(r.closed_intervals) g where report_at>=(g->>'start_at')::timestamptz and report_at<(g->>'end_at')::timestamptz) then raise exception 'rp_time_invalid';end if;
    if exists(select 1 from public.production_checkpoints where run_id=r.id and id<>c.id and deleted_at is null and recorded_at=report_at) then raise exception 'rp_time_exists';end if;
   end if;
   update public.production_checkpoints set quantity=(p_data->>'quantity')::bigint,turns=coalesce(nullif(p_data->>'turns','')::bigint,c.turns),recorded_at=report_at,updated_at=clock_timestamp(),updated_by=uid where id=v_id;
  else
   update public.production_checkpoints set deleted_at=case when p_action='delete_checkpoint' then v_now else null end,updated_at=v_now,updated_by=uid where id=v_id;
  end if;
  perform rls_internal.production_live_recalculate(r.id);
  select * into c from public.production_checkpoints where id=v_id;
  return to_jsonb(c);
 end if;
 if p_action in('close','edit_run','delete_run','restore_run') then
  select * into r from public.production_live_runs where id=(p_data->>'run_id')::uuid for update;
  if r.id is null or (p_action<>'close' and not manager and r.created_by<>uid) then raise exception 'pr_forbidden';end if;
  if p_action='delete_run' then
   update public.production_live_runs set deleted_at=v_now,updated_at=v_now,updated_by=uid where id=r.id;
  elsif p_action='restore_run' then
   perform pg_advisory_xact_lock(hashtextextended(r.station_code,1));
   if r.closed_at is null and exists(select 1 from public.production_live_runs where station_code=r.station_code and id<>r.id and (session_id<>r.session_id or item_id=r.item_id) and closed_at is null and deleted_at is null) then raise exception 'pl_station_busy';end if;
   update public.production_live_runs set deleted_at=null,updated_at=v_now,updated_by=uid where id=r.id;
  elsif r.deleted_at is not null then raise exception 'pl_report_deleted';
  elsif p_action='close' then
   update public.production_live_runs set closed_at=coalesce(closed_at,v_now),updated_at=v_now,updated_by=uid where id=r.id;
  else
   v_station:=p_data->>'station_code';v_item:=(p_data->>'item_id')::uuid;v_start:=(p_data->>'started_at')::timestamptz;v_hours:=(p_data->>'shift_hours')::integer;
   if jsonb_array_length(r.closed_intervals)>0 and (v_start is distinct from r.started_at or v_station is distinct from r.station_code or v_item is distinct from r.item_id) then raise exception 'pr_time_invalid';end if;
   if not exists(select 1 from public.inventory_workstations where code=v_station and active) then raise exception 'pr_station_required';end if;
   if not exists(select 1 from public.inventory_items where id=v_item and active and category in('FG','SEMI')) then raise exception 'pr_item_required';end if;
   if v_start is null or v_start>=coalesce((select min(recorded_at) from public.production_checkpoints where run_id=r.id and deleted_at is null),v_now) or v_hours not in(8,10) or v_hours is null then raise exception 'pl_start_invalid';end if;
   perform pg_advisory_xact_lock(hashtextextended(v_station,1));
   if exists(select 1 from public.production_live_runs x where x.id<>r.id and x.session_id=r.session_id and x.deleted_at is null and (x.station_code<>v_station or x.started_at<>v_start or x.shift_hours<>v_hours)) then raise exception 'pr_time_invalid';end if;
   if r.closed_at is null and exists(select 1 from public.production_live_runs where station_code=v_station and id<>r.id and (session_id<>r.session_id or item_id=v_item) and closed_at is null and deleted_at is null) then raise exception 'pl_station_busy';end if;
   if r.item_id<>v_item or r.shift_hours<>v_hours then
    select * into t from public.production_targets where item_id=v_item and deleted_at is null;
    -- Missing targets are permitted until the real values are published.
    v_target:=case when v_hours=8 then t.target_8h else t.target_10h end;
   else v_target:=r.shift_target;end if;
   update public.production_live_runs set station_code=v_station,item_id=v_item,started_at=v_start,shift_hours=v_hours,shift_target=v_target,pieces_per_hour=v_target/(case when v_hours=10 then 9.3 else 7.5 end),warning_percent=case when r.item_id<>v_item then coalesce(t.warning_percent,90) else r.warning_percent end,critical_percent=case when r.item_id<>v_item then coalesce(t.critical_percent,75) else r.critical_percent end,updated_at=v_now,updated_by=uid where id=r.id;
   perform rls_internal.production_live_recalculate(r.id);
  end if;
  return jsonb_build_object('saved',true);
 end if;
 if p_action is distinct from 'checkpoint' then raise exception 'pr_invalid';end if;
 v_id:=(p_data->>'id')::uuid;
 if v_id is null then raise exception 'pr_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended(v_id::text,0));
 select * into c from public.production_checkpoints where id=v_id;
 if c.id is not null then
  if c.created_by<>uid then raise exception 'pr_forbidden';end if;
  if c.deleted_at is not null or exists(select 1 from public.production_live_runs where id=c.run_id and deleted_at is not null) then raise exception 'pl_report_deleted';end if;
  return to_jsonb(c);
 end if;
 if coalesce(p_data->>'quantity','') !~ '^[0-9]{1,12}$' then raise exception 'pl_quantity_invalid';end if;
 v_quantity:=(p_data->>'quantity')::bigint;
 select * into r from public.production_live_runs where id=(p_data->>'run_id')::uuid for update;
 if r.id is null then
  if closing then raise exception 'pr_invalid';end if;
  v_station:=p_data->>'station_code';v_item:=(p_data->>'item_id')::uuid;v_start:=(p_data->>'started_at')::timestamptz;v_hours:=coalesce((p_data->>'shift_hours')::integer,8);
  if not exists(select 1 from public.inventory_workstations where code=v_station and active) then raise exception 'pr_station_required';end if;
  if not exists(select 1 from public.inventory_items where id=v_item and active and category in('FG','SEMI')) then raise exception 'pr_item_required';end if;
  perform pg_advisory_xact_lock(hashtextextended(v_station,1));
  if nullif(p_data->>'add_to_run_id','') is not null then
   select * into anchor from public.production_live_runs
   where id=(p_data->>'add_to_run_id')::uuid and station_code=v_station and deleted_at is null and closed_at is null for update;
   if anchor.id is null or anchor.session_id is null then raise exception 'pl_run_closed';end if;
   if not exists(
    select 1 from public.inventory_workstations w
    join public.inventory_items i on i.id=v_item
    cross join lateral jsonb_array_elements(w.materials) m
    where w.code=v_station and (
     case when jsonb_typeof(m->'item_ids')='array' then (m->'item_ids') ? i.id::text
          when nullif(m->>'item_id','') is not null then m->>'item_id'=i.id::text
          else upper(btrim(coalesce(nullif(m->>'client_part_number',''),m->>'erp_material')))=upper(btrim(i.part_number))
     end)
   ) then raise exception 'pr_output_required';end if;
   v_start:=anchor.started_at;
   v_hours:=anchor.shift_hours;
   if exists(select 1 from public.production_live_runs x where x.session_id=anchor.session_id and x.item_id=v_item and x.deleted_at is null) then raise exception 'pl_station_busy';end if;
  end if;
  if v_start is null or v_start>=v_now or v_start<clock_timestamp()-interval '24 hours' or v_hours not in(8,10) then raise exception 'pl_start_invalid';end if;
  select * into t from public.production_targets where item_id=v_item and deleted_at is null;
  -- Missing targets are permitted until the real values are published.
  v_target:=case when v_hours=8 then t.target_8h else t.target_10h end;
  v_session:=coalesce(anchor.session_id,(p_data->>'session_id')::uuid,(p_data->>'run_id')::uuid);
  if anchor.id is null and exists(select 1 from public.production_live_runs x where x.session_id=v_session and (x.created_by<>uid or x.station_code<>v_station or x.started_at<>v_start or x.shift_hours<>v_hours or x.closed_at is not null or x.deleted_at is not null)) then raise exception 'pr_forbidden';end if;
  if exists(select 1 from public.production_live_runs where station_code=v_station and (session_id<>v_session or item_id=v_item) and closed_at is null and deleted_at is null) then raise exception 'pl_station_busy';end if;
  insert into public.production_live_runs(id,session_id,shift_start_id,station_code,item_id,started_at,created_by,pieces_per_hour,interval_hours,warning_percent,critical_percent,shift_hours,shift_target,planned_hours)
  values((p_data->>'run_id')::uuid,v_session,anchor.shift_start_id,v_station,v_item,v_start,uid,v_target/(case when v_hours=10 then 9.3 else 7.5 end),2,coalesce(t.warning_percent,90),coalesce(t.critical_percent,75),v_hours,v_target,anchor.planned_hours) returning * into r;
 else
  if r.deleted_at is not null then raise exception 'pr_forbidden';end if;
  if r.closed_at is not null then raise exception 'pl_run_closed';end if;
  if v_now>r.started_at+interval '24 hours' then raise exception 'pl_expired';end if;
  if closing and (v_now<=r.started_at or exists(select 1 from jsonb_array_elements(r.closed_intervals) where (value->>'end_at')::timestamptz>=v_now)) then raise exception 'pl_finish_invalid';end if;
  if closing and v_quantity<r.latest_quantity then raise exception 'pl_quantity_invalid';end if;
  if v_now<r.started_at or v_now=r.started_at and v_quantity>0 or exists(select 1 from jsonb_array_elements(r.closed_intervals) g where v_now>=(g->>'start_at')::timestamptz and v_now<(g->>'end_at')::timestamptz) then raise exception 'rp_time_invalid';end if;
  if not closing and exists(select 1 from public.production_checkpoints where run_id=r.id and deleted_at is null and recorded_at=v_now) then raise exception 'rp_time_exists';end if;
 end if;
 if p_data ? 'downtime_events' then
  events:=coalesce((select jsonb_agg(value) from jsonb_array_elements(p_data->'downtime_events') where value->>'type' is distinct from 'inactive'),'[]');
  if jsonb_typeof(events) is distinct from 'array' or jsonb_array_length(events)>1000 then raise exception 'pr_downtime_invalid';end if;
  for event in select value from jsonb_array_elements(events) loop
   if event->>'type' is null or event->>'type' not in ('break','lunch','maintenance','breakdown','inactive') then raise exception 'pr_downtime_invalid';end if;
   event_start:=nullif(event->>'start_at','')::timestamptz;event_end:=nullif(event->>'end_at','')::timestamptz;
   if event_start is null or event_end is null or event_end<=event_start or event_start<date_trunc('minute',r.started_at) or event_end>v_now then raise exception 'pr_downtime_schedule_invalid';end if;
   if exists(select 1 from unnest(seen) span where span && tstzrange(event_start,event_end,'[)')) then raise exception 'pr_downtime_overlap';end if;
   seen:=array_append(seen,tstzrange(event_start,event_end,'[)'));
  end loop;
  perform pg_advisory_xact_lock(hashtextextended('live-session:'||r.session_id,2));
  update public.production_live_runs set downtime_events=events,updated_at=clock_timestamp(),updated_by=uid where id=r.id;
 end if;
 -- Actual closure is independent of capture time. Keep late reports intact;
 -- recalculate uses the final checkpoint at closed_at as the authoritative total.
 if closing then update public.production_live_runs set closed_at=v_now,updated_at=clock_timestamp(),updated_by=uid where id=r.id;end if;
 insert into public.production_checkpoints(id,run_id,recorded_at,quantity,created_by,expected_quantity,attainment,performance,turns)
 values(v_id,r.id,v_now,v_quantity,uid,1,0,'on_track',nullif(p_data->>'turns','')::bigint) returning * into c;
 perform rls_internal.production_live_recalculate(r.id);
 select * into c from public.production_checkpoints where id=v_id;
 return to_jsonb(c);
end $function$
;

CREATE OR REPLACE FUNCTION rls_internal.production_rework_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare holds jsonb;reports jsonb;daily_pending jsonb:='[]'::jsonb;
begin
 if not (public.inventory_access('production') and rls_internal.role_activity_access('production','rework') or public.inventory_access('quality') and rls_internal.role_activity_access('quality','quality')) then raise exception 'ra_denied';end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]') into holds from (
  select h.*,i.part_number,coalesce(p.nombre,i.part_name,i.description,'') as part_name,i.uom,
   h.quantity-h.released_quantity-h.rejected_quantity as remaining_quantity,
   coalesce((select sum(r.good_quantity+r.scrap_quantity) from public.production_rework_reports r where r.hold_id=h.id and r.status='pending'),0) as pending_quantity
  from public.inventory_quality_holds h join public.inventory_items i on i.id=h.item_id left join public.productos p on p.id=i.producto_id
  where h.source_area in ('FG','WIP') and i.category in ('FG','SEMI') and (h.status='held' or h.reviewed_at>now()-interval '90 days')
 )x;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]') into reports from (
  select r.*,h.item_id,h.source_area,h.lot,h.reason,i.part_number,coalesce(p.nombre,i.part_name,i.description,'') as part_name,i.uom
  from public.production_rework_reports r join public.inventory_quality_holds h on h.id=r.hold_id join public.inventory_items i on i.id=h.item_id left join public.productos p on p.id=i.producto_id
  where r.status='pending' or r.id in(select id from public.production_rework_reports where status<>'pending' order by created_at desc limit 500)
  order by r.created_at desc
 )x;
 if public.inventory_access('production') and rls_internal.role_activity_access('production','rework') then
  select coalesce(jsonb_agg(to_jsonb(x) order by x.part_number),'[]'::jsonb) into daily_pending from (
with events as (
 select r.item_id,r.id,r.production_date,r.created_at,
        case when r.rework_completed then -r.rework_quantity::bigint else r.rework_quantity::bigint end delta
 from public.production_station_reports r
 where r.status in ('submitted','posted') and r.rework_quantity>0 and r.rework_completed is not null
), running as (
 select *,sum(delta) over(partition by item_id order by production_date,created_at,id rows unbounded preceding) balance
 from events
), balances as (
 select item_id,sum(delta)-least(0,min(balance)) remaining_quantity
 from running group by item_id
)
select b.item_id,i.part_number,coalesce(p.nombre,i.part_name,i.description,'') part_name,b.remaining_quantity
from balances b join public.inventory_items i on i.id=b.item_id left join public.productos p on p.id=i.producto_id
where b.remaining_quantity>0
  )x;
 end if;
 return jsonb_build_object('holds',holds,'reports',reports,'daily_pending',daily_pending);
end $function$
;

CREATE OR REPLACE FUNCTION rls_internal.production_station_action_duration_core(p_action text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result_id uuid;events jsonb;d jsonb;minutes numeric;total_stop numeric:=0;break_stop numeric:=0;breaks integer:=0;reason text:='';elapsed numeric;payload jsonb:=p_data;capacity integer;pallets integer:=0;profile public.inventory_bom_packaging%rowtype;extra_rows jsonb;extra_minutes numeric;
begin
 if auth.uid() is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 if p_action in ('save','submit') and p_data ? 'downtime_events' then
  perform pg_advisory_xact_lock(hashtextextended('station-report:'||(p_data->>'id'),0));
  events:=p_data->'downtime_events';
  if jsonb_typeof(events) is distinct from 'array' or jsonb_array_length(events)>1000 then raise exception 'pr_downtime_invalid';end if;
  for d in select value from jsonb_array_elements(events) loop
   if d->>'type' is null or d->>'type' not in ('break','lunch','maintenance','breakdown','inactive') then raise exception 'pr_downtime_invalid';end if;
   minutes:=nullif(d->>'minutes','')::numeric;
   if minutes is null or minutes<=0 or minutes::text in ('NaN','Infinity','-Infinity') then raise exception 'pr_downtime_invalid';end if;
   total_stop:=total_stop+minutes;
   if d->>'type' in ('break','lunch') then break_stop:=break_stop+minutes;breaks:=breaks+1;
   else reason:=concat_ws('; ',nullif(reason,''),d->>'type'||case when coalesce(d->>'note','')<>'' then ': '||(d->>'note') else '' end);end if;
  end loop;
  elapsed:=extract(epoch from ((p_data->>'end_time')::time-(p_data->>'start_time')::time))/60+case when coalesce((p_data->>'ends_next_day')::boolean,false) then 1440 else 0 end;
  if elapsed is null or elapsed<=0 or elapsed>1440 or total_stop>elapsed then raise exception 'pr_time_invalid';end if;
  if coalesce((p_data->>'full_boxes')::integer,0)>0 then
   select p.* into profile from public.inventory_bom_packaging p join public.inventory_boms b on b.id=p.bom_id
    where b.finished_item_id=(p_data->>'item_id')::uuid and b.active and not b.archived and p.packaging_type=p_data->>'packaging_type' for share of b,p;
   if found and exists(select 1 from public.inventory_bom_packaging_lines l where l.bom_id=profile.bom_id and l.packaging_type=profile.packaging_type and l.basis='pallet') then
    capacity:=profile.boxes_per_pallet;
    if capacity is null or capacity<=0 then raise exception 'pr_pallet_capacity';end if;
    pallets:=ceil((p_data->>'full_boxes')::numeric/capacity)::integer;
   end if;
  end if;
  extra_rows:=rls_internal.production_break_work(coalesce(p_data->'break_work','[]'),break_stop);
  select coalesce(sum((value->>'minutes')::numeric),0) into extra_minutes from jsonb_array_elements(extra_rows);
  payload:=p_data||jsonb_build_object('break_work',extra_rows,'machine_minutes',elapsed-total_stop,'downtime_minutes',total_stop-break_stop,'break_count',breaks,'break_minutes',break_stop,'downtime_reason',reason,'pallets',pallets);
 end if;
 result_id:=rls_internal.production_station_action_core(p_action,payload);
 if p_action in ('save','submit') and p_data ? 'downtime_events' then update public.production_station_reports set downtime_events=events where id=result_id;end if;
 return result_id;
end $function$
;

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
 if v_old.id is not null and v_old.created_by<>auth.uid() and not v_can_manage and p_action not in ('save','submit') then raise exception 'pr_forbidden';end if;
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
  if not public.inventory_access('production',true) or v_old.status<>'submitted' then raise exception 'pr_forbidden';end if;
  update public.production_station_reports set status='draft',updated_at=now() where id=v_id;return v_id;
 end if;
 if p_action<>'post' or not public.inventory_access('production',true) or v_old.id is null then raise exception 'pr_forbidden';end if;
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