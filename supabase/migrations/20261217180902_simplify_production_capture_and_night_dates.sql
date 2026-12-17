alter table public.production_station_reports add column if not exists start_calendar_date date;

CREATE OR REPLACE FUNCTION rls_internal.production_quick_save(p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare actor uuid:=auth.uid();request uuid:=(p_data->>'id')::uuid;action text:=p_data->>'action';station text:=p_data->>'station_code';zone text:=coalesce(nullif(p_data->>'timezone',''),'America/Los_Angeles');
 actual timestamptz:=clock_timestamp();local_now timestamp;start_at timestamptz;end_at timestamptz;anchor timestamptz;hours integer:=8;session uuid;products jsonb;product jsonb;entry jsonb;target public.production_targets;r public.production_live_runs;code public.production_downtime_codes;cached rls_internal.production_quick_requests;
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
   select coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at),coalesce((s.payload->>'shift_hours')::integer,8) into anchor,hours from public.production_shift_schedule s cross join lateral jsonb_array_elements(s.payload->'stations') st where s.status in('scheduled','failed') and st->>'station_code'=station and coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at)<=actual and coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at)>actual-interval '24 hours' order by s.started_at desc limit 1;
   if anchor is null then
    hours:=8;anchor:=(local_now::date+case when local_now::time>='18:00'::time then time '18:00' when local_now::time>='06:00'::time then time '06:00' when local_now::time>='04:00'::time then time '04:00' else time '18:00' end) at time zone zone;
    if anchor>actual then anchor:=((local_now::date-1)+time '18:00') at time zone zone;end if;
   end if;
   select least(anchor,coalesce(min(d.start_at),anchor)) into anchor from public.production_downtime_entries d where d.station_code=station and d.item_ids&&output_ids and d.start_at>actual-interval '24 hours' and d.end_at<=actual and d.start_at>=coalesce((select max(closed_at) from public.production_live_runs where station_code=station and deleted_at is null),actual-interval '24 hours');
   select greatest(anchor,coalesce(max(closed_at),anchor)) into anchor from public.production_live_runs where station_code=station and deleted_at is null;
   anchor:=least(anchor,actual-interval '1 millisecond');
  end if;
  for product in select value from jsonb_array_elements(products) where value->>'item_id' in (select submitted.value->>'item_id' from jsonb_array_elements(p_data->'products') submitted) order by value->>'item_id' loop
   select * into r from public.production_live_runs where id=nullif(product->>'run_id','')::uuid for update;
   if r.id is null then
    select * into target from public.production_targets where item_id=(product->>'item_id')::uuid and deleted_at is null;
    insert into public.production_live_runs(id,session_id,station_code,item_id,started_at,created_by,pieces_per_hour,interval_hours,warning_percent,critical_percent,shift_hours,shift_target,timezone)
    values(gen_random_uuid(),session,station,(product->>'item_id')::uuid,anchor,actor,(case when hours=10 then target.target_10h/9.3 else target.target_8h/7.5 end),2,coalesce(target.warning_percent,90),coalesce(target.critical_percent,75),hours,case when hours=10 then target.target_10h else target.target_8h end,zone) returning * into r;
   end if;
   select value into entry from jsonb_array_elements(p_data->'products') where value->>'item_id'=r.item_id::text;
   if (entry->>'quantity')::bigint<r.latest_quantity then raise exception 'pl_quantity_invalid';end if;
   if actual<=r.started_at then raise exception 'pl_start_invalid';end if;
   select coalesce(jsonb_agg(jsonb_build_object('entry_id',d.id,'source','standalone','code_id',d.code_id,'code',d.code,'code_name',d.description,'planned',d.planned,'type',case when d.planned then 'maintenance' else 'breakdown' end,'start_at',d.start_at,'end_at',d.end_at,'affected_pieces',d.affected_pieces,'note',d.notes)),'[]') into events from public.production_downtime_entries d where d.station_code=station and r.item_id=any(d.item_ids) and d.start_at>=r.started_at and d.end_at<=actual and not exists(select 1 from jsonb_array_elements(r.downtime_events)e where e->>'entry_id'=d.id::text);
   if jsonb_array_length(events)>0 then update public.production_live_runs set downtime_events=downtime_events||events where id=r.id;select * into r from public.production_live_runs where id=r.id;end if;
   events:=rls_internal.production_merge_fixed_events(r.started_at,greatest(actual,r.started_at+interval '48 hours'),r.downtime_events,r.timezone);
   select coalesce(array_agg(coalesce(c.report_slot_at,rls_internal.production_nearest_report_slot(r.started_at,c.recorded_at,events,'{}'))),'{}') into used from public.production_checkpoints c where c.run_id=r.id and c.deleted_at is null and c.recorded_at>r.started_at;
   slot:=rls_internal.production_nearest_report_slot(r.started_at,actual,events,used);
   insert into public.production_checkpoints(id,run_id,recorded_at,report_slot_at,quantity,created_by,performance,turns) values(gen_random_uuid(),r.id,actual,slot,(entry->>'quantity')::bigint,actor,'pending',case when not tt_written then tt_turns end);
   tt_written:=true;
   perform rls_internal.production_live_recalculate(r.id);
   results:=results||jsonb_build_array(jsonb_build_object('run_id',r.id,'item_id',r.item_id,'recorded_at',actual,'report_slot_at',slot));
  end loop;
  answer:=jsonb_build_object('saved',true,'id',request,'products',results);
 end if;
 insert into rls_internal.production_quick_requests(id,actor,payload,result) values(request,actor,p_data,answer);
 update public.catalog_updates set version=version+1 where id=1;
 return answer;
