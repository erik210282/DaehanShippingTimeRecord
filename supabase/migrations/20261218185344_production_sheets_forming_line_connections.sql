-- Google Sheets: map forming/TPE/waterjet checkpoints to the labeled process rows.
create or replace function private.production_sheets_line_label(p_station text,p_part text) returns text
language sql immutable set search_path='' as $$
select case
 when p_station='N-PET02' and p_part='BT05TC100A0MT' then 'LINE|TPE|MOTORBAY TPE'
 when p_station='N-WAT02' and p_part='BT05TC300A0MT' then 'LINE|SEMI WJ|HL MOTORBAY WJ'
 when p_station='N-PET12' and p_part in ('BT05TC010A0FR','BT05TC010A0RR') then 'LINE|FMG/WJ|HL TC FMG'
 when p_station='N-PET13' and p_part='BT05TS010A0LH' then 'LINE|FMG/WJ|HL TSLH FMG'
 when p_station='N-PET14' and p_part='BT05TS010A0RH' then 'LINE|FMG/WJ|HL TSRH FMG'
 when p_station='N-PET09' and p_part in ('BT05CA010A0FLH','BT05CA010A0FRH','BT05CA010A0RR') then 'LINE|FMG/WJ|HL MC FMG'
 when p_station='N-PET15' and p_part='BT07TT010A07S' then 'LINE|FMG/WJ|TRUNK TUB 7S'
 when p_station='N-PET10' and p_part='BT07CA010A073R' then 'LINE|FMG/WJ|3RD ROW CARPET 7S'
 when p_station='N-PET10' and p_part='BT07CA010A07SRR' then 'LINE|FMG/WJ|CABIN CARPET REAR 7S'
 when p_station='N-PET07' and p_part='BT07TC100A05S' then 'LINE|FMG/WJ|OPAL TC FORMING'
 end $$;
revoke all on function private.production_sheets_line_label(text,text) from public,anon,authenticated;
create or replace function private.production_sheets_line_job(p_run uuid,p_checkpoint uuid,p_at timestamptz) returns boolean
language plpgsql security definer set search_path='' as $$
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
 st:=r.started_at at time zone 'America/Los_Angeles';rt:=p_at at time zone 'America/Los_Angeles';
 n:=extract(hour from st)>=14 or extract(hour from st)<6;
 insert into public.production_sheets_sync_queue(id,part_number,production_date,night,local_minute,quantity,removed)
 values(job,label,case when n and extract(hour from st)<6 then st::date-1 else st::date end,n,extract(hour from rt)::int*60+extract(minute from rt)::int,coalesce(qty,0),qty is null)
 on conflict(id) do update set revision=production_sheets_sync_queue.revision+1,quantity=excluded.quantity,removed=excluded.removed,state='pending',retry_at=now(),last_error=null
 where production_sheets_sync_queue.quantity is distinct from excluded.quantity or production_sheets_sync_queue.removed is distinct from excluded.removed;
 return found;
end $$;
revoke all on function private.production_sheets_line_job(uuid,uuid,timestamptz) from public,anon,authenticated;
create or replace function private.production_sheets_enqueue_lines() returns trigger
language plpgsql security definer set search_path='' as $$
declare changed boolean:=false;
begin
 if tg_op='UPDATE' and new.quantity is not distinct from old.quantity and new.deleted_at is not distinct from old.deleted_at and new.recorded_at is not distinct from old.recorded_at then return new;end if;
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
end $$;
revoke all on function private.production_sheets_enqueue_lines() from public,anon,authenticated;
create trigger production_sheets_sync_lines after insert or update or delete on public.production_checkpoints for each row execute function private.production_sheets_enqueue_lines();
