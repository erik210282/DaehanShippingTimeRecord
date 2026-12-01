alter table public.production_checkpoints add column report_slot_at timestamptz;
create index production_checkpoint_actor_station on public.production_checkpoints(created_by,recorded_at desc) where deleted_at is null;
create table rls_internal.production_quick_requests(id uuid primary key,actor uuid not null,payload jsonb not null,result jsonb not null,created_at timestamptz not null default clock_timestamp());
revoke all on rls_internal.production_quick_requests from public,anon,authenticated;
create table public.production_downtime_entries(
 id uuid primary key,station_code text not null references public.inventory_workstations(code),item_ids uuid[] not null,
 code_id uuid not null,code text not null,description text not null,planned boolean not null,
 start_at timestamptz not null,end_at timestamptz not null,affected_pieces bigint,notes text not null default '',
 created_by uuid not null,created_at timestamptz not null default clock_timestamp(),
 check(end_at>start_at),check(affected_pieces>=0)
);
alter table public.production_downtime_entries enable row level security;
create policy production_downtime_read on public.production_downtime_entries for select to authenticated using((select public.inventory_access('production')));
revoke all on public.production_downtime_entries from public,anon,authenticated;
grant select on public.production_downtime_entries to authenticated;
create index production_downtime_station_time on public.production_downtime_entries(station_code,start_at,end_at);

create function rls_internal.production_preferred_stations() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('station_code',station_code,'last_at',last_at) order by last_at desc,station_code),'[]') from(
 select station_code,max(at) last_at from(
  select r.station_code,c.submitted_at at from public.production_checkpoints c join public.production_live_runs r on r.id=c.run_id where c.created_by=auth.uid() and c.deleted_at is null and r.deleted_at is null
  union all select station_code,created_at from public.production_station_reports where created_by=auth.uid()
  union all select station_code,created_at from public.production_material_loads where created_by=auth.uid() and deleted_at is null
  union all select station_code,created_at from public.production_parameter_checks where leader_id=auth.uid()
  union all select station_code,created_at from public.production_downtime_entries where created_by=auth.uid()
 ) visits group by station_code) ranked;
$$;
create function rls_internal.production_quick_products(p_station text) returns jsonb language sql stable set search_path='' as $$
 with running as(select r.item_id,r.id run_id from public.production_live_runs r where r.station_code=p_station and r.closed_at is null and r.deleted_at is null),
 configured as(select distinct i.id item_id,null::uuid run_id from public.inventory_workstations w cross join lateral jsonb_array_elements(w.materials) m join public.inventory_items i on
 case when jsonb_typeof(m->'item_ids')='array' then m->'item_ids' ? i.id::text when nullif(m->>'item_id','') is not null then m->>'item_id'=i.id::text else upper(btrim(coalesce(nullif(m->>'client_part_number',''),m->>'erp_material')))=upper(btrim(i.part_number)) end
 where w.code=p_station and i.active and i.category in('FG','SEMI') and not exists(select 1 from running))
 select coalesce(jsonb_agg(jsonb_build_object('item_id',x.item_id,'run_id',x.run_id,'part_number',i.part_number,'name',coalesce(i.part_name,i.description)) order by i.part_number),'[]') from(select * from running union all select * from configured)x join public.inventory_items i on i.id=x.item_id;
