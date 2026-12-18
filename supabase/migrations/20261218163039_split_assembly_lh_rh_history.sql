-- Split historical Highland trunk side production by the newly assigned output.
set local lock_timeout='10s';
lock table public.inventory_workstations, public.production_live_runs, public.production_station_reports, public.production_material_loads, public.production_material_baselines, public.production_material_usages, public.production_shift_starts, public.production_shift_schedule, public.production_parameter_checks, public.production_parameter_requests, public.production_downtime_entries in share row exclusive mode;
create temp table side_map on commit drop as
select w.code, (m->>'item_id')::uuid item_id, w.name, w.raw_material_ids
from public.inventory_workstations w cross join lateral jsonb_array_elements(w.materials) m
where w.code in ('N-ASY02','N-ASY03');
do $$begin
 if (select count(*) from side_map)<>2 or not exists(select 1 from side_map s join inventory_items i on i.id=s.item_id where s.code='N-ASY02' and i.part_number='1731036-20-H') or not exists(select 1 from side_map s join inventory_items i on i.id=s.item_id where s.code='N-ASY03' and i.part_number='1733842-20-H') then raise exception 'Unexpected LH/RH output catalog';end if;
end$$;
-- Only historical sessions, not the four current potentially duplicated active runs.
create temp table move_runs on commit drop as
select r.id,r.session_id,case when exists(select 1 from production_live_runs l where l.station_code='N-ASY02' and l.item_id=(select item_id from side_map where code='N-ASY02') and l.session_id=r.session_id) then r.id else r.session_id end new_session
from production_live_runs r join side_map m on m.item_id=r.item_id where r.station_code='N-ASY02' and m.code='N-ASY03' and r.closed_at is not null;
create temp table move_reports on commit drop as
select r.id,coalesce(m.new_session,r.machine_session_id) new_session,
case when exists(select 1 from production_station_reports l where l.station_code='N-ASY02' and l.item_id=(select item_id from side_map where code='N-ASY02') and l.capture_group_id=r.capture_group_id) then r.id else r.capture_group_id end new_group
from production_station_reports r join side_map s on s.item_id=r.item_id left join move_runs m on m.id=r.live_run_id where r.station_code='N-ASY02' and s.code='N-ASY03' and (r.live_run_id is null or m.id is not null);
create temp table before_runs on commit drop as select r.id,to_jsonb(r)-'station_code'-'session_id' as data from production_live_runs r join move_runs m using(id);
create temp table before_reports on commit drop as select r.id,to_jsonb(r)-'station_code'-'machine_session_id'-'capture_group_id' as data from production_station_reports r join move_reports m using(id);
create temp table before_loads on commit drop as select item_id,sum(quantity) total from production_material_loads where station_code in ('N-ASY02','N-ASY03') group by item_id;
create temp table before_usage on commit drop as select report_id,item_id,quantity from production_material_usages where station_code in ('N-ASY02','N-ASY03');
create temp table before_baseline on commit drop as select run_id,item_id,quantity from production_material_baselines where station_code in ('N-ASY02','N-ASY03');
alter table public.production_station_reports disable trigger production_report_inactive_totals;
update production_live_runs r set station_code='N-ASY03',session_id=m.new_session from move_runs m where r.id=m.id;
update production_station_reports r set station_code='N-ASY03',machine_session_id=m.new_session,capture_group_id=m.new_group from move_reports m where r.id=m.id;
alter table public.production_station_reports enable trigger production_report_inactive_totals;
update production_material_baselines b set station_code='N-ASY03' from move_runs r where b.run_id=r.id and b.station_code='N-ASY02';
update production_material_usages u set station_code='N-ASY03' from move_reports r where u.report_id=r.id and u.station_code='N-ASY02';
update production_material_loads l set station_code='N-ASY03' where l.station_code='N-ASY02' and l.item_id=any((select raw_material_ids from side_map where code='N-ASY03')::uuid[]) and not l.item_id=any((select raw_material_ids from side_map where code='N-ASY02')::uuid[]);
-- User confirmed equal allocation of the active shared 18,720-piece puddle lamp load.
create temp table shared_load on commit drop as select l.* from production_material_loads l join inventory_items i on i.id=l.item_id where l.station_code='N-ASY02' and i.part_number='WT02TS31003A' and l.deleted_at is null and l.quantity=18720;
do $$begin if (select count(*) from shared_load)<>1 then raise exception 'Shared load changed';end if;end$$;
update production_material_loads l set quantity=9360 from shared_load s where l.id=s.id;
insert into production_material_loads select (jsonb_populate_record(null::production_material_loads,to_jsonb(s)||jsonb_build_object('id',md5(s.id::text||':N-ASY03')::uuid,'station_code','N-ASY03','quantity',9360))).* from shared_load s;
-- Split station arrays without duplicating a shift or changing its schedule or product hours.
update production_shift_starts p set payload=jsonb_set(p.payload,'{stations}',(
 select jsonb_agg(case when side.code is null then st else st||jsonb_build_object('station_code',side.code,'item_ids',jsonb_build_array(side.item_id),'product_hours',case when st->'product_hours' ? side.item_id::text then jsonb_build_object(side.item_id::text,st->'product_hours'->side.item_id::text) else '{}'::jsonb end) end order by n,side.code)
 from jsonb_array_elements(p.payload->'stations') with ordinality as x(st,n)
 left join side_map side on st->>'station_code' in ('N-ASY02','N-ASY03') and st->'item_ids' ? side.item_id::text
)) where exists(select 1 from jsonb_array_elements(p.payload->'stations') st where st->>'station_code'='N-ASY02' and st->'item_ids' ? (select item_id::text from side_map where code='N-ASY03'));
update production_shift_schedule p set payload=jsonb_set(p.payload,'{stations}',(
 select jsonb_agg(case when side.code is null then st else st||jsonb_build_object('station_code',side.code,'item_ids',jsonb_build_array(side.item_id),'product_hours',case when st->'product_hours' ? side.item_id::text then jsonb_build_object(side.item_id::text,st->'product_hours'->side.item_id::text) else '{}'::jsonb end) end order by n,side.code)
 from jsonb_array_elements(p.payload->'stations') with ordinality as x(st,n)
 left join side_map side on st->>'station_code' in ('N-ASY02','N-ASY03') and st->'item_ids' ? side.item_id::text
)) where exists(select 1 from jsonb_array_elements(p.payload->'stations') st where st->>'station_code'='N-ASY02' and st->'item_ids' ? (select item_id::text from side_map where code='N-ASY03'));
-- Historical parameter readings were originally one combined capture for both products.
-- Represent the same readings on both stations, explicitly annotating the shared origin.
create temp table param_split on commit drop as select c.*,r.payload,r.created_by as req_created_by,r.created_at as req_created_at,r.version as req_version,r.updated_by as req_updated_by,r.updated_at as req_updated_at,r.deleted_by as req_deleted_by,r.deleted_at as req_deleted_at,md5(r.id::text||':N-ASY03')::uuid new_request,md5(c.id::text||':N-ASY03')::uuid new_check
from production_parameter_checks c join production_parameter_requests r on r.id=c.capture_group_id where c.station_code='N-ASY02' and c.products @> jsonb_build_array(jsonb_build_object('item_id',(select item_id from side_map where code='N-ASY03'))) and c.products @> jsonb_build_array(jsonb_build_object('item_id',(select item_id from side_map where code='N-ASY02')));
insert into production_parameter_requests(id,payload,created_by,created_at,version,updated_by,updated_at,deleted_by,deleted_at)
select p.new_request,p.payload||jsonb_build_object('id',p.new_request,'station_code','N-ASY03','item_ids',jsonb_build_array(s.item_id),'note',concat_ws(' | ',nullif(p.payload->>'note',''),'Historical shared LH/RH capture; original N-ASY02 / '||p.capture_group_id)),p.req_created_by,p.req_created_at,p.req_version,p.req_updated_by,p.req_updated_at,p.req_deleted_by,p.req_deleted_at from param_split p cross join side_map s where s.code='N-ASY03';
insert into production_parameter_checks
select (jsonb_populate_record(null::production_parameter_checks,to_jsonb(p)||jsonb_build_object('id',p.new_check,'capture_group_id',p.new_request,'station_code',s.code,'station_name',s.name,'item_id',s.item_id,'products',jsonb_build_array(prod),'part_number',prod->>'part_number','part_name',prod->>'part_name','note',concat_ws(' | ',nullif(p.note,''),'Historical shared LH/RH capture; original N-ASY02 / '||p.capture_group_id)))).*
from param_split p cross join side_map s cross join lateral jsonb_array_elements(p.products) prod where s.code='N-ASY03' and prod->>'item_id'=s.item_id::text;
update production_parameter_checks c set station_name=s.name,item_id=s.item_id,products=jsonb_build_array(prod),part_number=prod->>'part_number',part_name=prod->>'part_name',note=concat_ws(' | ',nullif(c.note,''),'Historical shared LH/RH capture; original N-ASY02 / '||c.capture_group_id)
from param_split p cross join side_map s cross join lateral jsonb_array_elements(p.products) prod where c.id=p.id and s.code='N-ASY02' and prod->>'item_id'=s.item_id::text;
update production_parameter_requests r set payload=r.payload||jsonb_build_object('item_ids',jsonb_build_array(s.item_id),'note',concat_ws(' | ',nullif(r.payload->>'note',''),'Historical shared LH/RH capture; original N-ASY02 / '||r.id)) from param_split p cross join side_map s where r.id=p.capture_group_id and s.code='N-ASY02';
-- Verify unchanged row payloads and material quantities.
do $$begin
 if exists(select 1 from before_runs b join production_live_runs r using(id) where b.data is distinct from to_jsonb(r)-'station_code'-'session_id') or exists(select 1 from before_reports b join production_station_reports r using(id) where b.data is distinct from to_jsonb(r)-'station_code'-'machine_session_id'-'capture_group_id') then raise exception 'Historical run/report values changed';end if;
 if exists((select * from before_loads except select item_id,sum(quantity) from production_material_loads where station_code in ('N-ASY02','N-ASY03') group by item_id) union all (select item_id,sum(quantity) from production_material_loads where station_code in ('N-ASY02','N-ASY03') group by item_id except select * from before_loads)) then raise exception 'Load totals changed';end if;
 if exists(select * from before_usage except select report_id,item_id,quantity from production_material_usages where station_code in ('N-ASY02','N-ASY03')) or exists(select * from before_baseline except select run_id,item_id,quantity from production_material_baselines where station_code in ('N-ASY02','N-ASY03')) then raise exception 'Usage/baseline quantities changed';end if;
 if exists(select 1 from production_live_runs r join side_map s on s.item_id=r.item_id where r.station_code in ('N-ASY02','N-ASY03') and r.closed_at is not null and r.station_code<>s.code) or exists(select 1 from production_station_reports r join move_reports m using(id) where r.station_code<>'N-ASY03') then raise exception 'Historical mapping incomplete';end if;
end$$;
