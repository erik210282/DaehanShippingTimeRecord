CREATE FUNCTION public.production_supply_snapshot_compact_delta(p_versions jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE payload jsonb;
        parts jsonb;
        result_versions jsonb;
        result_changed jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'pr_forbidden'; END IF;
 payload:=public.production_supply_snapshot();
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_snapshot'; END IF;
 -- Keep all other fields intact. For runs/loads, stable buckets avoid resending
 -- the entire historical array on every update. Preserve original array ordering,
 -- even if the source happens to return repeated IDs.
 WITH expanded AS (
   SELECT field, value, ord,
          coalesce(value->>'id',md5(value::text)) AS row_id
   FROM (VALUES ('runs',payload->'runs'),('loads',payload->'loads')) AS arr(field,items)
   CROSS JOIN LATERAL jsonb_array_elements(coalesce(items,'[]'::jsonb)) WITH ORDINALITY AS r(value,ord)
 ), keyed AS (
   SELECT field,value,ord,row_id || ':' || row_number() OVER (PARTITION BY field,row_id ORDER BY ord)::text AS row_key
   FROM expanded
 ), bucketed AS (
   SELECT field || '_bucket_' || left(md5(row_key),1) AS key,
          jsonb_object_agg(row_key,value) AS value
   FROM keyed GROUP BY field,left(md5(row_key),1)
 ), ordered AS (
   SELECT field || '_order' AS key,jsonb_agg(row_key ORDER BY ord) AS value
   FROM keyed GROUP BY field
 ), all_parts AS (
   SELECT key,value FROM jsonb_each(payload-'runs'-'loads')
   UNION ALL SELECT key,value FROM bucketed
   UNION ALL SELECT key,value FROM ordered
 )
 SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO parts FROM all_parts;
 parts:=jsonb_build_object('runs_order','[]'::jsonb,'loads_order','[]'::jsonb)||parts;
 SELECT coalesce(jsonb_object_agg(key,revision),'{}'::jsonb),
        coalesce(jsonb_object_agg(key,value) FILTER (WHERE p_versions->>key IS DISTINCT FROM revision),'{}'::jsonb)
 INTO result_versions,result_changed
 FROM (
   SELECT key,value,md5(auth.uid()::text||':'||key||':'||value::text) AS revision FROM jsonb_each(parts)
 ) AS rev;
 RETURN jsonb_build_object('versions',result_versions,'changed',result_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.production_supply_snapshot_compact_delta(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_supply_snapshot_compact_delta(jsonb) TO authenticated;