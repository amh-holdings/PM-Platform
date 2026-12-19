-- A Rapid AMH price may only be approved after an authorized reviewer has
-- verified source evidence for each frozen carried line and commercial basis.
create table public.bd_rapid_price_reviews (
  draft_id uuid not null references public.bd_proposal_drafts(id) on delete restrict,
  line_index integer not null check(line_index>=0),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  review_note text not null check(length(btrim(review_note)) between 1 and 2000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key(draft_id,line_index)
);
alter table public.bd_rapid_price_reviews enable row level security;
revoke all on public.bd_rapid_price_reviews from public,anon,authenticated;
grant select on public.bd_rapid_price_reviews to authenticated;
grant insert(draft_id,line_index,source_url,review_note) on public.bd_rapid_price_reviews to authenticated;
create policy rapid_price_review_internal on public.bd_rapid_price_reviews for all to authenticated
  using(public.current_user_role()::text='phil')
  with check(public.current_user_role()::text='phil' and created_by=auth.uid());
create function public.validate_rapid_price_review() returns trigger language plpgsql security definer set search_path='' as $$
declare proposal public.bd_proposal_drafts%rowtype;
declare entry jsonb;
begin
  if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized';end if;
  select * into proposal from public.bd_proposal_drafts where id=new.draft_id for update;
  if proposal.id is null or proposal.status not in ('draft','review') then
    raise exception 'Review requires an unapproved frozen draft';
  end if;
  if jsonb_typeof(proposal.snapshot->'prices') is distinct from 'array' then
    raise exception 'Frozen price lines are missing';
  end if;
  -- Index zero covers GC, escalation, contingency, margin and other inputs.
  if new.line_index=0 then return new;end if;
  entry:=proposal.snapshot->'prices'->(new.line_index-1);
  if entry is null or entry#>>'{price,status}' is distinct from 'priced' then
    raise exception 'Choose a priced frozen line';
  end if;
  return new;
end $$;
revoke execute on function public.validate_rapid_price_review() from public,anon,authenticated;
create trigger rapid_price_review_validate before insert on public.bd_rapid_price_reviews for each row execute function public.validate_rapid_price_review();
create trigger rapid_price_review_immutable before update or delete on public.bd_rapid_price_reviews for each row execute function public.bd_manifest_immutable();

create function public.gate_rapid_proposal_price_review() returns trigger language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.service_engagements e left join public.bd_opportunities o on o.id=new.opportunity_id
    where e.operating_company='AMH' and e.engagement_type='rapid_precon'
      and (e.opportunity_id=new.opportunity_id or (o.project_id is not null and e.project_id=o.project_id))) then return new;end if;
  if not public.can_access_rapid_opportunity(new.opportunity_id) then raise exception 'Not authorized';end if;
  if new.status not in ('approved','submitted') or new.status=old.status then return new;end if;
  if jsonb_typeof(new.snapshot->'prices') is distinct from 'array' or jsonb_array_length(new.snapshot->'prices')=0
    or exists(select 1 from jsonb_array_elements(new.snapshot->'prices') p where p#>>'{price,status}' is null or p#>>'{price,status}' not in ('priced','excluded')
      or jsonb_typeof(p#>'{price,amount}') is distinct from 'number'
      or (p#>>'{price,amount}')::numeric<0 or (p#>>'{price,status}'='excluded' and (p#>>'{price,amount}')::numeric<>0)) then
    raise exception 'Complete frozen price lines required';
  end if;
  if not exists(select 1 from public.bd_rapid_price_reviews where draft_id=new.id and line_index=0)
    or exists(select 1 from jsonb_array_elements(new.snapshot->'prices') with ordinality p(entry,n)
      where p.entry#>>'{price,status}'='priced' and not exists(select 1 from public.bd_rapid_price_reviews r where r.draft_id=new.id and r.line_index=p.n)) then
    raise exception 'Review evidence required for each frozen price line and commercial basis';
  end if;
  return new;
end $$;
create trigger rapid_proposal_price_guard before update of status on public.bd_proposal_drafts for each row execute function public.gate_rapid_proposal_price_review();
