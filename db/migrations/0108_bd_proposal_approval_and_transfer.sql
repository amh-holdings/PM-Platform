-- Proposal snapshots do not enter bd_bids until the actual submission.
-- New flow is additive; legacy manually recorded bids retain their history.
-- Transaction is owned by scripts/db/migrate.mjs.
create table if not exists public.bd_proposal_drafts (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bd_opportunities(id) on delete cascade,
  status text not null default 'draft' check(status in ('draft','review','approved','submitted','superseded')),
  revision_type text not null check(revision_type in ('indicative','final','bafo')),
  price numeric(14,2) not null check(price > 0),
  margin_pct numeric(6,2),
  equipment_basis text not null check(equipment_basis in ('epc_furnished','owner_furnished','partial')),
  expected_decision_date date,
  exclusions text,
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
  breakdown jsonb not null check(jsonb_typeof(breakdown)='array'),
  proposal_url text,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  submitted_on date,
  submitted_bid_id uuid unique references public.bd_bids(id) on delete set null,
  check(revision_type='indicative' or expected_decision_date is not null)
);
create index if not exists bd_proposal_drafts_opp_idx on public.bd_proposal_drafts(opportunity_id,created_at desc);
alter table public.bd_proposal_drafts enable row level security;
drop policy if exists bd_proposal_drafts_read on public.bd_proposal_drafts;
create policy bd_proposal_drafts_read on public.bd_proposal_drafts for select to authenticated
  using(public.current_user_role() in ('phil','bd'));
drop policy if exists bd_proposal_drafts_insert on public.bd_proposal_drafts;
create policy bd_proposal_drafts_insert on public.bd_proposal_drafts for insert to authenticated
  with check(public.current_user_role() in ('phil','bd') and status='draft' and created_by=auth.uid()
    and approved_by is null and approved_at is null and submitted_on is null and submitted_bid_id is null);
-- There are deliberately no update/delete policies: only the restricted
-- transition function changes status. The price, inputs and breakdown stay frozen.
create or replace function public.transition_bd_proposal(
  p_draft_id uuid, p_action text, p_submitted_on date default null, p_proposal_url text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d public.bd_proposal_drafts%rowtype;
  o public.bd_opportunities%rowtype;
  v_role text := public.current_user_role()::text;
  v_actor uuid := auth.uid();
  v_bid uuid;
  v_total numeric;
begin
  if v_actor is null or coalesce(v_role,'') not in ('phil','bd') then raise exception 'Not authorized'; end if;
  select * into d from public.bd_proposal_drafts where id=p_draft_id for update;
  if not found then raise exception 'Proposal snapshot not found'; end if;
  select * into o from public.bd_opportunities where id=d.opportunity_id for update;
  if not found then raise exception 'Opportunity not found'; end if;
  if p_action='submit' and d.status='submitted' and d.submitted_bid_id is not null then
    return d.submitted_bid_id;
  end if;
  if o.stage not in ('lead','bidding','submitted','shortlist') then raise exception 'Opportunity is closed'; end if;
  if p_action='review' and d.status='draft' then
    update public.bd_proposal_drafts set status='review' where id=d.id;
  elsif p_action='approve' and d.status='review' then
    if v_role <> 'phil' then raise exception 'Authorized approval required'; end if;
    update public.bd_proposal_drafts set status='approved',approved_by=v_actor,approved_at=now() where id=d.id;
  elsif p_action='supersede' and d.status in ('draft','review','approved') then
    if d.status='approved' and v_role <> 'phil' then raise exception 'Authorized approval required'; end if;
    update public.bd_proposal_drafts set status='superseded' where id=d.id;
  elsif p_action='submit' and d.status='approved' then
    if p_submitted_on is null or p_submitted_on > (now() at time zone 'America/New_York')::date
      or p_proposal_url is null or p_proposal_url !~* '^https?://' then
      raise exception 'Actual submission date and proposal link required';
    end if;
    select coalesce(sum((x->>'amount')::numeric),0) into v_total from jsonb_array_elements(d.breakdown) x;
    if v_total <> d.price then raise exception 'Frozen breakdown does not reconcile to price'; end if;
    insert into public.bd_bids(opportunity_id,revision_type,submitted_on,price,margin_pct,equipment_basis,exclusions,proposal_url,notes,created_by)
      values(o.id,d.revision_type,p_submitted_on,d.price,d.margin_pct,d.equipment_basis,d.exclusions,p_proposal_url,'Approved proposal snapshot',v_actor)
      returning id into v_bid;
    insert into public.bd_bid_cost_lines(bid_id,category,label,amount,source_file,source_row)
      select v_bid,x->>'category',x->>'label',(x->>'amount')::numeric,'Approved proposal snapshot',ordinality::integer
      from jsonb_array_elements(d.breakdown) with ordinality as lines(x,ordinality);
    update public.bd_opportunities set stage=case when d.revision_type='bafo' or o.stage='shortlist' then 'shortlist' else 'submitted' end,
      next_follow_up_date=p_submitted_on+7,expected_decision_date=coalesce(d.expected_decision_date,o.expected_decision_date) where id=o.id;
    update public.bd_companies set relationship_stage=case when relationship_stage='active_client' then relationship_stage else 'bid_proposal' end,
      next_touch_date=greatest(next_touch_date,p_submitted_on+7) where id=o.company_id;
    insert into public.bd_activities(company_id,opportunity_id,activity_type,occurred_on,notes,logged_by)
      values(o.company_id,o.id,'email',p_submitted_on,'Approved '||d.revision_type||' proposal submitted: $'||d.price::text,v_actor);
    update public.bd_proposal_drafts set status='submitted',submitted_on=p_submitted_on,submitted_bid_id=v_bid,proposal_url=p_proposal_url where id=d.id;
    return v_bid;
  else raise exception 'Invalid proposal transition';
  end if;
  return d.id;
end $$;
revoke all on function public.transition_bd_proposal(uuid,text,date,text) from public, anon;
grant execute on function public.transition_bd_proposal(uuid,text,date,text) to authenticated;

-- A won opportunity is locked during project creation. Either both records
-- are written or neither is. Repeated requests return the existing project.
create or replace function public.transfer_bd_project(
  p_opp_id uuid,p_name text,p_client text,p_contract numeric,p_mw numeric,p_zip text,p_ntp date,p_cod date
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.bd_opportunities%rowtype; v_project uuid;
begin
  if auth.uid() is null or coalesce(public.current_user_role()::text,'') <> 'phil' then raise exception 'Not authorized'; end if;
  select * into o from public.bd_opportunities where id=p_opp_id for update;
  if not found then raise exception 'Opportunity not found'; end if;
  if o.project_id is not null then return o.project_id; end if;
  if o.stage <> 'won' then raise exception 'Only a won opportunity can transfer'; end if;
  if nullif(btrim(p_name),'') is null or p_contract < 0 or p_mw < 0 then raise exception 'Invalid project details'; end if;
  insert into public.projects(name,client,status,contract_value,dc_capacity_mw,zip_code,ntp_date,cod_date)
    values(p_name,p_client,'Planning',p_contract,p_mw,p_zip,p_ntp,p_cod) returning id into v_project;
  update public.bd_opportunities set project_id=v_project where id=o.id;
  return v_project;
end $$;
revoke all on function public.transfer_bd_project(uuid,text,text,numeric,numeric,text,date,date) from public, anon;
grant execute on function public.transfer_bd_project(uuid,text,text,numeric,numeric,text,date,date) to authenticated;
