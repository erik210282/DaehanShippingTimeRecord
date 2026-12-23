alter table public.production_sheets_sync_queue add column if not exists slot_replan boolean not null default false, add column if not exists slot_plan jsonb;
create or replace function public.production_sheets_finish_slot_plan(p_owner uuid,p_anchor uuid,p_plan jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare rec record; plan_entry jsonb; affected int;
begin
 if not exists(select 1 from public.production_sheets_sync_lock where id=1 and owner=p_owner and until_at>now()) then return false; end if;
 select * into rec from public.production_sheets_sync_queue where id=p_anchor and slot_plan=p_plan for update;
 if not found then return false;end if;
 -- All mapped job entries must belong to the same date, label and shift.
 if exists(select 1 from jsonb_array_elements(p_plan->'entries') e left join public.production_sheets_sync_queue q on q.id=(e->>'id')::uuid where q.id is null or q.production_date<>rec.production_date or q.part_number<>rec.part_number or q.night<>rec.night) then return false;end if;
 for plan_entry in select value from jsonb_array_elements(p_plan->'entries') loop
  update public.production_sheets_sync_queue set cell_col=plan_entry->>'target',sheet_id=(p_plan->>'sheetId')::int,last_value=(plan_entry->>'quantity')::bigint,
   state=case when revision=(plan_entry->>'revision')::bigint then 'done' else 'pending' end,
   slot_replan=case when revision=(plan_entry->>'revision')::bigint then false else slot_replan end,
   last_error=null,retry_at=now()
  where id=(plan_entry->>'id')::uuid;
 end loop;
 update public.production_sheets_sync_queue set slot_plan=null where id=p_anchor;
 return true;
end $$;
revoke all on function public.production_sheets_finish_slot_plan(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.production_sheets_finish_slot_plan(uuid,uuid,jsonb) to service_role;
