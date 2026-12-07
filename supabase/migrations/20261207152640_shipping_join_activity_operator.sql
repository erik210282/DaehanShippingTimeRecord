create function public.shipping_join_activity(p_actividad uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 participant jsonb;
 operator_id text;
 activity public.actividades_realizadas%rowtype;
 task public.tareas_pendientes%rowtype;
 activity_operators jsonb;
 task_operators text[];
begin
 if auth.uid() is null or not public.inventory_access('shipping')
    or not rls_internal.role_activity_access('shipping','finish') then
  raise exception 'so_join_forbidden' using errcode='42501';
 end if;
 select value into participant from jsonb_array_elements(public.department_operators('shipping'))
 where value->>'uid'=auth.uid()::text;
 if participant is null then raise exception 'so_join_forbidden' using errcode='42501';end if;
 operator_id:=participant->>'id';

 select * into activity from public.actividades_realizadas where id=p_actividad for update;
 if not found then raise exception 'so_join_missing';end if;
 if activity.estado is null or activity.estado not in('iniciada','pausada') or activity.hora_fin is not null then
  raise exception 'so_join_closed';
 end if;
 if nullif(activity.tarea_id,'') is not null then
  select * into task from public.tareas_pendientes where id::text=activity.tarea_id for update;
  if not found then raise exception 'so_join_task_missing';end if;
  if task.estado is null or task.estado not in('iniciada','pausada') then raise exception 'so_join_closed';end if;
 end if;

 activity_operators:=coalesce(activity.operadores,'[]'::jsonb);
 if jsonb_typeof(activity_operators)<>'array' then raise exception 'so_changed';end if;
 if not (activity_operators ? operator_id) then
  activity_operators:=activity_operators||jsonb_build_array(operator_id);
  update public.actividades_realizadas set operadores=activity_operators,"updatedAt"=clock_timestamp()
  where id=activity.id;
 end if;
 if task.id is not null then
  task_operators:=coalesce(task.operadores,array[]::text[]);
  if not (operator_id=any(task_operators)) then
   task_operators:=array_append(task_operators,operator_id);
   update public.tareas_pendientes set operadores=task_operators where id=task.id;
  end if;
 end if;
 return jsonb_build_object('activity_id',activity.id,'operator_id',operator_id,
  'operator_name',participant->>'nombre','operators',activity_operators);
end $$;
revoke all on function public.shipping_join_activity(uuid) from public,anon;
grant execute on function public.shipping_join_activity(uuid) to authenticated;
