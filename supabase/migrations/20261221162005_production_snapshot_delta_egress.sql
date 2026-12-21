CREATE FUNCTION public.production_supply_snapshot_delta(p_versions jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE payload jsonb;
        result_versions jsonb;
        result_changed jsonb;
BEGIN
  -- Always execute the original authorized function, even for unchanged responses.
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'pr_forbidden'; END IF;
  payload := public.production_supply_snapshot();
  IF jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_snapshot'; END IF;
  SELECT coalesce(jsonb_object_agg(key, revision),'{}'::jsonb),
         coalesce(jsonb_object_agg(key, value) FILTER (WHERE p_versions->>key IS DISTINCT FROM revision),'{}'::jsonb)
    INTO result_versions, result_changed
    FROM (SELECT key,value,md5(auth.uid()::text || ':' || key || ':' || value::text) AS revision
          FROM jsonb_each(payload)) AS parts;
  RETURN jsonb_build_object('versions',result_versions,'changed',result_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.production_supply_snapshot_delta(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_supply_snapshot_delta(jsonb) TO authenticated;

CREATE FUNCTION public.production_live_snapshot_range_delta(p_from timestamptz, p_to timestamptz, p_versions jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE payload jsonb;
        result_versions jsonb;
        result_changed jsonb;
BEGIN
  -- Always execute the original authorized function, even for unchanged responses.
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'pr_forbidden'; END IF;
  payload := public.production_live_snapshot_range(p_from,p_to);
  IF jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_snapshot'; END IF;
  SELECT coalesce(jsonb_object_agg(key, revision),'{}'::jsonb),
         coalesce(jsonb_object_agg(key, value) FILTER (WHERE p_versions->>key IS DISTINCT FROM revision),'{}'::jsonb)
    INTO result_versions, result_changed
    FROM (SELECT key,value,md5(auth.uid()::text || ':' || key || ':' || value::text) AS revision
          FROM jsonb_each(payload)) AS parts;
  RETURN jsonb_build_object('versions',result_versions,'changed',result_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.production_live_snapshot_range_delta(timestamptz,timestamptz,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_live_snapshot_range_delta(timestamptz,timestamptz,jsonb) TO authenticated;
