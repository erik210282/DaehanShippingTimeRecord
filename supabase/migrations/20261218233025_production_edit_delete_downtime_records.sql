create or replace function rls_internal.production_downtime_matches(e jsonb, p jsonb) returns boolean language sql immutable set search_path='' as $$
select not coalesce((e->>'automatic')::boolean,false) and e->>'type' is distinct from 'inactive' and
case when nullif(p->>'entry_id','') is not null then e->>'entry_id'=p->>'entry_id'
else e->>'entry_id' is null and (e->>'start_at')::timestamptz=(p->>'old_start')::timestamptz and (e->>'end_at')::timestamptz=(p->>'old_end')::timestamptz and coalesce(e->>'code_id',e->>'code',e->>'type')=p->>'old_code' and coalesce(e->>'note','')=coalesce(p->>'old_note','') and coalesce((e->>'planned')::boolean,false)=coalesce((p->>'old_planned')::boolean,false) end
$$;
create or replace function rls_internal.production_change_downtime(p_action text,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); station text:=p->>'station_code'; entry public.production_downtime_entries; entry_id uuid:=nullif(p->>'entry_id','')::uuid; selected uuid[]; code public.production_downtime_codes; a timestamptz; b timestamptz; ev jsonb; remaining jsonb; run public.production_live_runs; report public.production_station_reports; count_changed integer:=0; mins numeric; breaks numeric; nbreaks integer; reason text; zone text; report_start timestamptz; report_end timestamptz;
begin
 if actor is null or not public.inventory_access('production') or not (public.inventory_access('production',true) or exists(select 1 from public.global_department_memberships m where m.user_id=actor and m.department='production' and m.active and m.role='lider')) or not (rls_internal.role_activity_access('production','partial') or rls_internal.role_activity_access('production','dashboard')) then raise exception 'pr_forbidden';end if;
 if p_action not in ('downtime_edit','downtime_delete') or station is null then raise exception 'pr_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended(station,1));
 if entry_id is not null then
  select * into entry from public.production_downtime_entries d where d.id=entry_id and d.station_code=station for update;
  if entry.id is null or entry.start_at is distinct from (p->>'old_start')::timestamptz or entry.end_at is distinct from (p->>'old_end')::timestamptz or entry.notes is distinct from coalesce(p->>'old_note','') then raise exception 'pr_locked';end if;
  selected:=entry.item_ids;
 else
  select array_agg(distinct value::uuid) into selected from jsonb_array_elements_text(p->'item_ids');
  if coalesce(cardinality(selected),0)=0 then raise exception 'pr_invalid';end if;
 end if;
 if p_action='downtime_edit' then
  a:=(p->>'start_at')::timestamptz;b:=(p->>'end_at')::timestamptz;
  if a is null or b is null or b<=a or b-a>interval '24 hours' or b>clock_timestamp() then raise exception 'pr_downtime_schedule_invalid';end if;
  select * into code from public.production_downtime_codes c where c.id=(p->>'code_id')::uuid and c.active and c.fixed_type is null;
  if code.id is null then raise exception 'dt_invalid';end if;
  if exists(select 1 from public.production_downtime_entries d where d.station_code=station and d.item_ids&&selected and d.id is distinct from entry_id and tstzrange(d.start_at,d.end_at,'[)')&&tstzrange(a,b,'[)')) then raise exception 'pr_downtime_overlap';end if;
  ev:=jsonb_build_object('code_id',code.id,'code',code.code,'code_name',code.name,'planned',code.planned,'type',case when code.planned then 'maintenance' else 'breakdown' end,'start_at',a,'end_at',b,'note',left(coalesce(p->>'notes',''),2000));
  if entry_id is not null then ev:=ev||jsonb_build_object('entry_id',entry_id,'source','standalone','affected_pieces',entry.affected_pieces);end if;
 end if;
 -- Lock and update all matching product runs (entry IDs can occur in several runs).
 for run in select * from public.production_live_runs r where r.station_code=station and r.item_id=any(selected) and r.deleted_at is null and exists(select 1 from jsonb_array_elements(r.downtime_events) e where rls_internal.production_downtime_matches(e,p)) order by r.id for update loop
  select coalesce(jsonb_agg(e),'[]') into remaining from jsonb_array_elements(run.downtime_events) e where not coalesce(rls_internal.production_downtime_matches(e,p),false);
  if p_action='downtime_edit' then
   if a<run.started_at or b>coalesce(run.closed_at,clock_timestamp()) then raise exception 'pr_downtime_schedule_invalid';end if;
   if exists(select 1 from jsonb_array_elements(remaining) e where not coalesce((e->>'automatic')::boolean,false) and e->>'type'<>'inactive' and e?'start_at' and e?'end_at' and tstzrange((e->>'start_at')::timestamptz,(e->>'end_at')::timestamptz,'[)')&&tstzrange(a,b,'[)')) then raise exception 'pr_downtime_overlap';end if;
   remaining:=remaining||jsonb_build_array(ev);
  end if;
  update public.production_live_runs set downtime_events=remaining,updated_by=actor,updated_at=now() where id=run.id;
  perform rls_internal.production_live_recalculate(run.id);count_changed:=count_changed+1;
 end loop;
 -- Keep captured daily reports synchronized, but don't bypass posted inventory review.
 for report in select * from public.production_station_reports r where r.station_code=station and r.item_id=any(selected) and exists(select 1 from jsonb_array_elements(coalesce(r.downtime_events,'[]')) e where rls_internal.production_downtime_matches(e,p)) order by r.id for update loop
  if report.status='posted' then raise exception 'pr_locked';end if;
  select coalesce(jsonb_agg(e),'[]') into remaining from jsonb_array_elements(report.downtime_events) e where not coalesce(rls_internal.production_downtime_matches(e,p),false);
  zone:=coalesce((select r.timezone from public.production_live_runs r where r.id=report.live_run_id),'America/Los_Angeles');
  report_start:=(coalesce(report.start_calendar_date,report.production_date)+report.start_time) at time zone zone;
  report_end:=(coalesce(report.start_calendar_date,report.production_date)+report.end_time+case when report.ends_next_day then interval '1 day' else interval '0' end) at time zone zone;
  if p_action='downtime_edit' then
   if a<report_start or b>report_end then raise exception 'pr_downtime_schedule_invalid';end if;
   if exists(select 1 from jsonb_array_elements(remaining) e where not coalesce((e->>'automatic')::boolean,false) and e->>'type'<>'inactive' and e?'start_at' and e?'end_at' and tstzrange((e->>'start_at')::timestamptz,(e->>'end_at')::timestamptz,'[)')&&tstzrange(a,b,'[)')) then raise exception 'pr_downtime_overlap';end if;
   remaining:=remaining||jsonb_build_array(ev);
  end if;
  remaining:=rls_internal.production_merge_fixed_events(report_start,report_end,remaining,zone);
  select coalesce(jsonb_agg(e||case when e?'start_at' and e?'end_at' then jsonb_build_object('start_time',to_char((e->>'start_at')::timestamptz at time zone zone,'HH24:MI'),'end_time',to_char((e->>'end_at')::timestamptz at time zone zone,'HH24:MI'),'minutes',extract(epoch from ((e->>'end_at')::timestamptz-(e->>'start_at')::timestamptz))/60) else '{}'::jsonb end),'[]') into remaining from jsonb_array_elements(remaining)e;
  select coalesce(sum((e->>'minutes')::numeric),0),coalesce(sum((e->>'minutes')::numeric) filter(where e->>'type' in ('break','lunch')),0),count(*) filter(where e->>'type' in ('break','lunch')),coalesce(string_agg(e->>'type'||case when coalesce(e->>'note','')<>'' then ': '||(e->>'note') else '' end,'; ') filter(where e->>'type' not in ('break','lunch')),'') into mins,breaks,nbreaks,reason from jsonb_array_elements(remaining)e;
  if mins>report.elapsed_minutes then raise exception 'pr_time_invalid';end if;
  update public.production_station_reports set downtime_events=remaining,machine_minutes=elapsed_minutes-mins,downtime_minutes=mins-breaks,break_minutes=breaks,break_count=nbreaks,downtime_reason=reason,updated_at=now() where id=report.id;count_changed:=count_changed+1;
 end loop;
 if entry_id is not null then
  if p_action='downtime_delete' then delete from public.production_downtime_entries where id=entry_id;
  else update public.production_downtime_entries set code_id=code.id,code=code.code,description=code.name,planned=code.planned,start_at=a,end_at=b,notes=left(coalesce(p->>'notes',''),2000) where id=entry_id;end if;
 elsif count_changed=0 then raise exception 'pr_locked';end if;
 return jsonb_build_object('saved',true);