$$;
create function rls_internal.production_quick_context(p_station text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not rls_internal.role_activity_access('production','partial') then raise exception 'pr_forbidden';end if;
 if not exists(select 1 from public.inventory_workstations where code=p_station and active) then raise exception 'pr_station_required';end if;
 return jsonb_build_object('products',rls_internal.production_quick_products(p_station));
end $$;

-- Keep the true capture timestamp separate from the reporting cut assigned to the table.
create function rls_internal.production_nearest_report_slot(p_start timestamptz,p_at timestamptz,p_events jsonb,p_used timestamptz[]) returns timestamptz language plpgsql immutable set search_path='' as $$
declare previous timestamptz:=p_start; candidate timestamptz; answer timestamptz; distance numeric; best numeric; e jsonb; i integer;
begin
 for i in 1..greatest(24,least(10000,ceil(extract(epoch from(p_at-p_start))/7200)::integer+24)) loop
  candidate:=previous+interval '2 hours';
  for e in select value from jsonb_array_elements(coalesce(p_events,'[]')) where value->>'type' in('lunch','inactive') order by (value->>'start_at')::timestamptz loop
   if (e->>'start_at')::timestamptz>=previous and (e->>'start_at')::timestamptz<candidate then candidate:=candidate+((e->>'end_at')::timestamptz-greatest((e->>'start_at')::timestamptz,previous));end if;
  end loop;
  if not(candidate=any(coalesce(p_used,'{}'))) and (coalesce(cardinality(p_used),0)=0 or candidate>(select max(v) from unnest(p_used)v)) then
   distance:=abs(extract(epoch from(candidate-p_at)));
   if best is null or distance<best then best:=distance;answer:=candidate;end if;
  end if;
  previous:=candidate;
 end loop;
 return answer;
end $$;

create function rls_internal.production_quick_save(p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare actor uuid:=auth.uid();request uuid:=(p_data->>'id')::uuid;action text:=p_data->>'action';station text:=p_data->>'station_code';zone text:=coalesce(nullif(p_data->>'timezone',''),'America/Los_Angeles');
 actual timestamptz:=clock_timestamp();local_now timestamp;start_at timestamptz;end_at timestamptz;anchor timestamptz;hours integer:=8;session uuid;products jsonb;product jsonb;entry jsonb;target public.production_targets;r public.production_live_runs;code public.production_downtime_codes;cached rls_internal.production_quick_requests;
 used timestamptz[];slot timestamptz;events jsonb;event jsonb;selected uuid[];output_ids uuid[];answer jsonb;results jsonb:='[]';pieces bigint;duration numeric;run_id uuid;
begin
 if actor is null or not public.inventory_access('production') or not rls_internal.role_activity_access('production','partial') then raise exception 'pr_forbidden';end if;
 if action='progress' and (not exists(select 1 from public.global_department_memberships where user_id=actor and department='production' and active and role='lider') or public.inventory_access('production',true)) then raise exception 'pr_forbidden';end if;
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
  if jsonb_typeof(p_data->'products') is distinct from 'array' or jsonb_array_length(p_data->'products')<>cardinality(output_ids) then raise exception 'qp_changed';end if;
  if (select count(distinct value->>'item_id') from jsonb_array_elements(p_data->'products'))<>cardinality(output_ids) then raise exception 'qp_changed';end if;
  if exists(select 1 from jsonb_array_elements(p_data->'products') p where not (p->>'item_id')::uuid=any(output_ids) or coalesce(p->>'quantity','')!~'^[0-9]{1,12}$') then raise exception 'pl_quantity_invalid';end if;
  select session_id,started_at,shift_hours into session,anchor,hours from public.production_live_runs where station_code=station and closed_at is null and deleted_at is null order by started_at limit 1;
  if session is null then
   session:=gen_random_uuid();
   select coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at),coalesce((s.payload->>'shift_hours')::integer,8) into anchor,hours from public.production_shift_schedule s cross join lateral jsonb_array_elements(s.payload->'stations') st where s.status in('scheduled','failed') and st->>'station_code'=station and coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at)<=actual and coalesce(nullif(st->>'started_at','')::timestamptz,s.started_at)>actual-interval '24 hours' order by s.started_at desc limit 1;
   if anchor is null then
    hours:=8;anchor:=(local_now::date+case when local_now::time>='18:00'::time then time '18:00' when local_now::time>='06:00'::time then time '06:00' else time '18:00' end) at time zone zone;
    if anchor>actual then anchor:=((local_now::date-1)+time '18:00') at time zone zone;end if;
   end if;
   select least(anchor,coalesce(min(d.start_at),anchor)) into anchor from public.production_downtime_entries d where d.station_code=station and d.item_ids&&output_ids and d.start_at>actual-interval '24 hours' and d.end_at<=actual and d.start_at>=coalesce((select max(closed_at) from public.production_live_runs where station_code=station and deleted_at is null),actual-interval '24 hours');
   select greatest(anchor,coalesce(max(closed_at),anchor)) into anchor from public.production_live_runs where station_code=station and deleted_at is null;
   anchor:=least(anchor,actual-interval '1 millisecond');
  end if;
  for product in select value from jsonb_array_elements(products) order by value->>'item_id' loop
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
   insert into public.production_checkpoints(id,run_id,recorded_at,report_slot_at,quantity,created_by,performance) values(gen_random_uuid(),r.id,actual,slot,(entry->>'quantity')::bigint,actor,'pending');
   perform rls_internal.production_live_recalculate(r.id);
   results:=results||jsonb_build_array(jsonb_build_object('run_id',r.id,'item_id',r.item_id,'recorded_at',actual,'report_slot_at',slot));
  end loop;
  answer:=jsonb_build_object('saved',true,'id',request,'products',results);
 end if;
 insert into rls_internal.production_quick_requests(id,actor,payload,result) values(request,actor,p_data,answer);
 update public.catalog_updates set version=version+1 where id=1;
 return answer;
