-- Retain every confirmed RFP quote before a rebid overwrites working lines.
create table if not exists public.rfp_bid_versions (
 id uuid primary key default gen_random_uuid(),
 bidder_id uuid not null,round_id uuid not null,opportunity_id uuid,
 confirmed_at timestamptz not null,
 snapshot jsonb not null,
 created_at timestamptz not null default now(),
 unique(bidder_id,confirmed_at)
);
alter table public.rfp_bid_versions enable row level security;
drop policy if exists rfp_bid_versions_read on public.rfp_bid_versions;
create policy rfp_bid_versions_read on public.rfp_bid_versions for select to authenticated using(public.current_user_role()='phil');

create or replace function public.capture_rfp_quote_version(p_bidder_id uuid)
returns void language sql security definer set search_path=public,pg_temp as $$
 insert into public.rfp_bid_versions(bidder_id,round_id,opportunity_id,confirmed_at,snapshot)
 select b.id,b.round_id,r.opportunity_id,b.lines_confirmed_at,jsonb_build_object('bidder',to_jsonb(b),'round',to_jsonb(r),'lines',
  (select coalesce(jsonb_agg(to_jsonb(l) order by l.sort_order,l.id),'[]'::jsonb) from public.rfp_bid_lines l where l.bidder_id=b.id))
 from public.rfp_bidders b join public.rfp_rounds r on r.id=b.round_id
 where b.id=p_bidder_id and b.lines_confirmed_at is not null
 on conflict(bidder_id,confirmed_at) do nothing
$$;
revoke all on function public.capture_rfp_quote_version(uuid) from public,anon,authenticated;
create or replace function public.capture_rfp_quote_trigger()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.lines_confirmed_at is not null and (tg_op='INSERT' or old.lines_confirmed_at is distinct from new.lines_confirmed_at) then
   perform public.capture_rfp_quote_version(new.id);
 end if;
 return new;
end $$;
drop trigger if exists rfp_confirmed_version on public.rfp_bidders;
create trigger rfp_confirmed_version after insert or update of lines_confirmed_at on public.rfp_bidders
 for each row execute function public.capture_rfp_quote_trigger();
-- Backfill only current confirmed records; do not fabricate prior revisions.
do $$ declare b record;begin
 for b in select id from public.rfp_bidders where lines_confirmed_at is not null loop
   perform public.capture_rfp_quote_version(b.id);
 end loop;
end $$;

create or replace function public.replace_rfp_quote_lines(p_bidder_id uuid,p_round_id uuid,p_expected_updated_at timestamptz,p_lines jsonb,p_metadata jsonb)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare b public.rfp_bidders%rowtype; n integer;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into b from public.rfp_bidders where id=p_bidder_id and round_id=p_round_id for update;
 if not found or b.updated_at is distinct from p_expected_updated_at then raise exception 'Bidder changed while the file was being read; review and retry'; end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'No extracted lines'; end if;
 perform public.capture_rfp_quote_version(b.id);
 update public.rfp_bidders set lines_confirmed_at=null where id=b.id;
 delete from public.rfp_bid_lines where bidder_id=b.id;
 insert into public.rfp_bid_lines(bidder_id,package,description,quantity,unit,amount,source_ref,sort_order)
 select b.id,x->>'package',x->>'description',(x->>'quantity')::numeric,x->>'unit',(x->>'amount')::numeric,x->>'source_ref',ordinality::integer-1
 from jsonb_array_elements(p_lines) with ordinality as l(x,ordinality);
 get diagnostics n=row_count;
 update public.rfp_bidders set source_file_name=p_metadata->>'source_file_name',
   printed_total=(p_metadata->>'printed_total')::numeric,extracted_at=now(),extraction_notes=p_metadata->>'extraction_notes',
   defects=array(select jsonb_array_elements_text(coalesce(p_metadata->'defects','[]'::jsonb))),
   status=case when b.status in ('invited','confirmed','at_risk') then 'received' else b.status end,
   wage_basis=coalesce(b.wage_basis,p_metadata->>'wage_basis'),bond_treatment=coalesce(b.bond_treatment,p_metadata->>'bond_treatment'),
   notes=coalesce(b.notes,p_metadata->>'notes')
 where id=b.id;
 return n;
end $$;
revoke all on function public.replace_rfp_quote_lines(uuid,uuid,timestamptz,jsonb,jsonb) from public,anon;
grant execute on function public.replace_rfp_quote_lines(uuid,uuid,timestamptz,jsonb,jsonb) to authenticated;
