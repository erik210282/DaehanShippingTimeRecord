CREATE OR REPLACE FUNCTION rls_internal.inventory_fg_count_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF auth.uid() IS NULL OR NOT public.inventory_access() THEN RAISE EXCEPTION 'ra_denied'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(v),'[]'::jsonb) FROM (SELECT DISTINCT i.id item_id,m->>'packing_type' packing_type,(o->>'pieces_per_box')::numeric pieces_per_box,greatest(1,coalesce((m->>'boxes_per_pallet')::numeric,1)) boxes_per_pallet FROM public.inventory_items i CROSS JOIN LATERAL jsonb_array_elements(rls_internal.shipping_packing_options(i.producto_id,false)) o CROSS JOIN LATERAL jsonb_array_elements(o->'materials') m WHERE i.active AND i.category='FG' AND m->>'packing_type' IN ('returnable','expendable')) v);
END $function$;
CREATE OR REPLACE FUNCTION rls_internal.inventory_submit_count(p_department text, p_area text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_line jsonb; v_item uuid; v_expected numeric; v_product uuid; v_alloc jsonb; v_kind text; v_capacity numeric; v_boxes numeric; v_ret numeric; v_exp numeric; v_er numeric; v_ee numeric; v_physical numeric; v_entry jsonb; v_units numeric; v_multiplier numeric; v_sum_boxes numeric;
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
    IF p_area='FG' THEN PERFORM pg_advisory_xact_lock(hashtextextended('inventory-fg-packing-fifo',0)); END IF;
    select coalesce(sum(quantity_delta),0) into v_expected from public.inventory_movements
      where item_id=v_item and area=p_area;
    v_physical:=(v_line->>'physical_quantity')::numeric;
    IF v_physical IS NULL OR v_physical::text IN ('NaN','Infinity','-Infinity') OR v_physical<0 THEN RAISE EXCEPTION 'inv_review_quantities'; END IF;
    IF v_line ? 'packing' THEN
      IF v_line ? 'expected_total' AND (v_line->>'expected_total')::numeric IS DISTINCT FROM v_expected THEN RAISE EXCEPTION 'inv_packing_count_stale'; END IF;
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
        IF v_alloc ? 'count_breakdown' THEN
          IF jsonb_typeof(v_alloc->'count_breakdown') IS DISTINCT FROM 'array' OR jsonb_array_length(v_alloc->'count_breakdown')=0 THEN RAISE EXCEPTION 'inv_review_quantities'; END IF;
          v_sum_boxes:=0;
          FOR v_entry IN SELECT value FROM jsonb_array_elements(v_alloc->'count_breakdown') LOOP
            v_units:=(v_entry->>'units')::numeric;v_multiplier:=(v_entry->>'boxes_per_pallet')::numeric;
            IF v_units IS NULL OR v_units::text IN ('NaN','Infinity','-Infinity') OR v_units<0 OR v_units<>trunc(v_units)
              OR v_multiplier IS NULL OR v_multiplier::text IN ('NaN','Infinity','-Infinity') OR v_multiplier<1 OR v_multiplier<>trunc(v_multiplier)
              OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(rls_internal.shipping_packing_options(v_product,false)) o CROSS JOIN LATERAL jsonb_array_elements(o->'materials') m WHERE m->>'packing_type'=v_kind AND (o->>'pieces_per_box')::numeric=v_capacity AND greatest(1,coalesce((m->>'boxes_per_pallet')::numeric,1))=v_multiplier)
            THEN RAISE EXCEPTION 'inv_packing_count_stale'; END IF;
            v_sum_boxes:=v_sum_boxes+v_units*v_multiplier;
          END LOOP;
          IF v_sum_boxes<>v_boxes THEN RAISE EXCEPTION 'inv_review_quantities'; END IF;
        END IF;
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