end $$;
create function public.production_quick_context(p_station text) returns jsonb language sql set search_path='' as $$select rls_internal.production_quick_context($1);$$;
create function public.production_quick_save(p_data jsonb) returns jsonb language sql set search_path='' as $$select rls_internal.production_quick_save($1);$$;
revoke all on function rls_internal.production_preferred_stations(),rls_internal.production_quick_products(text),rls_internal.production_nearest_report_slot(timestamptz,timestamptz,jsonb,timestamptz[]) from public,anon,authenticated;
revoke all on function public.production_quick_context(text),public.production_quick_save(jsonb),rls_internal.production_quick_context(text),rls_internal.production_quick_save(jsonb) from public,anon;
grant execute on function public.production_quick_context(text),public.production_quick_save(jsonb),rls_internal.production_quick_context(text),rls_internal.production_quick_save(jsonb) to authenticated;
CREATE OR REPLACE FUNCTION rls_internal.production_supply_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 return jsonb_build_object('preferred_stations',rls_internal.production_preferred_stations(),'schedules',coalesce((select jsonb_agg(to_jsonb(s) order by s.started_at) from public.production_shift_schedule s where s.status in ('scheduled','failed') and s.started_at>=now()-interval '7 days'),'[]'::jsonb),
 'station_materials',coalesce((select jsonb_agg(jsonb_build_object('station_code',w.code,'item_id',m.item_id)) from public.inventory_workstations w cross join lateral rls_internal.production_station_raw_ids(w.code) m where w.active),'[]'::jsonb),
 'materials',coalesce((select jsonb_agg(to_jsonb(m)) from (
  select l.station_code,l.item_id,sum(case when l.deleted_at is null then l.quantity else 0 end) as loaded_quantity,coalesce(min(l.created_at) filter(where l.deleted_at is null),min(l.created_at)) as tracked_at,
  15::numeric as alert_minutes,
  coalesce((select sum(u.quantity) from public.production_material_usages u where u.station_code=l.station_code and u.item_id=l.item_id),0) as confirmed_consumption,
  0::numeric as confirmed_baseline
  from public.production_material_loads l group by l.station_code,l.item_id having bool_or(l.deleted_at is null) or exists(select 1 from public.production_material_usages u where u.station_code=l.station_code and u.item_id=l.item_id)
 ) m),'[]'::jsonb),
 'runs',coalesce((select jsonb_agg(to_jsonb(r)) from (
  select lr.*,((public.inventory_access('production') and exists (select 1 from public.global_department_memberships m where m.user_id=auth.uid() and m.department='production' and m.role='supervisor' and m.active)) and lr.closed_at is null and lr.started_at<clock_timestamp() and not exists(select 1 from public.production_station_reports done where done.live_run_id=lr.id and done.status<>'draft')) as can_force_finish,coalesce(sr.machine_quantity,0) as posted_quantity,
   coalesce((select jsonb_agg(jsonb_build_object('item_id',bl.ingredient_id,'per_unit',bl.quantity_per_unit*(1+bl.waste_rate))) from public.inventory_boms ib join public.inventory_bom_lines bl on bl.bom_id=ib.id join public.inventory_items i on i.id=bl.ingredient_id and i.category in ('RAW','SEMI') where ib.finished_item_id=lr.item_id and ib.active and not ib.archived),'[]'::jsonb) as raw_recipe
  from public.production_live_runs lr left join public.production_station_reports sr on sr.live_run_id=lr.id and sr.status='posted' and sr.report_mode='production'
  where lr.deleted_at is null and (lr.closed_at is null or sr.id is null)
 ) r),'[]'::jsonb),
 'baselines',coalesce((select jsonb_agg(to_jsonb(b)) from public.production_material_baselines b),'[]'::jsonb),
 'wip',coalesce((select jsonb_agg(to_jsonb(w)) from (
  select sr.station_code,sr.item_id,sum(case when sr.report_mode='packing' then -sr.packed_quantity else sr.good_quantity-sr.packed_quantity end) quantity
  from public.production_station_reports sr where sr.status='posted' and not exists(select 1 from public.production_station_consumptions c where c.report_id=sr.id and c.source='repack') group by sr.station_code,sr.item_id
 ) w where w.quantity<>0),'[]'::jsonb),
 'loads',coalesce((select jsonb_agg(to_jsonb(l)) from (select ml.*,o.nombre as reporter_name from public.production_material_loads ml left join public.operadores o on o.uid=ml.created_by where ml.deleted_at is null order by ml.created_at desc) l),'[]'::jsonb)
 );
end $function$
;
