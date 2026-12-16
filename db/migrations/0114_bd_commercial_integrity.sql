-- 0114: enforce commercial integrity at the database boundary. No data backfill.
-- Direct application-client bid inserts are disallowed; the existing authorized
-- SECURITY DEFINER proposal transition owns submission. Legacy privileged imports
-- remain possible. Existing records are not changed.
alter table public.bd_bids enable row level security;
drop policy if exists bd_require_approved_submission on public.bd_bids;
create policy bd_require_approved_submission on public.bd_bids as restrictive for insert to authenticated with check(false);

-- Prevent changes to recorded approved submissions (including cost line edits).
create or replace function public.bd_guard_frozen_bid() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare bid uuid;
begin
 if tg_table_name='bd_bids' then bid:=old.id;
 elsif tg_op='INSERT' then bid:=new.bid_id;
 else bid:=old.bid_id; end if;
 if exists(select 1 from public.bd_proposal_drafts d where d.submitted_bid_id=bid and d.status='submitted') then
   raise exception 'Submitted proposal is frozen; create a new revision';
 end if;
 if tg_table_name='bd_bid_cost_lines' and tg_op='UPDATE' then
   if exists(select 1 from public.bd_proposal_drafts d where d.submitted_bid_id=new.bid_id and d.status='submitted') then
     raise exception 'Submitted proposal breakdown is frozen';
   end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
drop trigger if exists bd_frozen_bid_guard on public.bd_bids;
create trigger bd_frozen_bid_guard before update or delete on public.bd_bids for each row execute function public.bd_guard_frozen_bid();
drop trigger if exists bd_frozen_cost_guard on public.bd_bid_cost_lines;
create trigger bd_frozen_cost_guard before insert or update or delete on public.bd_bid_cost_lines for each row execute function public.bd_guard_frozen_bid();

