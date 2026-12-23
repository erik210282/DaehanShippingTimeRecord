ALTER TABLE public.inventory_count_lines ADD COLUMN IF NOT EXISTS packing_capture jsonb, ADD COLUMN IF NOT EXISTS returnable_quantity numeric, ADD COLUMN IF NOT EXISTS expendable_quantity numeric, ADD COLUMN IF NOT EXISTS expected_returnable numeric, ADD COLUMN IF NOT EXISTS expected_expendable numeric;
CREATE TABLE rls_internal.inventory_fg_count_adjustments (
 count_id uuid NOT NULL REFERENCES public.inventory_counts(id), item_id uuid NOT NULL REFERENCES public.inventory_items(id), packing_type text NOT NULL CHECK (packing_type IN ('returnable','expendable')), quantity_delta numeric NOT NULL CHECK(quantity_delta<>0), effective_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Los_Angeles')::date), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(count_id,item_id,packing_type)
);
ALTER TABLE rls_internal.inventory_fg_count_adjustments ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON rls_internal.inventory_fg_count_adjustments(item_id,packing_type);
CREATE OR REPLACE FUNCTION rls_internal.inventory_fg_pack_sources(p_item uuid DEFAULT NULL::uuid)
 RETURNS TABLE(item_id uuid, report_id uuid, production_date date, created_at timestamp with time zone, ordinal bigint, packing_type text, pieces numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
 union all
 select a.item_id,a.count_id,a.effective_date,a.created_at,0::bigint,a.packing_type,a.quantity_delta
 from rls_internal.inventory_fg_count_adjustments a
 where a.quantity_delta>0 and (p_item is null or a.item_id=p_item)
$function$;
CREATE OR REPLACE FUNCTION rls_internal.inventory_fg_pack_shipped(p_item uuid DEFAULT NULL::uuid)
 RETURNS TABLE(item_id uuid, packing_type text, pieces numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select z.item_id,z.packing_type,sum(z.pieces) from (select d.item_id,a->>'packing_type' packing_type,(a->>'boxes')::numeric*(a->>'pieces_per_box')::numeric pieces
 from public.inventory_dispatch_lines d cross join lateral jsonb_array_elements(coalesce(d.packing_allocations,'[]'::jsonb)) a
 where (p_item is null or d.item_id=p_item) and a->>'packing_type' in ('returnable','expendable')
 union all select a.item_id,a.packing_type,-a.quantity_delta from rls_internal.inventory_fg_count_adjustments a where a.quantity_delta<0 and (p_item is null or a.item_id=p_item)) z group by z.item_id,z.packing_type
$function$;
CREATE OR REPLACE FUNCTION rls_internal.inventory_fg_fifo_snapshot(p_item uuid, p_allocations jsonb, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
   select coalesce(jsonb_agg(jsonb_build_object('report_id',case when ordinal=0 then null else report_id end,'count_id',case when ordinal=0 then report_id else null end,'production_date',production_date,'packing_row',ordinal,'pieces',taken) order by production_date,created_at,report_id,ordinal) filter(where taken>0),'[]'::jsonb),coalesce(sum(taken),0)
   into matches,matched from portions;
   a:=a||jsonb_build_object('fifo',matches,'fifo_unmatched_pieces',need-matched);
  end if;
  allocations:=allocations||jsonb_build_array(a);
 end loop;
 return allocations;
end $function$;
CREATE OR REPLACE FUNCTION rls_internal.inventory_submit_count(p_department text, p_area text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_line jsonb; v_item uuid; v_expected numeric; v_product uuid; v_alloc jsonb; v_kind text; v_capacity numeric; v_boxes numeric; v_ret numeric; v_exp numeric; v_er numeric; v_ee numeric; v_physical numeric;
begin
 if not (rls_internal.role_activity_access('inventory','counts')) then raise exception 'ra_denied';end if;
  if not public.inventory_access(p_department) or p_area not in ('RAW','WIP','FG','PACKAGING','HOLD')
     or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)=0
     then raise exception 'Conteo inválido'; end if;
  perform pg_advisory_xact_lock(hashtextextended('count:'||p_department||':'||p_area,0));
  if exists(select 1 from public.inventory_counts where department=p_department and area=p_area and status='submitted') then raise exception 'inv_count_pending';end if;
  insert into public.inventory_counts(department,area) values(p_department,p_area) returning id into v_id;
  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_item := (v_line->>'item_id')::uuid;
    if not exists(select 1 from public.inventory_items i where i.id=v_item and i.active
      and (p_area='WIP' and p_department in ('production','inventory') and i.category in ('FG','SEMI')
        or p_area='HOLD' and p_department='quality'
        or (i.responsible_department=p_department or p_department='inventory')
          and (p_area='FG' and i.category='FG' or p_area='RAW' and i.category='RAW'
          or p_area='PACKAGING' and i.category='PACKAGING')))
       then raise exception 'Material ajeno al departamento o área'; end if;
    select coalesce(sum(quantity_delta),0) into v_expected from public.inventory_movements
      where item_id=v_item and area=p_area;
    v_physical:=(v_line->>'physical_quantity')::numeric;
    IF v_physical IS NULL OR v_physical::text IN ('NaN','Infinity','-Infinity') OR v_physical<0 THEN RAISE EXCEPTION 'inv_review_quantities'; END IF;
    IF v_line ? 'packing' THEN
      IF p_area<>'FG' OR v_physical<>trunc(v_physical) OR jsonb_typeof(v_line->'packing') IS DISTINCT FROM 'array' OR jsonb_array_length(v_line->'packing')=0 THEN RAISE EXCEPTION 'inv_review_quantities'; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended('inventory-fg-packing-fifo',0));
      SELECT producto_id INTO v_product FROM public.inventory_items WHERE id=v_item;
      v_ret:=0;v_exp:=0;
      IF (SELECT count(*) FROM jsonb_array_elements(v_line->'packing'))<>(SELECT count(DISTINCT (a->>'packing_type',a->>'pieces_per_box')) FROM jsonb_array_elements(v_line->'packing') a) THEN RAISE EXCEPTION 'inv_review_quantities'; END IF;
      FOR v_alloc IN SELECT value FROM jsonb_array_elements(v_line->'packing') LOOP
        v_kind:=v_alloc->>'packing_type';v_capacity:=(v_alloc->>'pieces_per_box')::numeric;v_boxes:=(v_alloc->>'boxes')::numeric;
        IF v_kind IS NULL OR v_kind NOT IN ('returnable','expendable') OR v_capacity IS NULL OR v_capacity<=0 OR v_boxes IS NULL OR v_boxes<0 OR v_boxes::text IN ('NaN','Infinity','-Infinity') OR v_boxes<>trunc(v_boxes)
        OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(rls_internal.shipping_packing_options(v_product,false)) o CROSS JOIN LATERAL jsonb_array_elements(o->'materials') m WHERE m->>'packing_type'=v_kind AND (o->>'pieces_per_box')::numeric=v_capacity)
        THEN RAISE EXCEPTION 'inv_review_quantities'; END IF;
        IF v_kind='returnable' THEN v_ret:=v_ret+v_capacity*v_boxes; ELSE v_exp:=v_exp+v_capacity*v_boxes; END IF;
      END LOOP;
      IF v_ret+v_exp>v_physical THEN RAISE EXCEPTION 'inv_packing_count_exceeds'; END IF;
      SELECT coalesce(sum(s.pieces) FILTER(WHERE s.packing_type='returnable'),0),coalesce(sum(s.pieces) FILTER(WHERE s.packing_type='expendable'),0) INTO v_er,v_ee FROM rls_internal.inventory_fg_pack_sources(v_item) s;
      SELECT v_er-coalesce(sum(s.pieces) FILTER(WHERE s.packing_type='returnable'),0),v_ee-coalesce(sum(s.pieces) FILTER(WHERE s.packing_type='expendable'),0) INTO v_er,v_ee FROM rls_internal.inventory_fg_pack_shipped(v_item) s;
      INSERT INTO public.inventory_count_lines(count_id,item_id,expected_quantity,physical_quantity,packing_capture,returnable_quantity,expendable_quantity,expected_returnable,expected_expendable)
      VALUES(v_id,v_item,v_expected,v_physical,v_line->'packing',v_ret,v_exp,v_er,v_ee);
    ELSE
      INSERT INTO public.inventory_count_lines(count_id,item_id,expected_quantity,physical_quantity) VALUES(v_id,v_item,v_expected,v_physical);
    END IF;
  end loop;
  return v_id;
end $function$;
CREATE OR REPLACE FUNCTION rls_internal.inventory_review_count(p_count uuid, p_approve boolean, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_count public.inventory_counts%rowtype; v_line record;
begin
 if not rls_internal.role_activity_access('inventory','counts') then raise exception 'ra_denied';end if;
  select * into v_count from public.inventory_counts where id=p_count for update;
  if not found or v_count.status<>'submitted'
     or not public.inventory_access(v_count.department,true) then raise exception 'Conteo no disponible para aprobación'; end if;
  if p_approve is null then raise exception 'Indique aprobar o rechazar'; end if;
  if p_approve then
    IF v_count.area='FG' THEN PERFORM pg_advisory_xact_lock(hashtextextended('inventory-fg-packing-fifo',0)); END IF;
    for v_line in select * from public.inventory_count_lines where count_id=p_count loop
      IF v_line.packing_capture IS NOT NULL THEN
        INSERT INTO rls_internal.inventory_fg_count_adjustments(count_id,item_id,packing_type,quantity_delta)
        SELECT p_count,v_line.item_id,x.kind,x.delta FROM (VALUES ('returnable',v_line.returnable_quantity-v_line.expected_returnable),('expendable',v_line.expendable_quantity-v_line.expected_expendable)) x(kind,delta) WHERE x.delta<>0;
      END IF;
      if v_line.physical_quantity<>v_line.expected_quantity then
        insert into public.inventory_movements(item_id,area,quantity_delta,kind,reference_key,note,effective_date,created_by)
          values(v_line.item_id,v_count.area,v_line.physical_quantity-v_line.expected_quantity,
            case when not exists(select 1 from public.inventory_movements m where m.item_id=v_line.item_id and m.area=v_count.area)
              then 'OPENING' else 'COUNT_ADJUSTMENT' end,
            'count:'||p_count||':'||v_line.item_id,coalesce(p_note,''),current_date,auth.uid());
      end if;
    end loop;
  end if;
  update public.inventory_counts set status=case when p_approve then 'approved' else 'rejected' end,
    reviewed_by=auth.uid(),reviewed_at=now(),review_note=coalesce(p_note,'') where id=p_count;
  return p_count;
end $function$;
CREATE OR REPLACE FUNCTION rls_internal.inventory_fg_count_options() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.inventory_access() THEN RAISE EXCEPTION 'ra_denied'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(v),'[]'::jsonb) FROM (SELECT DISTINCT i.id item_id,m->>'packing_type' packing_type,(o->>'pieces_per_box')::numeric pieces_per_box FROM public.inventory_items i CROSS JOIN LATERAL jsonb_array_elements(rls_internal.shipping_packing_options(i.producto_id,false)) o CROSS JOIN LATERAL jsonb_array_elements(o->'materials') m WHERE i.active AND i.category='FG' AND m->>'packing_type' IN ('returnable','expendable')) v);
END $$;
REVOKE ALL ON FUNCTION rls_internal.inventory_fg_count_options() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rls_internal.inventory_fg_count_options() TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.inventory_fg_count_options() RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$ SELECT rls_internal.inventory_fg_count_options() $$;
REVOKE ALL ON FUNCTION public.inventory_fg_count_options() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.inventory_fg_count_options() TO authenticated,service_role;