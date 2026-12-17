-- An explicit awarded buy-side quote may become an unsigned procurement draft.
create table public.bd_handoff_procurement_drafts (
  project_id uuid not null references public.bd_project_handoffs(project_id) on delete cascade,
  bidder_id uuid not null,
  order_id uuid not null unique references public.procurement_orders(id) on delete cascade,
  source_url text not null,
  review_note text not null,
  reviewed_by uuid not null references public.profiles(id),
  reviewed_at timestamptz not null default now(),
  primary key (project_id, bidder_id)
);
alter table public.bd_handoff_procurement_drafts enable row level security;
revoke all on public.bd_handoff_procurement_drafts from public, anon, authenticated;
grant select on public.bd_handoff_procurement_drafts to authenticated;
create policy bd_handoff_procurement_draft_read on public.bd_handoff_procurement_drafts
  for select to authenticated using(public.current_user_role()::text = 'phil');

create function bd_commercial_private.handoff_quote_lines(p_snapshot jsonb, p_bidder uuid)
returns table(scope_code text, scope_name text, quoted_amount numeric)
language sql immutable set search_path = ''
as $$
  with bidders as (
    select item from jsonb_array_elements(coalesce(p_snapshot->'bidders','[]'::jsonb)) as item
  ), selected as (
    select item from bidders where item->>'id' = p_bidder::text
      and nullif(btrim(item->>'name'), '') is not null
      and btrim(item->>'name') !~* '^past bids?([^[:alnum:]]|$)'
  )
  select l->>'code', l->>'name', (q->>'amount')::numeric
  from selected s
  join lateral jsonb_array_elements(coalesce(p_snapshot->'lines','[]'::jsonb)) l on l->>'section' = s.item->>'section'
  join lateral jsonb_array_elements(coalesce(p_snapshot->'bids','[]'::jsonb)) q
    on q->>'line_id' = l->>'id' and q->>'bidder_id' = p_bidder::text
  where l->>'install' = 'sub' and not (l->>'section' = 'D' and l->>'material' = 'owner')
    and (l->>'carry_bidder_id' = p_bidder::text or (
      l->>'carry_bidder_id' is null and l->>'carry' is null and s.item->'carried' = 'true'::jsonb
      and (select count(*) from bidders b where b.item->>'section' = s.item->>'section'
        and b.item->'carried' = 'true'::jsonb) = 1
    ))
    and coalesce(q->>'scope','included') = 'included'
    and (q->>'amount')::numeric > 0
    and nullif(btrim(l->>'name'),'') is not null and nullif(btrim(l->>'code'),'') is not null
$$;

revoke execute on function bd_commercial_private.handoff_quote_lines(jsonb,uuid) from public, anon, authenticated;

create function bd_commercial_private.create_procurement_handoff_draft(
  p_project uuid, p_bidder uuid, p_source text, p_note text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare h public.bd_project_handoffs%rowtype;
declare snapshot jsonb;
declare vendor text;
declare draft uuid;
declare total numeric;
begin
  if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then
    raise exception 'Only a commercial reviewer can create a handoff draft.';
  end if;
  if p_source is null or length(p_source) > 1000 or p_source !~* '^https?://[^[:space:]]+$'
    or p_note is null or length(btrim(p_note)) not between 1 and 2000 then
    raise exception 'Provide the reviewed buy-side quote URL and scope basis.';
  end if;
  select * into h from public.bd_project_handoffs where project_id = p_project for update;
  if not found or h.proposal_draft_id is null or h.awarded_bid_id is null then
    raise exception 'A frozen awarded proposal is required.';
  end if;
  select order_id into draft from public.bd_handoff_procurement_drafts
    where project_id = p_project and bidder_id = p_bidder;
  if found then return draft; end if;

  snapshot := h.package#>'{approved_proposal,snapshot}';
  select btrim(item->>'name') into vendor from jsonb_array_elements(coalesce(snapshot->'bidders','[]'::jsonb)) item
    where item->>'id' = p_bidder::text;
  select sum(quoted_amount) into total from bd_commercial_private.handoff_quote_lines(snapshot,p_bidder);
  if vendor is null or total is null or total <= 0 then
    raise exception 'No explicitly carried vendor quote scope is available for this bidder.';
  end if;

  insert into public.procurement_orders(project_id,vendor_name,description,total_value,status,notes)
  values(p_project,vendor,'Reviewed preconstruction quote scope',total,'draft',
    'Quote source: ' || p_source || E'\nReviewed scope: ' || btrim(p_note))
  returning id into draft;

  insert into public.procurement_order_lines(procurement_order_id,line_no,sort_order,description,extended_price)
  select draft, row_number() over(order by scope_code), row_number() over(order by scope_code),
    scope_code || ' / ' || scope_name, quoted_amount
  from bd_commercial_private.handoff_quote_lines(snapshot,p_bidder);

  insert into public.bd_handoff_procurement_drafts(project_id,bidder_id,order_id,source_url,review_note,reviewed_by)
  values(p_project,p_bidder,draft,p_source,btrim(p_note),auth.uid());
  return draft;
end
$$;

revoke execute on function bd_commercial_private.create_procurement_handoff_draft(uuid,uuid,text,text)
  from public, anon;
grant execute on function bd_commercial_private.create_procurement_handoff_draft(uuid,uuid,text,text)
  to authenticated;

create function public.create_bd_procurement_handoff_draft(p_project uuid,p_bidder uuid,p_source text,p_note text)
returns uuid
language sql security invoker set search_path = ''
as $$
  select bd_commercial_private.create_procurement_handoff_draft(p_project,p_bidder,p_source,p_note)
$$;
revoke execute on function public.create_bd_procurement_handoff_draft(uuid,uuid,text,text) from public, anon;
grant execute on function public.create_bd_procurement_handoff_draft(uuid,uuid,text,text) to authenticated;
