CREATE OR REPLACE FUNCTION private.production_sheets_enqueue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rec public.production_checkpoints%rowtype; run public.production_live_runs%rowtype; item public.inventory_items%rowtype; st timestamp; rt timestamp; n boolean;
begin
if tg_op='DELETE' then rec:=old; else rec:=new; end if;
if tg_op='UPDATE' and new.quantity is not distinct from old.quantity and new.deleted_at is not distinct from old.deleted_at and new.recorded_at is not distinct from old.recorded_at and new.report_slot_at is not distinct from old.report_slot_at then return new; end if;
if tg_op<>'INSERT' and not exists(select 1 from public.production_sheets_sync_queue where id=rec.id) then return rec; end if;
select * into run from public.production_live_runs where id=rec.run_id;
select * into item from public.inventory_items where id=run.item_id;
if item.category is distinct from 'FG' then return rec; end if;
st:=run.started_at at time zone 'America/Los_Angeles'; rt:=coalesce(rec.report_slot_at,rec.recorded_at) at time zone 'America/Los_Angeles';
n:=extract(hour from st)>=14 or extract(hour from st)<6;
insert into public.production_sheets_sync_queue(id,part_number,production_date,night,local_minute,quantity,removed)
values(rec.id,item.part_number,case when n and extract(hour from st)<6 then st::date-1 else st::date end,n,extract(hour from rt)::int*60+extract(minute from rt)::int,rec.quantity,tg_op='DELETE' or rec.deleted_at is not null)
on conflict(id) do update set revision=production_sheets_sync_queue.revision+1,slot_replan=production_sheets_sync_queue.slot_replan or (not excluded.removed and production_sheets_sync_queue.cell_col is not null and production_sheets_sync_queue.local_minute is distinct from excluded.local_minute),local_minute=excluded.local_minute,quantity=excluded.quantity,removed=excluded.removed,state='pending',retry_at=now(),last_error=null;
begin perform private.production_sheets_wake(); exception when others then null; end;
return rec; end $function$;
CREATE OR REPLACE FUNCTION private.production_sheets_enqueue_lines()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare changed boolean:=false;
begin
 if tg_op='UPDATE' and new.quantity is not distinct from old.quantity and new.deleted_at is not distinct from old.deleted_at and new.recorded_at is not distinct from old.recorded_at and new.report_slot_at is not distinct from old.report_slot_at then return new;end if;
 if tg_op='DELETE' then
  changed:=private.production_sheets_line_job(old.run_id,old.id,old.recorded_at);
 else
  if tg_op='UPDATE' and date_trunc('minute',new.recorded_at) is distinct from date_trunc('minute',old.recorded_at) and exists(select 1 from public.production_live_runs where id=old.run_id and station_code in ('N-PET09','N-PET12')) then
   changed:=private.production_sheets_line_job(old.run_id,old.id,old.recorded_at);
  end if;
  changed:=private.production_sheets_line_job(new.run_id,new.id,new.recorded_at) or changed;
 end if;
 if changed then begin perform private.production_sheets_wake(); exception when others then null;end;end if;
 if tg_op='DELETE' then return old;end if;return new;
