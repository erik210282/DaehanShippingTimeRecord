-- Finished goods quantities by actual reported packing; unknown stock remains unclassified.
create or replace function rls_internal.inventory_fg_pack_sources(p_item uuid default null)
returns table(item_id uuid, report_id uuid, production_date date, created_at timestamptz, ordinal bigint, packing_type text, pieces numeric)
language sql stable set search_path='' as $$
 select r.item_id,r.id,r.production_date,r.created_at,a.ordinal,
 coalesce(case lower(btrim(a.row->>'box_name'))
  when 'returnable' then 'returnable' when 'retornable' then 'returnable'
  when 'expendable' then 'expendable' when 'desechable' then 'expendable' end,
  (select min(m.packing_type) from public.inventory_bom_packaging_lines l join public.inventory_items m on m.id=l.ingredient_id
    where l.bom_id=r.bom_id and l.packaging_type=a.row->>'packaging_type' and m.packing_type in ('returnable','expendable')
    having count(distinct m.packing_type)=1)),
 (a.row->>'full_boxes')::numeric*(a.row->>'pieces_per_box')::numeric
 from public.production_station_reports r join public.inventory_items i on i.id=r.item_id and i.category='FG'
 cross join lateral jsonb_array_elements(case when jsonb_array_length(coalesce(r.packing_breakdown,'[]'::jsonb))>0 then r.packing_breakdown
 else jsonb_build_array(jsonb_build_object('box_name',r.packing_box_name,'packaging_type',r.packaging_type,'full_boxes',r.full_boxes,'pieces_per_box',r.pieces_per_box)) end) with ordinality a(row,ordinal)
 where r.status='posted' and (p_item is null or r.item_id=p_item)
 and (a.row->>'full_boxes')::numeric>0 and (a.row->>'pieces_per_box')::numeric>0
$$;
create or replace function rls_internal.inventory_fg_pack_shipped(p_item uuid default null)
returns table(item_id uuid,packing_type text,pieces numeric)
language sql stable set search_path='' as $$
 select d.item_id,a->>'packing_type',sum((a->>'boxes')::numeric*(a->>'pieces_per_box')::numeric)
 from public.inventory_dispatch_lines d cross join lateral jsonb_array_elements(coalesce(d.packing_allocations,'[]'::jsonb)) a
 where (p_item is null or d.item_id=p_item) and a->>'packing_type' in ('returnable','expendable')
 group by d.item_id,a->>'packing_type'
$$;
create or replace function rls_internal.inventory_fg_fifo_snapshot(p_item uuid,p_allocations jsonb,p_date date)
returns jsonb language plpgsql set search_path='' as $$
declare a jsonb; k text; need numeric; prior numeric; used numeric; matched numeric; allocations jsonb:='[]'; matches jsonb;
begin
 for a in select value from jsonb_array_elements(p_allocations) loop
  k:=a->>'packing_type';
  if k in ('returnable','expendable') then
   need:=(a->>'boxes')::numeric*(a->>'pieces_per_box')::numeric;
   select coalesce(sum(s.pieces),0) into prior from rls_internal.inventory_fg_pack_shipped(p_item) s where s.packing_type=k;
   select coalesce(sum((x->>'boxes')::numeric*(x->>'pieces_per_box')::numeric),0) into used from jsonb_array_elements(allocations) x where x->>'packing_type'=k;
   prior:=prior+used;
   with lots as (
    select s.*,sum(s.pieces) over(order by s.production_date,s.created_at,s.report_id,s.ordinal rows between unbounded preceding and current row) ending
    from rls_internal.inventory_fg_pack_sources(p_item) s where s.packing_type=k and s.production_date<=p_date
   ), portions as (
    select *,greatest(0,least(ending,prior+need)-greatest(ending-pieces,prior)) taken from lots
   )
   select coalesce(jsonb_agg(jsonb_build_object('report_id',report_id,'production_date',production_date,'packing_row',ordinal,'pieces',taken) order by production_date,created_at,report_id,ordinal) filter(where taken>0),'[]'::jsonb),coalesce(sum(taken),0)
   into matches,matched from portions;
   a:=a||jsonb_build_object('fifo',matches,'fifo_unmatched_pieces',need-matched);
  end if;
  allocations:=allocations||jsonb_build_array(a);
 end loop;
 return allocations;
