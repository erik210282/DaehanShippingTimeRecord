-- Participants are additive while a Shipping activity is in progress.
-- Older clients can submit stale lists during refresh/finish; retain the database list.
-- Completed records remain editable through the existing review workflow.
create function public.shipping_preserve_activity_operators()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.estado in('iniciada','pausada')
    and jsonb_typeof(coalesce(new.operadores,'[]'::jsonb))='array' then
  select coalesce(jsonb_agg(operator_id order by first_position),'[]'::jsonb) into new.operadores
  from (
   select operator_id,min(position) first_position
   from jsonb_array_elements(coalesce(old.operadores,'[]'::jsonb)||coalesce(new.operadores,'[]'::jsonb))
    with ordinality as members(operator_id,position)
   group by operator_id
  ) retained;
 end if;
 return new;
end $$;
create trigger shipping_preserve_activity_operators before update on public.actividades_realizadas
for each row execute function public.shipping_preserve_activity_operators();
revoke all on function public.shipping_preserve_activity_operators() from public,anon,authenticated;

create function public.shipping_preserve_task_operators()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.estado in('iniciada','pausada') then
  select coalesce(array_agg(operator_id order by first_position),array[]::text[]) into new.operadores
  from (
   select operator_id,min(position) first_position
   from unnest(coalesce(old.operadores,array[]::text[])||coalesce(new.operadores,array[]::text[]))
    with ordinality as members(operator_id,position)
   group by operator_id
  ) retained;
 end if;
 return new;
end $$;
create trigger shipping_preserve_task_operators before update on public.tareas_pendientes
for each row execute function public.shipping_preserve_task_operators();
revoke all on function public.shipping_preserve_task_operators() from public,anon,authenticated;
