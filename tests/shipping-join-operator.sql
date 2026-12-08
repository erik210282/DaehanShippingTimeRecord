-- Run inside a transaction and roll back. No operational records are changed.
create temporary table qa_shipping_join(activity uuid,task uuid,owner_id uuid,owner_uid uuid,helper_id uuid,helper_uid uuid,third_id uuid,third_uid uuid,original jsonb);
grant select on qa_shipping_join to authenticated;
do $test$
declare ids uuid[];uids uuid[];activity_kind text;task_id uuid:=gen_random_uuid();activity_id uuid:=gen_random_uuid();idx text:='QA-JOIN-'||gen_random_uuid()::text;
begin
 select array_agg(id order by id),array_agg(uid order by id) into ids,uids from(
  select o.id,o.uid from public.operadores o join public.global_department_memberships m on m.user_id=o.uid
  where m.department='shipping' and m.active and o.activo and o.uid<>'b291183c-efd7-4686-9fb5-a3d385c23f30' order by o.id limit 3
 ) roster;
 if cardinality(ids)<>3 then raise exception 'Three eligible fixture users required';end if;
 perform set_config('request.jwt.claim.sub',uids[1]::text,true);
 select id::text into activity_kind from public.actividades where lower(nombre)='stage' limit 1;
 insert into public.tareas_pendientes(id,idx,actividad,estado,productos,cantidad,operadores)
 values(task_id,idx,activity_kind,'iniciada','[]',1,array[ids[1]::text]);
 insert into public.actividades_realizadas(id,idx,tarea_id,actividad,estado,productos,operadores,hora_inicio,notas)
 values(activity_id,idx,task_id::text,activity_kind,'iniciada','[]',jsonb_build_array(ids[1]::text),clock_timestamp()-interval '10 minutes','QA original note');
 insert into qa_shipping_join select activity_id,task_id,ids[1],uids[1],ids[2],uids[2],ids[3],uids[3],to_jsonb(a)-'operadores'-'updatedAt' from public.actividades_realizadas a where a.id=activity_id;
end $test$;
set local role authenticated;
do $test$
declare fixture record;answer jsonb;
begin
 select * into fixture from qa_shipping_join;
 perform set_config('request.jwt.claim.sub',fixture.helper_uid::text,true);
 answer:=public.shipping_join_activity(fixture.activity);
 if answer->>'operator_id'<>fixture.helper_id::text then raise exception 'Did not derive caller identity';end if;
 if (select operadores from public.actividades_realizadas where id=fixture.activity)<>jsonb_build_array(fixture.owner_id::text,fixture.helper_id::text) then raise exception 'Existing operators not preserved';end if;
 if (select operadores from public.tareas_pendientes where id=fixture.task)<>array[fixture.owner_id::text,fixture.helper_id::text] then raise exception 'Task was not synchronized';end if;
 perform public.shipping_join_activity(fixture.activity);
 if (select jsonb_array_length(operadores) from public.actividades_realizadas where id=fixture.activity)<>2 then raise exception 'Repeated click duplicated operator';end if;
 if (select to_jsonb(a)-'operadores'-'updatedAt' from public.actividades_realizadas a where id=fixture.activity)<>fixture.original then raise exception 'Joining changed activity fields';end if;
 -- An older open screen must not remove a helper during background refresh.
 update public.actividades_realizadas set operadores=jsonb_build_array(fixture.owner_id::text) where id=fixture.activity;
 update public.tareas_pendientes set operadores=array[fixture.owner_id::text] where id=fixture.task;
 if (select jsonb_array_length(operadores) from public.actividades_realizadas where id=fixture.activity)<>2 then raise exception 'Stale activity refresh removed helper';end if;
 if (select cardinality(operadores) from public.tareas_pendientes where id=fixture.task)<>2 then raise exception 'Stale task refresh removed helper';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true);
 begin perform public.shipping_join_activity(fixture.activity);raise exception 'Expected unauthorized rejection';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub','',true);
 begin perform public.shipping_join_activity(fixture.activity);raise exception 'Expected anonymous rejection';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',fixture.helper_uid::text,true);
 begin perform public.shipping_join_activity(gen_random_uuid());raise exception 'Expected missing activity rejection';exception when others then if sqlerrm<>'so_join_missing' then raise;end if;end;
end $test$;
reset role;
do $test$
declare fixture record;
begin
 select * into fixture from qa_shipping_join;
 update public.actividades_realizadas set estado='pausada' where id=fixture.activity;
 update public.tareas_pendientes set estado='pausada' where id=fixture.task;
end $test$;
set local role authenticated;
do $test$
declare fixture record;
begin
 select * into fixture from qa_shipping_join;
 perform set_config('request.jwt.claim.sub',fixture.third_uid::text,true);
 perform public.shipping_join_activity(fixture.activity);
 if (select jsonb_array_length(operadores) from public.actividades_realizadas where id=fixture.activity)<>3 then raise exception 'Paused task did not accept another helper';end if;
 if (select estado from public.actividades_realizadas where id=fixture.activity)<>'pausada' then raise exception 'Join resumed paused task';end if;
 if (select cardinality(operadores) from public.tareas_pendientes where id=fixture.task)<>3 then raise exception 'Second helper lost task participants';end if;
end $test$;
reset role;
do $test$
declare fixture record;
begin
 select * into fixture from qa_shipping_join;
 -- Legacy mobile finish sends the operator list captured before a helper joined.
 update public.actividades_realizadas set estado='finalizada',operadores=jsonb_build_array(fixture.owner_id::text) where id=fixture.activity;
 update public.tareas_pendientes set estado='finalizada',operadores=array[fixture.owner_id::text] where id=fixture.task;
 if (select jsonb_array_length(operadores) from public.actividades_realizadas where id=fixture.activity)<>3 then raise exception 'Legacy finish removed helpers';end if;
 if (select cardinality(operadores) from public.tareas_pendientes where id=fixture.task)<>3 then raise exception 'Legacy task finish removed helpers';end if;
end $test$;
set local role authenticated;
do $test$
declare fixture record;
begin
 select * into fixture from qa_shipping_join;
 perform set_config('request.jwt.claim.sub',fixture.helper_uid::text,true);
 begin perform public.shipping_join_activity(fixture.activity);raise exception 'Expected closed rejection';exception when others then if sqlerrm<>'so_join_closed' then raise;end if;end;
 if has_function_privilege('anon','public.shipping_join_activity(uuid)','execute') then raise exception 'Anonymous execute granted';end if;
end $test$;
reset role;