-- An unresolved RFI needs exactly one unchanged, linked disposition in the frozen
-- register. For qualifications use the exact title in the appropriate client field.
-- For an accepted risk, the reviewed amount must be in the explicit allowances
-- bucket, not automatically assumed to be covered by general contingency.
create or replace function public.bd_guard_proposal_approval() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare r public.bd_precon_records%rowtype; k public.bd_precon_records%rowtype; n integer; allocated numeric:=0; matched_allowance numeric; frozen_records jsonb;
begin
 if new.status not in ('approved','submitted') or new.status=old.status then return new; end if;
 if coalesce((new.snapshot#>>'{rollup,missing}')::numeric,-1)<>0 or coalesce((new.snapshot#>>'{rollup,selfPending}')::numeric,-1)<>0 then
   raise exception 'Freeze a complete estimate with no unpriced scope before approval';
 end if;
 frozen_records:=case when jsonb_typeof(new.snapshot->'records')='array' then new.snapshot->'records' else '[]'::jsonb end;
 for r in select * from public.bd_precon_records where opportunity_id=new.opportunity_id and kind='rfi' and status in ('open','issued') loop
   if not exists(select 1 from jsonb_array_elements(frozen_records) f where f->>'id'=r.id::text and (f->>'updated_at')::timestamptz=r.updated_at and f->>'status'=r.status) then
     raise exception 'Unresolved RFI % is absent or changed in the frozen draft; review and refreeze',r.title;
   end if;
   n:=0;matched_allowance:=0;
   for k in select * from public.bd_precon_records where opportunity_id=new.opportunity_id and reference='RFI:'||r.id::text and ((kind in ('assumption','exclusion') and status='verified') or (kind='risk' and status='accepted' and allowance>0)) loop
     if not exists(select 1 from jsonb_array_elements(frozen_records) f where f->>'id'=k.id::text and (f->>'updated_at')::timestamptz=k.updated_at and f->>'kind'=k.kind and f->>'status'=k.status and f->>'reference'=k.reference) then continue; end if;
     if k.kind='assumption' and strpos(coalesce(new.snapshot#>>'{clientDocument,clarifications}',''),k.title)>0 then n:=n+1;
     elsif k.kind='exclusion' and strpos(coalesce(new.snapshot#>>'{clientDocument,exclusions}',''),k.title)>0 then n:=n+1;
     elsif k.kind='risk' then n:=n+1;matched_allowance:=matched_allowance+k.allowance;end if;
   end loop;
   if n<>1 then raise exception 'RFI % requires one verified client qualification/exclusion or accepted priced allowance; review and refreeze',r.title; end if;
   allocated:=allocated+matched_allowance;
 end loop;
 if allocated>coalesce((new.snapshot#>>'{rollup,allowances}')::numeric,0) then raise exception 'Linked RFI allowances exceed frozen explicit estimate allowances'; end if;
 return new;
end $$;
drop trigger if exists bd_proposal_approval_guard on public.bd_proposal_drafts;
create trigger bd_proposal_approval_guard before update of status on public.bd_proposal_drafts for each row execute function public.bd_guard_proposal_approval();

-- Known printed totals must reconcile at the cent, and confirmation requires a
-- recorded actual quote total. No tolerance or unknown-total approval.
create or replace function public.rfp_guard_quote_tieout() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare actual numeric; priced integer;
begin
 if new.lines_confirmed_at is null then return new; end if;
 select count(amount),round(coalesce(sum(amount),0),2) into priced,actual from public.rfp_bid_lines where bidder_id=new.id;
 if new.printed_total is null or priced=0 or round(new.printed_total,2) is distinct from actual then
   raise exception 'Quote total must reconcile exactly to $0.00 difference before confirmation';
 end if;
 return new;
end $$;
drop trigger if exists rfp_exact_quote_tieout on public.rfp_bidders;
create trigger rfp_exact_quote_tieout before insert or update of lines_confirmed_at,printed_total on public.rfp_bidders for each row execute function public.rfp_guard_quote_tieout();

create or replace function public.import_bd_quote(p_opp_id uuid,p_bidder_id uuid,p_mapping jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare
  s public.bid_sheets%rowtype; b public.rfp_bidders%rowtype;
  v_import uuid; v_est_bidder uuid; v_sec text; v_count integer; v_map_count integer;
begin
  if auth.uid() is null or coalesce(public.current_user_role()::text,'') <> 'phil' then raise exception 'Not authorized'; end if;
  select * into s from public.bid_sheets where opportunity_id=p_opp_id for update;
  if not found then raise exception 'Start the estimate first'; end if;
  select * into b from public.rfp_bidders where id=p_bidder_id for update;
  if not found or b.lines_confirmed_at is null or b.status not in ('received','carried') then raise exception 'A confirmed received quote is required'; end if;
  if not exists(select 1 from public.rfp_rounds r where r.id=b.round_id and r.opportunity_id=p_opp_id) then raise exception 'Quote belongs to another opportunity'; end if;
  if exists(select 1 from public.bd_quote_imports where sheet_id=s.id and source_rfp_bidder_id=b.id) then raise exception 'Quote already imported; create a new round for a revised quote'; end if;
  if jsonb_typeof(p_mapping) <> 'object' then raise exception 'Mapping required'; end if;
  perform id from public.rfp_bid_lines where bidder_id=b.id for share;
  if b.printed_total is null or round(b.printed_total,2) is distinct from (select round(coalesce(sum(amount),0),2) from public.rfp_bid_lines where bidder_id=b.id) then raise exception 'Quote total must reconcile exactly before import'; end if;
  select count(*) into v_count from public.rfp_bid_lines where bidder_id=b.id and amount is not null;
  select count(*) into v_map_count from jsonb_each_text(p_mapping);
  if v_count=0 or v_map_count<>v_count or exists(
    select 1 from public.rfp_bid_lines l where l.bidder_id=b.id and l.amount is not null and not(p_mapping ? l.id::text)
  ) then raise exception 'Review every priced line'; end if;
  if exists(select 1 from jsonb_each_text(p_mapping) m where m.value is null or
    (m.value <> 'skip' and not exists(select 1 from public.bid_sheet_lines l where l.sheet_id=s.id and l.id::text=m.value))) then
    raise exception 'Map each line to this estimate or explicitly skip it';
  end if;
  if not exists(select 1 from jsonb_each_text(p_mapping) m where m.value <> 'skip') then raise exception 'Map at least one priced line'; end if;
  if exists(
    select 1 from public.rfp_bid_lines q join public.bid_sheet_lines l on l.id::text=p_mapping->>q.id::text and l.sheet_id=s.id
    where q.bidder_id=b.id and q.amount is not null group by l.id having sum(q.amount)<0
  ) then raise exception 'A mapped estimate line totals a negative amount; resolve the discount basis first'; end if;
  -- Refuse to count the same firm twice, including an older imported revision.
  if exists(select 1 from public.bid_sheet_bidders eb where eb.sheet_id=s.id and lower(btrim(eb.name))=lower(btrim(b.firm))
    and eb.section in (select distinct l.section from public.bid_sheet_lines l join jsonb_each_text(p_mapping) m on l.id::text=m.value where l.sheet_id=s.id)
    ) then
    raise exception 'This firm already has an estimate bidder in a mapped section; reconcile the old pricing before importing a revision';
  end if;
  insert into public.bd_quote_imports(sheet_id,source_rfp_bidder_id,source_confirmed_at,source_snapshot)
    values(s.id,b.id,b.lines_confirmed_at,jsonb_build_object('bidder',to_jsonb(b),'mapping',p_mapping,'lines',
      (select coalesce(jsonb_agg(to_jsonb(q) order by q.sort_order),'[]'::jsonb) from public.rfp_bid_lines q where q.bidder_id=b.id)))
    returning id into v_import;
  for v_sec in select distinct l.section from public.bid_sheet_lines l join jsonb_each_text(p_mapping) m on l.id::text=m.value where l.sheet_id=s.id loop
    insert into public.bid_sheet_bidders(company_id,sheet_id,section,name,status,sort,contact,email,notes,source_rfp_bidder_id)
      values(s.company_id,s.id,v_sec,b.firm,'received',
        (select coalesce(max(sort),0)+100 from public.bid_sheet_bidders where sheet_id=s.id and section=v_sec),
        b.contact_name,b.contact_email,'Imported confirmed quote; review scope and carry basis.',b.id)
      returning id into v_est_bidder;
    insert into public.bid_sheet_bids(company_id,line_id,bidder_id,amount,scope)
      select s.company_id,l.id,v_est_bidder,sum(q.amount),'included'
      from public.rfp_bid_lines q join public.bid_sheet_lines l on l.id::text=p_mapping->>q.id::text
      where q.bidder_id=b.id and q.amount is not null and l.sheet_id=s.id and l.section=v_sec group by l.id;
  end loop;
  return v_import;
end $$;
revoke all on function public.import_bd_quote(uuid,uuid,jsonb) from public,anon;
grant execute on function public.import_bd_quote(uuid,uuid,jsonb) to authenticated;
