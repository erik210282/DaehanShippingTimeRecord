create table if not exists rls_internal.inventory_dispatch_revision_history (
 id uuid primary key default gen_random_uuid(),
 idx text not null,
 action text not null check (action in ('edit_date','cancel')),
 old_dispatch jsonb not null,
 old_lines jsonb not null,
 old_movements jsonb not null,
 new_ship_date date,
 reason text not null,
 changed_by uuid not null,
 changed_at timestamptz not null default now()
);
alter table rls_internal.inventory_dispatch_revision_history enable row level security;
revoke all on rls_internal.inventory_dispatch_revision_history from public, anon, authenticated;

create or replace function rls_internal.inventory_revise_dispatch(p_idx text,p_confirmed_at timestamptz,p_old_date date,p_action text,p_date date,p_reason text)
returns text language plpgsql security definer set search_path='' as $$
declare
 d public.inventory_dispatches%rowtype;
 l record; v_history uuid; v_lines jsonb; v_movements jsonb; v_now date := (now() at time zone 'America/Los_Angeles')::date;
begin
 if auth.uid() is null or not rls_internal.role_activity_access('inventory','dispatch') or not public.inventory_access('shipping',true) then raise exception 'ra_denied'; end if;
 if p_action is null or p_action not in ('edit_date','cancel') or nullif(btrim(p_reason),'') is null or length(p_reason)>1000 or nullif(btrim(p_idx),'') is null or p_confirmed_at is null or p_old_date is null then raise exception 'sp_revision_invalid'; end if;
 if p_action='edit_date' and (p_date is null or p_date>v_now) then raise exception 'sp_revision_invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended('shipping-packing:'||p_idx,0));
 perform 1 from public.shipping_lines where idx=p_idx order by id for update;
 perform pg_advisory_xact_lock(hashtextextended('inventory-fg-packing-fifo',0));
 select * into d from public.inventory_dispatches where idx=p_idx for update;
 if not found or d.confirmed_at is distinct from p_confirmed_at or d.ship_date is distinct from p_old_date then raise exception 'sp_revision_stale'; end if;
 if p_action='edit_date' and d.ship_date=p_date then return p_idx; end if;
 -- Do not reverse a shipment incorporated into a subsequent physical count.
 if p_action='cancel' and exists(
   select 1 from public.inventory_dispatch_lines dl join public.inventory_count_lines cl on cl.item_id=dl.item_id
   join public.inventory_counts c on c.id=cl.count_id
   where dl.idx=p_idx and c.area='FG' and (c.status='submitted' or (c.status='approved' and c.reviewed_at>=d.confirmed_at))
 ) then raise exception 'sp_revision_count'; end if;
 select jsonb_agg(to_jsonb(dl) order by dl.shipping_line_id) into v_lines from public.inventory_dispatch_lines dl where dl.idx=p_idx;
 if v_lines is null or exists(
   select 1 from public.inventory_dispatch_lines dl left join public.inventory_movements m on m.reference_key='dispatch:'||dl.shipping_line_id
   where dl.idx=p_idx and (m.id is null or m.item_id<>dl.item_id or m.area<>'FG' or m.kind<>'SHIPMENT' or m.quantity_delta<>-dl.pieces)
 ) then raise exception 'sp_revision_movements'; end if;
 select jsonb_agg(to_jsonb(m) order by m.id) into v_movements from public.inventory_dispatch_lines dl join public.inventory_movements m on m.reference_key='dispatch:'||dl.shipping_line_id where dl.idx=p_idx;
 insert into rls_internal.inventory_dispatch_revision_history(idx,action,old_dispatch,old_lines,old_movements,new_ship_date,reason,changed_by)
 values(p_idx,p_action,to_jsonb(d),v_lines,v_movements,case when p_action='edit_date' then p_date else null end,btrim(p_reason),auth.uid()) returning id into v_history;
 if p_action='edit_date' then
   update public.inventory_dispatches set ship_date=p_date where idx=p_idx;
   update public.inventory_movements m set effective_date=p_date from public.inventory_dispatch_lines dl where dl.idx=p_idx and m.reference_key='dispatch:'||dl.shipping_line_id;
 else
   for l in select m.* from public.inventory_dispatch_lines dl join public.inventory_movements m on m.reference_key='dispatch:'||dl.shipping_line_id where dl.idx=p_idx order by dl.shipping_line_id for update of m loop
     -- Preserve the original debit, freeing the canonical key for a later confirmation.
     update public.inventory_movements set reference_key='dispatch-history:'||l.id where id=l.id;
     insert into public.inventory_movements(item_id,area,quantity_delta,kind,reference_key,note,effective_date,created_by)
     values(l.item_id,'FG',-l.quantity_delta,'SHIPMENT','dispatch-reversal:'||l.id,'Reversal '||p_idx||' ['||v_history||']: '||btrim(p_reason),v_now,auth.uid());
   end loop;
   delete from public.inventory_dispatch_lines where idx=p_idx;
   delete from public.inventory_dispatches where idx=p_idx;
 end if;
 return p_idx;
end $$;
revoke all on function rls_internal.inventory_revise_dispatch(text,timestamptz,date,text,date,text) from public,anon;
grant execute on function rls_internal.inventory_revise_dispatch(text,timestamptz,date,text,date,text) to authenticated;
create or replace function public.inventory_revise_dispatch(p_idx text,p_confirmed_at timestamptz,p_old_date date,p_action text,p_date date,p_reason text)
returns text language sql security invoker set search_path='' as $$ select rls_internal.inventory_revise_dispatch(p_idx,p_confirmed_at,p_old_date,p_action,p_date,p_reason) $$;
revoke all on function public.inventory_revise_dispatch(text,timestamptz,date,text,date,text) from public,anon;
grant execute on function public.inventory_revise_dispatch(text,timestamptz,date,text,date,text) to authenticated;

