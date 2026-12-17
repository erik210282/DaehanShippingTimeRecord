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
 where r.status in ('submitted','posted') and r.rework_quantity>0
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