end $$;
revoke all on function rls_internal.production_downtime_matches(jsonb,jsonb) from public,anon,authenticated;
revoke all on function rls_internal.production_change_downtime(text,jsonb) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION rls_internal.production_live_action(p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); request uuid; products jsonb; entry jsonb; ids uuid[];
 moment timestamptz; actual timestamptz; r public.production_live_runs; manager boolean;
 audit rls_internal.production_lifecycle_actions; scheduled rls_internal.production_reopen_requests;
 answer jsonb; outcomes jsonb:='[]'; station text; session uuid; reason text;
 gap jsonb; previous_end timestamptz; previous_qty bigint; group_id uuid; group_key text; groups jsonb:='{}'; restore boolean;
begin
 if p_action in ('downtime_edit','downtime_delete') then return rls_internal.production_change_downtime(p_action,p_data);end if;
 if p_action not in('reopen','reopen_batch','force_finish','force_finish_batch','cancel_reopen') then
  return rls_internal.production_live_action_before_timed_reopen(p_action,p_data);
 end if;
 if uid is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 manager:=rls_internal.production_lifecycle_manager();
 request:=coalesce(nullif(p_data->>'id','')::uuid,gen_random_uuid());
 perform pg_advisory_xact_lock(hashtextextended('production-lifecycle:'||request::text,0));
 select * into audit from rls_internal.production_lifecycle_actions where id=request;
 if audit.id is not null then
  if audit.actor<>uid or audit.action<>p_action or audit.payload is distinct from p_data then raise exception 'pr_invalid';end if;
  return audit.result;
 end if;
 if p_action='cancel_reopen' then
  select * into scheduled from rls_internal.production_reopen_requests where id=(p_data->>'schedule_id')::uuid for update;
  if scheduled.id is null or (not manager and scheduled.actor<>uid) then raise exception 'pr_forbidden';end if;
  if scheduled.status not in('scheduled','failed','cancelled') then raise exception 'pl_reopen_changed';end if;
  update rls_internal.production_reopen_requests set status='cancelled',updated_at=clock_timestamp() where id=scheduled.id;
  update public.catalog_updates set version=version+1 where id=1;
  answer:=jsonb_build_object('saved',true,'status','cancelled');
 else
  products:=case when p_action in('reopen_batch','force_finish_batch') then p_data->'products'
   else jsonb_build_array(jsonb_build_object('run_id',p_data->'run_id','closed_at',p_data->'closed_at')) end;
  if jsonb_typeof(products) is distinct from 'array' then raise exception 'pr_invalid';end if;
  if jsonb_array_length(products)=0 or (p_action='reopen_batch' and jsonb_array_length(products)>30)
   or (select count(distinct value->>'run_id') from jsonb_array_elements(products))<>jsonb_array_length(products) then raise exception 'pr_invalid';end if;
  select array_agg((value->>'run_id')::uuid order by value->>'run_id') into ids from jsonb_array_elements(products);
  if p_action in('reopen','reopen_batch') then
   moment:=coalesce(nullif(p_data->>'reopened_at','')::timestamptz,date_trunc('minute',clock_timestamp()));
   for entry in select value from jsonb_array_elements(products) order by value->>'run_id' loop
    select * into r from public.production_live_runs where id=(entry->>'run_id')::uuid for update;
    if r.id is null or r.deleted_at is not null or (not manager and r.created_by<>uid) then raise exception 'pr_forbidden';end if;
    -- Installed clients without a request ID can safely retry their original single-product reopen.
    if r.closed_at is null and p_action='reopen' and not(p_data?'id') and exists(select 1 from jsonb_array_elements(r.closed_intervals) where (value->>'start_at')::timestamptz=nullif(entry->>'closed_at','')::timestamptz) then return jsonb_build_object('saved',true);end if;
    if r.closed_at is null or r.closed_at is distinct from nullif(entry->>'closed_at','')::timestamptz then raise exception 'pl_reopen_changed';end if;
    if station is null then station:=r.station_code;session:=r.session_id;
    elsif station<>r.station_code or session is distinct from r.session_id then raise exception 'pr_invalid';end if;
    if moment<date_trunc('minute',r.closed_at) then raise exception 'pl_reopen_time_invalid';end if;
    moment:=greatest(moment,r.closed_at);
    if moment>=r.started_at+interval '24 hours' or clock_timestamp()>=r.started_at+interval '24 hours' then raise exception 'pl_reopen_expired';end if;
    if exists(select 1 from public.production_station_reports where live_run_id=r.id and status<>'draft') then raise exception 'pl_reopen_posted';end if;
   end loop;
   if exists(select 1 from rls_internal.production_reopen_requests where status='scheduled' and run_ids&&ids) then raise exception 'pl_reopen_already_scheduled';end if;
   if moment>clock_timestamp() then
    insert into rls_internal.production_reopen_requests(id,actor,scheduled_at,run_ids,products,status) values(request,uid,moment,ids,products,'scheduled');
    update public.catalog_updates set version=version+1 where id=1;
    answer:=jsonb_build_object('saved',true,'status','scheduled','request_id',request,'reopened_at',moment);
   else
    actual:=rls_internal.production_apply_reopen(products,moment,uid);
    answer:=jsonb_build_object('saved',true,'status','started','reopened_at',actual);
   end if;
  else
   if not (public.inventory_access('production') and exists (select 1 from public.global_department_memberships m where m.user_id=auth.uid() and m.department='production' and m.role='supervisor' and m.active)) then raise exception 'pr_forbidden';end if;
   reason:=btrim(coalesce(p_data->>'reason',''));if length(reason)>2000 then raise exception 'pl_force_reason_required';end if;
   -- Lock/authorize all rows before changing any of them.
   for entry in select value from jsonb_array_elements(products) order by value->>'run_id' loop
    select * into r from public.production_live_runs where id=(entry->>'run_id')::uuid for update;
    if r.id is null or r.deleted_at is not null then raise exception 'pr_forbidden';end if;
    if r.closed_at is not null then raise exception 'pl_run_closed';end if;
    if r.started_at>=clock_timestamp() then raise exception 'pl_finish_invalid';end if;
    if exists(select 1 from public.production_station_reports where live_run_id=r.id and status<>'draft') then raise exception 'pl_reopen_posted';end if;
   end loop;
   for entry in select value from jsonb_array_elements(products) order by value->>'run_id' loop
    select * into r from public.production_live_runs where id=(entry->>'run_id')::uuid;
    -- Each station session keeps its own group of editable daily reports.
    group_key:=jsonb_build_array(r.station_code,r.session_id)::text;
    if not (groups ? group_key) then
     groups:=groups||jsonb_build_object(group_key,gen_random_uuid());
    end if;
    group_id:=(groups->>group_key)::uuid;
    gap:=r.closed_intervals->(jsonb_array_length(r.closed_intervals)-1);previous_end:=(gap->>'start_at')::timestamptz;
    select quantity into previous_qty from public.production_checkpoints where run_id=r.id and deleted_at is null and recorded_at=previous_end order by id desc limit 1;
    restore:=previous_qty is not null and r.latest_quantity=previous_qty and not exists(select 1 from public.production_checkpoints where run_id=r.id and deleted_at is null and recorded_at>previous_end and quantity>previous_qty);
    if restore then
     moment:=previous_end;
     update public.production_live_runs set closed_intervals=closed_intervals-(jsonb_array_length(closed_intervals)-1) where id=r.id;
    else moment:=least(clock_timestamp(),r.started_at+interval '24 hours');end if;
    perform rls_internal.production_live_action_before_timed_reopen('finish',jsonb_build_object('id',gen_random_uuid(),'capture_group_id',group_id,'run_id',r.id,'quantity',r.latest_quantity,'finished_at',moment,'timezone',coalesce(nullif(p_data->>'timezone',''),r.timezone,'UTC')));
    outcomes:=outcomes||jsonb_build_array(jsonb_build_object('run_id',r.id,'quantity',r.latest_quantity,'finished_at',moment,'restored_previous_close',restore));
   end loop;
   answer:=jsonb_build_object('saved',true,'products',outcomes);
  end if;
 end if;
 insert into rls_internal.production_lifecycle_actions(id,actor,action,payload,result) values(request,uid,p_action,p_data,answer);
 return answer;
end $function$
;
