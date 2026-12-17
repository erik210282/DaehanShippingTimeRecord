set local lock_timeout='3s';
alter table public.catalog_updates add column if not exists production_reference_version bigint not null default 0;
create or replace function rls_internal.production_reference_notify() returns trigger language plpgsql security definer set search_path to '' as $$
begin
 update public.catalog_updates set version=version+1, production_reference_version=production_reference_version+1 where id=1;
 return null;
end $$;
revoke all on function rls_internal.production_reference_notify() from public,anon,authenticated;
create trigger production_reference_changed after insert or update or delete on public.inventory_items for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.productos for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.inventory_workstations for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.inventory_boms for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.inventory_bom_lines for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.inventory_bom_packaging for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.inventory_bom_packaging_lines for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.operadores for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.global_department_memberships for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.global_system_admins for each statement execute function rls_internal.production_reference_notify();
create trigger production_reference_changed after insert or update or delete on public.global_role_access_profiles for each statement execute function rls_internal.production_reference_notify();
create index if not exists shipping_activity_created_order on public.actividades_realizadas ("createdAt");
create index if not exists shipping_activity_started_order on public.actividades_realizadas (hora_inicio desc);
create index if not exists shipping_pending_priority_created on public.tareas_pendientes (prioridad, "createdAt");
create index if not exists shipping_pause_activity_time on public.pausas_historial (actividad_id, "timestamp");
CREATE OR REPLACE FUNCTION rls_internal.production_supply_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare can_supervise boolean;
begin
 if auth.uid() is null or not public.inventory_access('production') then raise exception 'pr_forbidden';end if;
 can_supervise:=exists (select 1 from public.global_department_memberships m where m.user_id=auth.uid() and m.department='production' and m.role='supervisor' and m.active);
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
  select lr.*,(can_supervise and lr.closed_at is null and lr.started_at<clock_timestamp() and not exists(select 1 from public.production_station_reports done where done.live_run_id=lr.id and done.status<>'draft')) as can_force_finish,coalesce(sr.machine_quantity,0) as posted_quantity,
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