end $function$;
CREATE OR REPLACE FUNCTION private.production_sheets_enqueue_turns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rec public.production_checkpoints%rowtype; run public.production_live_runs%rowtype; st timestamp; rt timestamp; n boolean; tt text; job uuid;
begin
if tg_op='DELETE' then rec:=old; else rec:=new; end if;
if tg_op='UPDATE' and new.turns is not distinct from old.turns and new.deleted_at is not distinct from old.deleted_at and new.recorded_at is not distinct from old.recorded_at and new.report_slot_at is not distinct from old.report_slot_at then return new; end if;
if rec.turns is null then return rec; end if;
select * into run from public.production_live_runs where id=rec.run_id;
select 'TT'||((regexp_match(w.name,'T[[:space:]]*/[[:space:]]*T[[:space:]]*#?[[:space:]]*([0-9]+)','i'))[1]::integer)::text into tt from public.inventory_workstations w where w.code=run.station_code;
if tt is null then return rec; end if;
job:=md5(rec.id::text||':turns')::uuid;
st:=run.started_at at time zone 'America/Los_Angeles'; rt:=coalesce(rec.report_slot_at,rec.recorded_at) at time zone 'America/Los_Angeles';
n:=extract(hour from st)>=14 or extract(hour from st)<6;
insert into public.production_sheets_sync_queue(id,part_number,production_date,night,local_minute,quantity,removed)
values(job,tt,case when n and extract(hour from st)<6 then st::date-1 else st::date end,n,extract(hour from rt)::int*60+extract(minute from rt)::int,rec.turns,tg_op='DELETE' or rec.deleted_at is not null)
on conflict(id) do update set revision=production_sheets_sync_queue.revision+1,slot_replan=production_sheets_sync_queue.slot_replan or (not excluded.removed and production_sheets_sync_queue.cell_col is not null and production_sheets_sync_queue.local_minute is distinct from excluded.local_minute),local_minute=excluded.local_minute,quantity=excluded.quantity,removed=excluded.removed,state='pending',retry_at=now(),last_error=null;
begin perform private.production_sheets_wake(); exception when others then null; end;
return rec; end $function$;
CREATE OR REPLACE FUNCTION private.production_sheets_line_job(p_run uuid, p_checkpoint uuid, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.production_live_runs%rowtype; part text; label text; job uuid; qty bigint; st timestamp; rt timestamp; n boolean; multiple boolean; minute_at timestamptz;
begin
 select * into r from public.production_live_runs where id=p_run;
 if not found then return false;end if;
 select part_number into part from public.inventory_items where id=r.item_id;
 label:=private.production_sheets_line_label(r.station_code,part);
 if label is null then return false;end if;
 multiple:=r.station_code in ('N-PET09','N-PET12');
 minute_at:=date_trunc('minute',p_at);
 if multiple then
  -- The station reports one machine quantity, not a sum of simultaneous outputs.
  -- Use one stable job for all checkpoints in the same machine/session/report minute.
  job:=md5('line:'||label||':'||coalesce(r.session_id,r.id)::text||':'||extract(epoch from minute_at)::bigint::text)::uuid;
  select max(c.quantity) into qty from public.production_checkpoints c join public.production_live_runs l on l.id=c.run_id join public.inventory_items i on i.id=l.item_id
  where l.station_code=r.station_code and coalesce(l.session_id,l.id)=coalesce(r.session_id,r.id) and l.deleted_at is null and c.deleted_at is null and c.recorded_at>=minute_at and c.recorded_at<minute_at+interval '1 minute' and private.production_sheets_line_label(l.station_code,i.part_number)=label;
 else
  job:=md5('line:'||p_checkpoint::text)::uuid;
  select c.quantity into qty from public.production_checkpoints c where c.id=p_checkpoint and c.deleted_at is null and r.deleted_at is null;
 end if;
 -- PET10 has independent outputs; a zero for the unused mold must not fill report slots.
 if r.station_code='N-PET10' and qty=0 then qty:=null;end if;
 if qty is null and not exists(select 1 from public.production_sheets_sync_queue where id=job) then return false;end if;
 st:=r.started_at at time zone 'America/Los_Angeles';rt:=coalesce((select c.report_slot_at from public.production_checkpoints c where c.id=p_checkpoint and not multiple),p_at) at time zone 'America/Los_Angeles';
 n:=extract(hour from st)>=14 or extract(hour from st)<6;
 insert into public.production_sheets_sync_queue(id,part_number,production_date,night,local_minute,quantity,removed)
 values(job,label,case when n and extract(hour from st)<6 then st::date-1 else st::date end,n,extract(hour from rt)::int*60+extract(minute from rt)::int,coalesce(qty,0),qty is null)
 on conflict(id) do update set revision=production_sheets_sync_queue.revision+1,slot_replan=production_sheets_sync_queue.slot_replan or (not excluded.removed and production_sheets_sync_queue.cell_col is not null and production_sheets_sync_queue.local_minute is distinct from excluded.local_minute),local_minute=excluded.local_minute,quantity=excluded.quantity,removed=excluded.removed,state='pending',retry_at=now(),last_error=null
 where production_sheets_sync_queue.quantity is distinct from excluded.quantity or production_sheets_sync_queue.removed is distinct from excluded.removed or production_sheets_sync_queue.local_minute is distinct from excluded.local_minute;
 return found;
end $function$;