end $$;
create or replace function rls_internal.inventory_fg_packing_balance()
returns table(item_id uuid,returnable numeric,expendable numeric,unpacked numeric)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.inventory_access() then raise exception 'ra_denied'; end if;
 return query
 with incoming as (select s.item_id,sum(s.pieces) filter(where s.packing_type='returnable') ret,sum(s.pieces) filter(where s.packing_type='expendable') exp from rls_internal.inventory_fg_pack_sources(null) s group by s.item_id),
 outgoing as (select s.item_id,sum(s.pieces) filter(where s.packing_type='returnable') ret,sum(s.pieces) filter(where s.packing_type='expendable') exp from rls_internal.inventory_fg_pack_shipped(null) s group by s.item_id)
 select i.id,coalesce(a.ret,0)-coalesce(o.ret,0),coalesce(a.exp,0)-coalesce(o.exp,0),
 coalesce(b.quantity,0)-(coalesce(a.ret,0)-coalesce(o.ret,0))-(coalesce(a.exp,0)-coalesce(o.exp,0))
 from public.inventory_items i left join incoming a on a.item_id=i.id left join outgoing o on o.item_id=i.id left join public.inventory_balances b on b.item_id=i.id and b.area='FG'
 where i.category='FG';
end $$;
create or replace function public.inventory_fg_packing_balance()
returns table(item_id uuid,returnable numeric,expendable numeric,unpacked numeric)
language sql stable set search_path='' as $$ select * from rls_internal.inventory_fg_packing_balance() $$;
CREATE OR REPLACE FUNCTION rls_internal.inventory_confirm_dispatch(p_idx text, p_date date, p_lines jsonb, p_note text DEFAULT ''::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_line record; v_count integer; v_boxes numeric; v_pieces numeric; v_per_box numeric; v_allocations jsonb;
begin
 if auth.uid() is null or not rls_internal.role_activity_access('inventory','dispatch') then raise exception 'ra_denied'; end if;
 if not public.inventory_access('shipping',true) or nullif(btrim(p_idx),'') is null
 or p_date is null or p_date>(now() at time zone 'America/Los_Angeles')::date
 or jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'sp_invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended('shipping-packing:'||p_idx,0));
 perform 1 from public.shipping_lines where idx=p_idx order by id for update;
 -- Serialize packing FIFO across different IDXs.
 perform pg_advisory_xact_lock(hashtextextended('inventory-fg-packing-fifo',0));
 if not exists(select 1 from public.actividades_realizadas r join public.actividades a on a.id::text=r.actividad
 where r.idx=p_idx and lower(a.nombre)='load' and r.estado='finalizada') then raise exception 'El IDX no tiene un LOAD finalizado'; end if;
 select count(*) into v_count from public.shipping_lines where idx=p_idx;
 if v_count=0 or v_count<>jsonb_array_length(p_lines)
 or (select count(distinct v->>'line_id') from jsonb_array_elements(p_lines) v)<>v_count then raise exception 'sp_invalid'; end if;
 insert into public.inventory_dispatches(idx,ship_date,confirmed_by,note) values(p_idx,p_date,auth.uid(),coalesce(p_note,''));
 for v_line in select l.*,i.id item_id,v->>'pieces_per_box' submitted_capacity
 from jsonb_array_elements(p_lines) v join public.shipping_lines l on l.id::text=v->>'line_id' and l.idx=p_idx
 join public.inventory_items i on i.producto_id=l.producto and i.category='FG' loop
  if v_line.packing_allocations is not null then
   select sum((a->>'boxes')::numeric),sum((a->>'boxes')::numeric*(a->>'pieces_per_box')::numeric)
   into v_boxes,v_pieces from jsonb_array_elements(v_line.packing_allocations) a;
   if v_boxes<>v_line.cantidad_cajas or v_boxes<=0 or v_pieces<=0 then raise exception 'sp_boxes'; end if;
   v_per_box:=v_pieces/v_boxes;
  else
   if coalesce(v_line.submitted_capacity,'') !~ '^[0-9]+([.][0-9]+)?$' then raise exception 'sp_required'; end if;
   v_per_box:=v_line.submitted_capacity::numeric;
   if v_per_box<=0 then raise exception 'sp_required'; end if;
   v_pieces:=v_line.cantidad_cajas*v_per_box;
  end if;
  v_allocations:=case when v_line.packing_allocations is null then null else rls_internal.inventory_fg_fifo_snapshot(v_line.item_id,v_line.packing_allocations,p_date) end;
  insert into public.inventory_dispatch_lines(idx,shipping_line_id,item_id,boxes,pieces_per_box,packing_allocations)
  values(p_idx,v_line.id,v_line.item_id,v_line.cantidad_cajas,v_per_box,v_allocations);
  insert into public.inventory_movements(item_id,area,quantity_delta,kind,reference_key,note,effective_date,created_by)
  values(v_line.item_id,'FG',-v_pieces,'SHIPMENT','dispatch:'||v_line.id,coalesce(p_note,''),p_date,auth.uid());
 end loop;
 if (select count(*) from public.inventory_dispatch_lines where idx=p_idx)<>v_count then raise exception 'sp_invalid'; end if;
 return p_idx;
end $function$
;
create or replace function rls_internal.inventory_confirm_dispatch_batch(p_idxs text[],p_date date)
returns text[] language plpgsql security definer set search_path='' as $$
declare ix text; l record; payload jsonb; completed text[]:='{}';
begin
 if auth.uid() is null or not rls_internal.role_activity_access('inventory','dispatch') or not public.inventory_access('shipping',true) then raise exception 'ra_denied'; end if;
 if coalesce(cardinality(p_idxs),0) not between 1 and 100 or p_date is null or p_date>(now() at time zone 'America/Los_Angeles')::date
 or exists(select 1 from unnest(p_idxs) x where x is null or btrim(x)='') or (select count(distinct x) from unnest(p_idxs) x)<>cardinality(p_idxs) then raise exception 'sp_invalid'; end if;
 -- Lock all selected IDXs in deterministic order before any global FIFO lock.
 for ix in select x from unnest(p_idxs) x order by x loop
  perform pg_advisory_xact_lock(hashtextextended('shipping-packing:'||ix,0));
 end loop;
 foreach ix in array p_idxs loop
  if exists(select 1 from public.inventory_dispatches d where d.idx=ix) then raise exception 'sp_confirmed: %',ix; end if;
  payload:='[]';
  for l in select * from public.shipping_lines where idx=ix order by id for update loop
   if l.packing_saved_at is null or jsonb_typeof(l.packing_allocations) is distinct from 'array' or jsonb_array_length(l.packing_allocations)=0
    or exists(select 1 from jsonb_array_elements(l.packing_allocations) a where coalesce(a->>'packing_type','') not in ('returnable','expendable'))
    then raise exception 'sp_bol_required: %',ix; end if;
   payload:=payload||jsonb_build_array(jsonb_build_object('line_id',l.id,'saved_at',l.packing_saved_at));
  end loop;
  if jsonb_array_length(payload)=0 then raise exception 'sp_invalid: %',ix; end if;
  perform rls_internal.shipping_confirm_packing(ix,p_date,payload);
  completed:=array_append(completed,ix);
 end loop;
 return completed;
end $$;
create or replace function public.inventory_confirm_dispatch_batch(p_idxs text[],p_date date)
returns text[] language sql set search_path='' as $$ select rls_internal.inventory_confirm_dispatch_batch($1,$2) $$;
revoke all on function rls_internal.inventory_fg_pack_sources(uuid),rls_internal.inventory_fg_pack_shipped(uuid),rls_internal.inventory_fg_fifo_snapshot(uuid,jsonb,date) from public,anon,authenticated;
revoke all on function public.inventory_fg_packing_balance(),rls_internal.inventory_fg_packing_balance(),public.inventory_confirm_dispatch_batch(text[],date),rls_internal.inventory_confirm_dispatch_batch(text[],date) from public,anon;
grant execute on function public.inventory_fg_packing_balance(),rls_internal.inventory_fg_packing_balance(),public.inventory_confirm_dispatch_batch(text[],date),rls_internal.inventory_confirm_dispatch_batch(text[],date) to authenticated;
