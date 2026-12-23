-- A daily report posts unpacked finished-item remainders to WIP.
-- Keep this separate from packed FG and packing classification discrepancies.
CREATE OR REPLACE FUNCTION rls_internal.inventory_fg_packing_balance()
 RETURNS TABLE(item_id uuid, returnable numeric, expendable numeric, unpacked numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null or not public.inventory_access() then raise exception 'ra_denied'; end if;
 return query
 with incoming as (select s.item_id,sum(s.pieces) filter(where s.packing_type='returnable') ret,sum(s.pieces) filter(where s.packing_type='expendable') exp from rls_internal.inventory_fg_pack_sources(null) s group by s.item_id),
 outgoing as (select s.item_id,sum(s.pieces) filter(where s.packing_type='returnable') ret,sum(s.pieces) filter(where s.packing_type='expendable') exp from rls_internal.inventory_fg_pack_shipped(null) s group by s.item_id)
 select i.id,coalesce(a.ret,0)-coalesce(o.ret,0),coalesce(a.exp,0)-coalesce(o.exp,0),
 coalesce(b.quantity,0)
 from public.inventory_items i left join incoming a on a.item_id=i.id left join outgoing o on o.item_id=i.id left join public.inventory_balances b on b.item_id=i.id and b.area='WIP'
 where i.category='FG';
end $function$
;