end $function$

;

CREATE OR REPLACE FUNCTION rls_internal.production_report_fixed_breaks(p_report jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare zone text:=coalesce(nullif(p_report->>'timezone',''),'America/Los_Angeles');a timestamp;b timestamp;x timestamp;y timestamp;e jsonb;events jsonb:='[]';merged jsonb; lr public.production_live_runs;run_id uuid;
begin
 if coalesce(p_report->>'start_time','')='' or coalesce(p_report->>'end_time','')='' or coalesce(p_report->>'production_date','')='' then return p_report;end if;
 a:=coalesce(nullif(p_report->>'start_calendar_date','')::date,(p_report->>'production_date')::date)+(p_report->>'start_time')::time;
 b:=a::date+(p_report->>'end_time')::time+case when coalesce((p_report->>'ends_next_day')::boolean,false) then interval '1 day' else interval '0' end;
 if b<=a or b-a>interval '24 hours' then raise exception 'pr_time_invalid';end if;
 run_id:=nullif(p_report->>'live_run_id','')::uuid;
 if run_id is null then select live_run_id into run_id from public.production_station_reports where id=nullif(p_report->>'id','')::uuid;end if;
 if run_id is not null then
  select * into lr from public.production_live_runs where id=run_id;
  if jsonb_array_length(lr.closed_intervals)>0 and ((a at time zone zone)<>date_trunc('minute',lr.started_at) or exists(select 1 from jsonb_array_elements(lr.closed_intervals) where (value->>'end_at')::timestamptz>=(b at time zone zone))) then raise exception 'pr_time_invalid';end if;
 end if;
 for e in select value from jsonb_array_elements(coalesce(p_report->'downtime_events','[]')) where value->>'type' is distinct from 'inactive' loop
  if e?'start_time' and e?'end_time' then
   x:=a::date+(e->>'start_time')::time;y:=a::date+(e->>'end_time')::time;
   if x<a then x:=x+interval '1 day';end if;if y<=x then y:=y+interval '1 day';end if;
   e:=e||jsonb_build_object('start_at',x at time zone zone,'end_at',y at time zone zone);
  end if;events:=events||jsonb_build_array(e);
 end loop;
 events:=events||rls_internal.production_inactive_events(coalesce(lr.closed_intervals,'[]'));
 merged:=rls_internal.production_merge_fixed_events(a at time zone zone,b at time zone zone,events,zone);
 select coalesce(jsonb_agg(entry.value||case when entry.value?'start_at' and entry.value?'end_at' then jsonb_build_object('start_time',to_char((entry.value->>'start_at')::timestamptz at time zone zone,'HH24:MI'),'end_time',to_char((entry.value->>'end_at')::timestamptz at time zone zone,'HH24:MI'),'minutes',extract(epoch from (entry.value->>'end_at')::timestamptz-(entry.value->>'start_at')::timestamptz)/60) else '{}'::jsonb end),'[]') into events from jsonb_array_elements(merged) as entry(value);
 return p_report||jsonb_build_object('downtime_events',events);
end $function$

;

CREATE OR REPLACE FUNCTION rls_internal.production_station_action_core(p_action text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare run uuid; result uuid; existing_draft uuid; lr public.production_live_runs;zone text;finish_at timestamptz;events jsonb;event jsonb;a timestamp;b timestamp;
begin
 if auth.uid() is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 if p_action in('save','submit') then
  if exists(select 1 from public.inventory_items where id=(p_data->>'item_id')::uuid and category='SEMI') then
   p_data:=p_data||jsonb_build_object('report_mode','production','full_boxes',0,'pallets',0,'pieces_per_box',0,'packaging_type',null,'packing_breakdown','[]'::jsonb);
  end if;
  run:=nullif(p_data->>'live_run_id','')::uuid;
  if run is null then select live_run_id into run from public.production_station_reports where id=(p_data->>'id')::uuid;end if;
  if run is not null then
   select * into lr from public.production_live_runs where id=run for update;
   if lr.id is null or lr.station_code is distinct from p_data->>'station_code' or lr.item_id is distinct from (p_data->>'item_id')::uuid or lr.deleted_at is not null then raise exception 'pr_invalid';end if;
   select id into existing_draft from public.production_station_reports where live_run_id=run and report_mode='production' and status='draft';
   if existing_draft is not null then p_data:=jsonb_set(p_data,'{id}',to_jsonb(existing_draft));end if;
   if p_action='submit' and p_data->>'report_mode'='production' and lr.closed_at is null then
    zone:=nullif(p_data->>'timezone','');
    if zone is null or not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'pr_time_invalid';end if;
    a:=coalesce(nullif(p_data->>'start_calendar_date','')::date,(p_data->>'production_date')::date)+(p_data->>'start_time')::time;
    b:=a::date+(p_data->>'end_time')::time+case when coalesce((p_data->>'ends_next_day')::boolean,false) then interval '1 day' else interval '0' end;
    if date_trunc('minute',a at time zone zone)<>date_trunc('minute',lr.started_at) then raise exception 'pr_time_invalid';end if;
    finish_at:=b at time zone zone;events:='[]'::jsonb;
    for event in select value from jsonb_array_elements(coalesce(p_data->'downtime_events','[]'::jsonb)) loop
     if not(event ? 'start_time' and event ? 'end_time') then events:=lr.downtime_events;exit;end if;
     a:=coalesce(nullif(p_data->>'start_calendar_date','')::date,(p_data->>'production_date')::date)+(event->>'start_time')::time;
     b:=coalesce(nullif(p_data->>'start_calendar_date','')::date,(p_data->>'production_date')::date)+(event->>'end_time')::time;
     if a < (lr.started_at at time zone zone) then a:=a+interval '1 day';end if;
     if b < (lr.started_at at time zone zone) then b:=b+interval '1 day';end if;
     events:=events||jsonb_build_array(jsonb_build_object('type',event->>'type','note',coalesce(event->>'note',''),'start_at',a at time zone zone,'end_at',b at time zone zone));
    end loop;
    perform rls_internal.production_live_action_progress_base('finish',jsonb_build_object('id',gen_random_uuid(),'run_id',run,'quantity',p_data->'machine_quantity','finished_at',finish_at,'downtime_events',events));
   end if;
  end if;
 end if;
 result:=rls_internal.production_station_action_supply_base(p_action,p_data);
 if p_action in('save','submit') then update public.production_station_reports set live_run_id=run,progress_draft=false where id=result;end if;
 return result;
end $function$

;

CREATE OR REPLACE FUNCTION rls_internal.production_daily_single(p_action text, p_data jsonb, p_session uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare draft public.production_station_reports;canonical_session uuid;actual_date date;start_clock time;end_clock time;result uuid;
begin
 if auth.uid() is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 if p_action in('save','submit') then
  select * into draft from public.production_station_reports where id=(p_data->>'id')::uuid;
  if draft.id is null and nullif(p_data->>'live_run_id','') is not null then select * into draft from public.production_station_reports where live_run_id=(p_data->>'live_run_id')::uuid and status='draft' and report_mode='production';end if;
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
 return result;
end $function$

;

CREATE OR REPLACE FUNCTION rls_internal.production_live_action_before_timed_reopen(p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; entry jsonb; lr public.production_live_runs; zone text; start_local timestamp; finish_local timestamp; elapsed numeric; unplanned numeric; planned numeric; breaks integer; events jsonb; uid uuid:=auth.uid(); reopen_at timestamptz;
begin
 if not (rls_internal.role_activity_access('production',case when p_action like 'target%' then 'targets' else 'partial' end) or (p_action in ('start','start_batch','finish','finish_batch','close','close_batch') and rls_internal.role_activity_access('production','shifts'))) then raise exception 'ra_denied';end if;
 if p_action='reopen' then
  if uid is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
  select station_code into zone from public.production_live_runs where id=(p_data->>'run_id')::uuid;
  if zone is null then raise exception 'pr_invalid';end if;
  perform pg_advisory_xact_lock(hashtextextended(zone,1));
  select * into lr from public.production_live_runs where id=(p_data->>'run_id')::uuid for update;
  if lr.deleted_at is not null or not (public.inventory_access('production',true) or lr.created_by=uid or exists(select 1 from public.global_department_memberships where user_id=uid and department='production' and active and role='lider')) then raise exception 'pr_forbidden';end if;
  if lr.closed_at is null then
   if exists(select 1 from jsonb_array_elements(lr.closed_intervals) where (value->>'start_at')::timestamptz=nullif(p_data->>'closed_at','')::timestamptz) then return jsonb_build_object('saved',true);end if;
   raise exception 'pl_reopen_changed';
  end if;
  if lr.closed_at is distinct from nullif(p_data->>'closed_at','')::timestamptz then raise exception 'pl_reopen_changed';end if;
  reopen_at:=greatest(lr.closed_at,date_trunc('minute',clock_timestamp()));
  if reopen_at>=lr.started_at+interval '24 hours' or reopen_at<lr.closed_at or jsonb_array_length(lr.closed_intervals)>=100 then raise exception 'pl_reopen_expired';end if;
  if exists(select 1 from public.production_station_reports where live_run_id=lr.id and status<>'draft') then raise exception 'pl_reopen_posted';end if;
  if exists(select 1 from public.production_live_runs x where x.station_code=lr.station_code and x.id<>lr.id and x.deleted_at is null and x.closed_at is null and (x.session_id<>lr.session_id or x.item_id=lr.item_id)) then raise exception 'pl_station_busy';end if;
  update public.production_live_runs set closed_at=null,closed_intervals=closed_intervals||jsonb_build_array(jsonb_build_object('start_at',lr.closed_at,'end_at',reopen_at,'reopened_by',uid)),updated_at=clock_timestamp(),updated_by=uid where id=lr.id;
  update public.production_station_reports set capture_group_id=id,progress_draft=true,updated_at=clock_timestamp() where live_run_id=lr.id and status='draft';
  perform rls_internal.production_live_recalculate(lr.id);
  return jsonb_build_object('saved',true,'reopened_at',reopen_at);
 end if;
 if p_action='finish_batch' then
  p_data:=jsonb_set(p_data,'{products}',coalesce((select jsonb_agg(e||jsonb_build_object('capture_group_id',coalesce(p_data->'products'->0->>'capture_group_id',p_data->'products'->0->>'id'))) from jsonb_array_elements(p_data->'products') e),'[]'::jsonb));
 end if;
 result:=rls_internal.production_live_action_progress_base(p_action,p_data);
 if p_action in ('finish','finish_batch') then
  for entry in select value from jsonb_array_elements(case when p_action='finish_batch' then p_data->'products' else jsonb_build_array(p_data) end) loop
   select * into lr from public.production_live_runs where id=(entry->>'run_id')::uuid;
   if lr.id is null or lr.closed_at is null then raise exception 'pr_invalid';end if;
   zone:=coalesce(nullif(entry->>'timezone',''),'UTC');
   if not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'pr_time_invalid';end if;
   start_local:=lr.started_at at time zone zone;finish_local:=lr.closed_at at time zone zone;
   elapsed:=extract(epoch from lr.closed_at-lr.started_at)/60;
   select coalesce(jsonb_agg(e||jsonb_build_object('type',e->>'type','note',coalesce(e->>'note',''),'start_time',to_char((e->>'start_at')::timestamptz at time zone zone,'HH24:MI'),'end_time',to_char((e->>'end_at')::timestamptz at time zone zone,'HH24:MI'),'minutes',extract(epoch from (e->>'end_at')::timestamptz-(e->>'start_at')::timestamptz)/60)),'[]'::jsonb),
    coalesce(sum(extract(epoch from (e->>'end_at')::timestamptz-(e->>'start_at')::timestamptz)/60) filter(where e->>'type' not in ('break','lunch')),0),
    coalesce(sum(extract(epoch from (e->>'end_at')::timestamptz-(e->>'start_at')::timestamptz)/60) filter(where e->>'type' in ('break','lunch')),0),
    count(*) filter(where e->>'type' in ('break','lunch'))
   into events,unplanned,planned,breaks from jsonb_array_elements(lr.downtime_events) e;
   insert into public.production_station_reports(id,live_run_id,capture_group_id,station_code,item_id,bom_id,production_date,start_calendar_date,start_time,end_time,ends_next_day,elapsed_minutes,machine_minutes,downtime_minutes,break_minutes,break_count,people,machine_quantity,scrap_quantity,rework_quantity,full_boxes,report_mode,downtime_events,status,created_by,progress_draft)
   values(gen_random_uuid(),lr.id,coalesce(nullif(entry->>'capture_group_id','')::uuid,(entry->>'id')::uuid),lr.station_code,lr.item_id,(select id from public.inventory_boms where finished_item_id=lr.item_id and active and not archived limit 1),start_local::date-case when start_local::time<time '04:00' then 1 else 0 end,start_local::date,start_local::time,finish_local::time,start_local::date<>finish_local::date,elapsed,greatest(0,elapsed-unplanned-planned),unplanned,planned,breaks,null,lr.latest_quantity,null,null,null,'production',events,'draft',auth.uid(),true)
   on conflict (live_run_id) where live_run_id is not null and report_mode='production' do update set capture_group_id=excluded.capture_group_id,production_date=excluded.production_date,start_calendar_date=excluded.start_calendar_date,end_time=excluded.end_time,ends_next_day=excluded.ends_next_day,elapsed_minutes=excluded.elapsed_minutes,machine_minutes=excluded.machine_minutes,downtime_minutes=excluded.downtime_minutes,break_minutes=excluded.break_minutes,break_count=excluded.break_count,machine_quantity=excluded.machine_quantity,downtime_events=excluded.downtime_events,progress_draft=true,updated_at=clock_timestamp() where production_station_reports.status='draft';
  end loop;
 end if;
 return result;
end $function$

;