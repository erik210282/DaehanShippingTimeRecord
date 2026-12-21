CREATE FUNCTION public.production_daily_reports_delta(p_versions jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE result_versions jsonb;
        result_changed jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'pr_forbidden'; END IF;
 -- The invoker sees exactly the rows permitted by existing production_station_reports RLS.
 -- Group by date so an edit does not resend the complete historical ledger.
 SELECT coalesce(jsonb_object_agg(day_key,revision),'{}'::jsonb),
        coalesce(jsonb_object_agg(day_key,rows) FILTER (WHERE p_versions->>day_key IS DISTINCT FROM revision),'{}'::jsonb)
 INTO result_versions,result_changed
 FROM (
  SELECT day_key, rows, md5(auth.uid()::text || ':' || day_key || ':' || rows::text) AS revision
  FROM (
   SELECT r.production_date::text AS day_key,
          jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC,r.id) AS rows
   FROM public.production_station_reports AS r
   GROUP BY r.production_date
  ) AS days
 ) AS chunks;
 RETURN jsonb_build_object('versions',result_versions,'changed',result_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.production_daily_reports_delta(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_daily_reports_delta(jsonb) TO authenticated;
