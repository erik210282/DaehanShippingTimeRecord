alter table public.production_station_reports add column if not exists raw_material_lots jsonb not null default '[]'::jsonb check (jsonb_typeof(raw_material_lots)='array');
CREATE OR REPLACE FUNCTION rls_internal.production_daily_single(p_action text, p_data jsonb, p_session uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare draft public.production_station_reports;canonical_session uuid;actual_date date;start_clock time;end_clock time;result uuid;lots jsonb;lot jsonb;
begin
 if auth.uid() is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 if p_action in('save','submit') then
  select * into draft from public.production_station_reports where id=(p_data->>'id')::uuid;
  if draft.id is null and nullif(p_data->>'live_run_id','') is not null then select * into draft from public.production_station_reports where live_run_id=(p_data->>'live_run_id')::uuid and status='draft' and report_mode='production';end if;
  -- Lots are traceability metadata, not inventory movements. Older clients omit the field.
  if p_data?'raw_material_lots' then
   lots:=p_data->'raw_material_lots';
   if jsonb_typeof(lots) is distinct from 'array' then raise exception 'dx_lots_invalid';end if;
   if jsonb_array_length(lots)>80 then raise exception 'dx_lots_invalid';end if;
   if jsonb_array_length(lots)>0 and not exists(select 1 from public.inventory_workstations w where w.code=coalesce(p_data->>'station_code',draft.station_code) and lower(btrim(w.machine_type))='forming') then raise exception 'dx_lots_invalid';end if;
   for lot in select value from jsonb_array_elements(lots) loop
    if jsonb_typeof(lot) is distinct from 'object' or length(btrim(coalesce(lot->>'part_number',''))) not between 1 and 120 or length(btrim(coalesce(lot->>'lot_number',''))) not between 1 and 120 or coalesce(lot->>'quantity','') !~ '^[0-9]{1,12}([.][0-9]{1,6})?$' then raise exception 'dx_lots_invalid';end if;
    if (lot->>'quantity')::numeric<=0 then raise exception 'dx_lots_invalid';end if;
   end loop;
   select coalesce(jsonb_agg(jsonb_build_object('part_number',btrim(value->>'part_number'),'lot_number',btrim(value->>'lot_number'),'quantity',value->>'quantity') order by ord),'[]'::jsonb) into lots from jsonb_array_elements(lots) with ordinality as x(value,ord);
  end if;
  -- New forms supply a physical start date; legacy reports retain their stored date.
  actual_date:=coalesce(nullif(p_data->>'start_calendar_date','')::date,draft.start_calendar_date);
  if actual_date is not null and nullif(p_data->>'start_time','') is not null and nullif(p_data->>'end_time','') is not null then
   start_clock:=(p_data->>'start_time')::time;end_clock:=(p_data->>'end_time')::time;
   p_data:=p_data||jsonb_build_object('start_calendar_date',actual_date,'production_date',actual_date-case when start_clock<time '04:00' then 1 else 0 end,'ends_next_day',end_clock<start_clock);
  end if;
  canonical_session:=coalesce(p_session,draft.machine_session_id);
  if canonical_session is null and coalesce(nullif(p_data->>'live_run_id','')::uuid,draft.live_run_id) is not null then select coalesce(session_id,id) into canonical_session from public.production_live_runs where id=coalesce(nullif(p_data->>'live_run_id','')::uuid,draft.live_run_id);end if;
  p_data:=(p_data-'machine_session_id')||jsonb_build_object('machine_session_id',canonical_session);
  if draft.id is not null then
   if not(p_data?'packing_breakdown') then p_data:=p_data||jsonb_build_object('packing_breakdown',draft.packing_breakdown);end if;
   if not(p_data?'break_work') then p_data:=p_data||jsonb_build_object('break_work',draft.break_work);end if;
  end if;
 end if;
 result:=rls_internal.production_station_action_before_machine_daily(p_action,p_data);
 if p_action in('save','submit') and actual_date is not null then update public.production_station_reports set start_calendar_date=actual_date where id=result;end if;
 if p_action in('save','submit') and lots is not null then update public.production_station_reports set raw_material_lots=lots where id=result;end if;
 return result;
end $function$
;
