CREATE OR REPLACE FUNCTION rls_internal.production_quick_save(p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare actor uuid:=auth.uid();request uuid:=(p_data->>'id')::uuid;action text:=p_data->>'action';station text:=p_data->>'station_code';zone text:=coalesce(nullif(p_data->>'timezone',''),'America/Los_Angeles');
 actual timestamptz:=clock_timestamp();report_at timestamptz;explicit_clock boolean:=false;local_now timestamp;start_at timestamptz;end_at timestamptz;anchor timestamptz;hours integer:=8;session uuid;products jsonb;product jsonb;entry jsonb;target public.production_targets;r public.production_live_runs;code public.production_downtime_codes;cached rls_internal.production_quick_requests;
 used timestamptz[];slot timestamptz;events jsonb;event jsonb;selected uuid[];output_ids uuid[];answer jsonb;results jsonb:='[]';pieces bigint;duration numeric;run_id uuid; tt_turns bigint; tt_written boolean:=false;
begin
 if actor is null or not public.inventory_access('production') or not rls_internal.role_activity_access('production','partial') then raise exception 'pr_forbidden';end if;
 if action='progress' and (not public.inventory_access('production',true) and not exists(select 1 from public.global_department_memberships where user_id=actor and department='production' and active and role='lider')) then raise exception 'pr_forbidden';end if;
 if request is null or action is null or action not in('progress','downtime') then raise exception 'pr_invalid';end if;
 if not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'pr_time_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('quick:'||request::text,0));
 select * into cached from rls_internal.production_quick_requests where id=request;
 if found then if cached.actor<>actor or cached.payload is distinct from p_data then raise exception 'pr_forbidden';end if;return cached.result;end if;
 perform pg_advisory_xact_lock(hashtextextended(station,1));
 actual:=clock_timestamp();
 if not exists(select 1 from public.inventory_workstations w where w.code=station and w.active) then raise exception 'pr_station_required';end if;
 products:=rls_internal.production_quick_products(station);
 if jsonb_array_length(products)=0 then raise exception 'pr_output_required';end if;
 select array_agg((value->>'item_id')::uuid order by value->>'item_id') into output_ids from jsonb_array_elements(products);
 local_now:=actual at time zone zone;
 if action='downtime' then
  if jsonb_typeof(p_data->'item_ids') is distinct from 'array' then raise exception 'pr_output_required';end if;
  select array_agg(distinct value::uuid) into selected from jsonb_array_elements_text(p_data->'item_ids');
  if coalesce(cardinality(selected),0)=0 or not selected<@output_ids then raise exception 'pr_output_required';end if;
  select * into code from public.production_downtime_codes where id=(p_data->>'code_id')::uuid and active and fixed_type is null;
  if code.id is null then raise exception 'dt_invalid';end if;
  if coalesce(p_data->>'start_time','')!~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(p_data->>'minutes','')!~ '^[0-9]+([.][0-9]+)?$' then raise exception 'pr_downtime_invalid';end if;
  duration:=(p_data->>'minutes')::numeric;
  if duration<=0 or duration>1440 then raise exception 'pr_downtime_invalid';end if;
  start_at:=(local_now::date+(p_data->>'start_time')::time) at time zone zone;
  if start_at>actual then start_at:=((local_now::date-1)+(p_data->>'start_time')::time) at time zone zone;end if;
  end_at:=start_at+duration*interval '1 minute';
  if start_at<actual-interval '24 hours' or end_at>actual then raise exception 'pr_downtime_schedule_invalid';end if;
  if nullif(p_data->>'affected_pieces','') is not null then if p_data->>'affected_pieces'!~'^[0-9]{1,12}$' then raise exception 'pl_quantity_invalid';end if;pieces:=(p_data->>'affected_pieces')::bigint;end if;
  if exists(select 1 from public.production_downtime_entries d where d.station_code=station and d.item_ids&&selected and tstzrange(d.start_at,d.end_at,'[)')&&tstzrange(start_at,end_at,'[)')) then raise exception 'pr_downtime_overlap';end if;
  for r in select * from public.production_live_runs where station_code=station and item_id=any(selected) and closed_at is null and deleted_at is null for update loop
   if start_at<r.started_at then raise exception 'pr_downtime_schedule_invalid';end if;
   if exists(select 1 from jsonb_array_elements(r.downtime_events) d where coalesce((d->>'automatic')::boolean,false)=false and d->>'type'<>'inactive' and tstzrange((d->>'start_at')::timestamptz,(d->>'end_at')::timestamptz,'[)')&&tstzrange(start_at,end_at,'[)')) then raise exception 'pr_downtime_overlap';end if;
  end loop;
  insert into public.production_downtime_entries(id,station_code,item_ids,code_id,code,description,planned,start_at,end_at,affected_pieces,notes,created_by)
  values(request,station,selected,code.id,code.code,code.name,code.planned,start_at,end_at,pieces,left(coalesce(p_data->>'notes',''),2000),actor);
  event:=jsonb_build_object('entry_id',request,'source','standalone','code_id',code.id,'code',code.code,'code_name',code.name,'planned',code.planned,'type',case when code.planned then 'maintenance' else 'breakdown' end,'start_at',start_at,'end_at',end_at,'affected_pieces',pieces,'note',left(coalesce(p_data->>'notes',''),2000));
  for r in select * from public.production_live_runs where station_code=station and item_id=any(selected) and closed_at is null and deleted_at is null loop
   update public.production_live_runs set downtime_events=downtime_events||jsonb_build_array(event),updated_by=actor,updated_at=actual where id=r.id;
   perform rls_internal.production_live_recalculate(r.id);
  end loop;
  answer:=jsonb_build_object('saved',true,'id',request,'recorded_at',actual);
 else
  -- Older clients omit report_time and retain capture-time behavior.
  report_at:=actual;
  explicit_clock:=p_data ? 'report_time';
  if explicit_clock then
   if coalesce(p_data->>'report_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'pr_time_invalid';end if;
   report_at:=(local_now::date+(p_data->>'report_time')::time) at time zone zone;
   if report_at>actual then
    if local_now::time<time '06:00' or exists(select 1 from public.production_live_runs a where a.station_code=station and a.closed_at is null and a.deleted_at is null and (a.started_at at time zone zone)::date<local_now::date) then
     report_at:=((local_now::date-1)+(p_data->>'report_time')::time) at time zone zone;
    else raise exception 'pr_time_invalid';end if;
   end if;
   if report_at<actual-interval '24 hours' or (report_at at time zone zone)::time<>(p_data->>'report_time')::time then raise exception 'pr_time_invalid';end if;
   local_now:=report_at at time zone zone;
  end if;
  if p_data->>'turns' is not null then
   if p_data->>'turns' !~ '^[0-9]{1,12}$' then raise exception 'pl_quantity_invalid';end if;
   tt_turns:=(p_data->>'turns')::bigint;
  end if;
  if jsonb_typeof(p_data->'products') is distinct from 'array' or jsonb_array_length(p_data->'products') not between 1 and cardinality(output_ids) then raise exception 'qp_changed';end if;
  if (select count(distinct value->>'item_id') from jsonb_array_elements(p_data->'products'))<>jsonb_array_length(p_data->'products') then raise exception 'qp_changed';end if;
  if exists(select 1 from jsonb_array_elements(p_data->'products') p where not (p->>'item_id')::uuid=any(output_ids) or coalesce(p->>'quantity','')!~'^[0-9]{1,12}$') then raise exception 'pl_quantity_invalid';end if;
  select session_id,started_at,shift_hours into session,anchor,hours from public.production_live_runs where station_code=station and closed_at is null and deleted_at is null order by started_at limit 1;
  if session is null then
   session:=gen_random_uuid();
   select coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at),coalesce((s.payload->>'shift_hours')::integer,8) into anchor,hours from public.production_shift_schedule s cross join lateral jsonb_array_elements(s.payload->'stations') st where s.status in('scheduled','failed') and st->>'station_code'=station and coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at)<=report_at and coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at)>report_at-interval '24 hours' order by s.started_at desc limit 1;
   if anchor is null then
    hours:=8;anchor:=(local_now::date+case when local_now::time>='18:00'::time then time '18:00' when local_now::time>='06:00'::time then time '06:00' when local_now::time>='04:00'::time then time '04:00' else time '18:00' end) at time zone zone;
    if anchor>report_at then anchor:=((local_now::date-1)+time '18:00') at time zone zone;end if;
   end if;
   select least(anchor,coalesce(min(d.start_at),anchor)) into anchor from public.production_downtime_entries d where d.station_code=station and d.item_ids&&output_ids and d.start_at>report_at-interval '24 hours' and d.end_at<=report_at and d.start_at>=coalesce((select max(closed_at) from public.production_live_runs where station_code=station and deleted_at is null),report_at-interval '24 hours');
   select greatest(anchor,coalesce(max(closed_at),anchor)) into anchor from public.production_live_runs where station_code=station and deleted_at is null;
   if explicit_clock and anchor>=report_at then raise exception 'qp_report_time_before_start';end if;
   anchor:=least(anchor,report_at-interval '1 millisecond');
  end if;
  for product in select value from jsonb_array_elements(products) where value->>'item_id' in (select submitted.value->>'item_id' from jsonb_array_elements(p_data->'products') submitted) order by value->>'item_id' loop
   select * into r from public.production_live_runs where id=nullif(product->>'run_id','')::uuid for update;
   if r.id is null then
    select * into target from public.production_targets where item_id=(product->>'item_id')::uuid and deleted_at is null;
    insert into public.production_live_runs(id,session_id,station_code,item_id,started_at,created_by,pieces_per_hour,interval_hours,warning_percent,critical_percent,shift_hours,shift_target,timezone)
    values(gen_random_uuid(),session,station,(product->>'item_id')::uuid,anchor,actor,(case when hours=10 then target.target_10h/9.3 else target.target_8h/7.5 end),2,coalesce(target.warning_percent,90),coalesce(target.critical_percent,75),hours,case when hours=10 then target.target_10h else target.target_8h end,zone) returning * into r;
   end if;
   select value into entry from jsonb_array_elements(p_data->'products') where value->>'item_id'=r.item_id::text;
   if not explicit_clock and (entry->>'quantity')::bigint<r.latest_quantity then raise exception 'pl_quantity_invalid';end if;
   if report_at<=r.started_at then raise exception 'qp_report_time_before_start';end if;
   if explicit_clock and exists(select 1 from public.production_checkpoints c where c.run_id=r.id and c.deleted_at is null and ((c.recorded_at<report_at and c.quantity>(entry->>'quantity')::bigint) or (c.recorded_at>report_at and c.quantity<(entry->>'quantity')::bigint) or c.recorded_at=report_at)) then raise exception 'pl_quantity_invalid';end if;
   select coalesce(jsonb_agg(jsonb_build_object('entry_id',d.id,'source','standalone','code_id',d.code_id,'code',d.code,'code_name',d.description,'planned',d.planned,'type',case when d.planned then 'maintenance' else 'breakdown' end,'start_at',d.start_at,'end_at',d.end_at,'affected_pieces',d.affected_pieces,'note',d.notes)),'[]') into events from public.production_downtime_entries d where d.station_code=station and r.item_id=any(d.item_ids) and d.start_at>=r.started_at and d.end_at<=report_at and not exists(select 1 from jsonb_array_elements(r.downtime_events)e where e->>'entry_id'=d.id::text);
   if jsonb_array_length(events)>0 then update public.production_live_runs set downtime_events=downtime_events||events where id=r.id;select * into r from public.production_live_runs where id=r.id;end if;
   events:=rls_internal.production_merge_fixed_events(r.started_at,greatest(report_at,r.started_at+interval '48 hours'),r.downtime_events,r.timezone);
   select coalesce(array_agg(coalesce(c.report_slot_at,rls_internal.production_nearest_report_slot(r.started_at,c.recorded_at,events,'{}'))),'{}') into used from public.production_checkpoints c where c.run_id=r.id and c.deleted_at is null and c.recorded_at>r.started_at;
   if explicit_clock then
    slot:=rls_internal.production_nearest_report_slot(r.started_at,report_at,events,'{}');
    if slot=any(used) then raise exception 'qp_report_slot_taken';end if;
   else
    slot:=rls_internal.production_nearest_report_slot(r.started_at,report_at,events,used);
   end if;
   insert into public.production_checkpoints(id,run_id,recorded_at,report_slot_at,quantity,created_by,performance,turns) values(gen_random_uuid(),r.id,report_at,slot,(entry->>'quantity')::bigint,actor,'pending',case when not tt_written then tt_turns end);
   tt_written:=true;
   perform rls_internal.production_live_recalculate(r.id);
   results:=results||jsonb_build_array(jsonb_build_object('run_id',r.id,'item_id',r.item_id,'recorded_at',report_at,'report_slot_at',slot));
  end loop;
  answer:=jsonb_build_object('saved',true,'id',request,'products',results);
 end if;
 insert into rls_internal.production_quick_requests(id,actor,payload,result) values(request,actor,p_data,answer);
 update public.catalog_updates set version=version+1 where id=1;
 return answer;
end $function$
