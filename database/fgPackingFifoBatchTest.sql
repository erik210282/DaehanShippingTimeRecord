begin;
set local jit=off;
do $$
declare p uuid; iid uuid; uid uuid; opts jsonb; opt jsonb; ix text; lid uuid; activity record; baseline numeric; afterqty numeric; ret0 numeric; exp0 numeric; ret1 numeric; exp1 numeric; unpack0 numeric; unpack1 numeric; result text[]; n integer;
begin
 select user_id into uid from public.global_system_admins limit 1;
 perform set_config('request.jwt.claim.sub',uid::text,true);
 select id into p from public.productos where part_number='1752608-20-H';
 select id into iid from public.inventory_items where producto_id=p and category='FG';
 select quantity into baseline from public.inventory_balances where item_id=iid and area='FG';
 select returnable,expendable,unpacked into ret0,exp0,unpack0 from public.inventory_fg_packing_balance() where item_id=iid;
 opts:=rls_internal.shipping_packing_options(p,false);
 select x into opt from jsonb_array_elements(opts) x where x->'materials'->0->>'packing_type'='returnable' and (x->>'pieces_per_box')::numeric=12 limit 1;
 if opt is null then raise exception 'test package missing'; end if;
 foreach ix in array array['FIFO-ROLLBACK-TEST-A','FIFO-ROLLBACK-TEST-B'] loop
  insert into public.shipping_lines(idx,idx_line,producto,cantidad_cajas,primera_etiqueta) values(ix,ix||'-1',p,1,'0001') returning id into lid;
  perform public.shipping_save_packing(ix,jsonb_build_array(jsonb_build_object('line_id',lid,'allocations',jsonb_build_array(jsonb_build_object('boxes',1,'option_id',opt->>'option_id','material_id',opt->'materials'->0->>'id')))));
  for activity in select id from public.actividades where lower(nombre) in ('stage','label','scan','load') order by case lower(nombre) when 'stage' then 1 when 'label' then 2 when 'scan' then 3 else 4 end loop
   insert into public.actividades_realizadas(idx,actividad,estado,productos) values(ix,activity.id::text,'finalizada','[]'::jsonb);
  end loop;
 end loop;
 result:=public.inventory_confirm_dispatch_batch(array['FIFO-ROLLBACK-TEST-A','FIFO-ROLLBACK-TEST-B'],current_date-1);
 if cardinality(result)<>2 then raise exception 'batch confirmation missing'; end if;
 select quantity into afterqty from public.inventory_balances where item_id=iid and area='FG';
 select returnable,expendable,unpacked into ret1,exp1,unpack1 from public.inventory_fg_packing_balance() where item_id=iid;
 if afterqty<>baseline-24 or ret1<>ret0-24 or exp1<>exp0 or unpack1<>unpack0 then raise exception 'packing balance incorrect'; end if;
 select count(*) into n from public.inventory_dispatch_lines where idx in ('FIFO-ROLLBACK-TEST-A','FIFO-ROLLBACK-TEST-B') and jsonb_array_length(packing_allocations->0->'fifo')>0 and (packing_allocations->0->>'fifo_unmatched_pieces')::numeric=0;
 if n<>2 then raise exception 'FIFO trace missing'; end if;
 begin perform public.inventory_confirm_dispatch_batch(array['FIFO-ROLLBACK-TEST-A'],current_date-1);raise exception 'duplicate unexpectedly confirmed';
 exception when others then if sqlerrm not like 'sp_confirmed:%' then raise;end if;end;
 perform set_config('request.jwt.claim.sub','',true);
 begin perform public.inventory_confirm_dispatch_batch(array['FIFO-ROLLBACK-TEST-A'],current_date-1);raise exception 'anonymous unexpectedly allowed';
 exception when others then if sqlerrm<>'ra_denied' then raise;end if;end;
end $$;
select 'PASS: batch deduction, same-type FIFO, pack balances, duplicate and auth protection' as result;
rollback;