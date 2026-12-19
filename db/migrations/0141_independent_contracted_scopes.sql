-- A reviewed scope can hold its own independently approved base/amendment fee.
-- Legacy unscoped fees retain exactly one active base per engagement.
alter table public.service_fee_revisions add column scope_id uuid references public.service_package_scopes(id) on delete restrict;
drop index public.service_fee_active_base;
create unique index service_fee_active_base on public.service_fee_revisions
  (engagement_id,coalesce(scope_id,'00000000-0000-0000-0000-000000000000'::uuid))
  where status='active' and purpose in ('base','amendment');
grant insert(scope_id) on public.service_fee_revisions to authenticated;

create function public.validate_scoped_service_fee()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.scope_id is not null and not exists(select 1 from public.service_package_scopes s
   join public.service_package_versions p on p.id=s.package_version_id
   where s.id=new.scope_id and s.engagement_id=new.engagement_id
     and new.catalog_version_id=any(p.module_ids||s.selected_addons)) then
   raise exception 'Choose a reviewed package scope containing this catalog module.';
 end if;
 return new;
end
$$;
create trigger validate_scoped_service_fee before insert on public.service_fee_revisions
 for each row execute function public.validate_scoped_service_fee();

create or replace function bd_commercial_private.transition_service_fee(
  p_revision uuid, p_action text, p_note text,
  p_signed text default null, p_deposit text default null, p_amanda text default null, p_existing_terms text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rev public.service_fee_revisions%rowtype;
declare engagement public.service_engagements%rowtype;
declare actor uuid := auth.uid();
declare prior public.service_fee_revisions%rowtype;
begin
  if actor is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
  if p_note is null or length(btrim(p_note)) not between 1 and 3000 then raise exception 'A review note is required.'; end if;
  select * into engagement from public.service_engagements
    where id=(select engagement_id from public.service_fee_revisions where id=p_revision) for update;
  select * into rev from public.service_fee_revisions where id=p_revision for update;
  if not found then raise exception 'Fee revision not found.'; end if;
  if rev.purpose='free_screen' and p_action<>'supersede' then raise exception 'A free feasibility draft does not activate contracted production.'; end if;
  if p_action='approve' and rev.status='draft' then
    if rev.budget_cents is null then raise exception 'Complete the verified cost basis before fee approval.'; end if;
    update public.service_fee_revisions set status='approved' where id=p_revision;
  elsif p_action='activate' and rev.status='approved' then
    if coalesce(p_signed,'') !~* '^https?://[^[:space:]]+$' or coalesce(p_deposit,'') !~* '^https?://[^[:space:]]+$' then
      raise exception 'A signed proposal and deposit evidence are required.';
    end if;
    select * into prior from public.service_fee_revisions
      where engagement_id=rev.engagement_id and scope_id is not distinct from rev.scope_id and status='active' and purpose in ('base','amendment');
    if rev.purpose='amendment' and prior.id is null then raise exception 'An amendment requires an active base fee.'; end if;
    if rev.purpose='base' and prior.id is not null then raise exception 'Revise the active base fee through an amendment.'; end if;
    if rev.purpose in ('additional_scope','additional_comments') and prior.id is null then
      raise exception 'Additional service fees require an active base fee.';
    end if;
    if p_existing_terms is not null and (
      rev.purpose<>'additional_comments' or p_existing_terms !~* '^https?://[^[:space:]]+$'
    ) then raise exception 'Existing signed terms apply only to additional comment pricing with evidence.'; end if;
    if engagement.operating_company='AMH' and rev.mode='fixed' and rev.purpose in ('base','amendment')
      and rev.portfolio_id is not null then
      perform id from public.bd_portfolios where id=rev.portfolio_id for no key update;
      if exists (
        select 1 from public.service_fee_revisions locked
        join public.service_catalog_versions old_catalog on old_catalog.id=locked.catalog_version_id
        join public.service_catalog_versions proposed_catalog on proposed_catalog.id=rev.catalog_version_id
        where locked.portfolio_id=rev.portfolio_id and locked.engagement_id<>rev.engagement_id
          and locked.status='active' and locked.mode='fixed' and locked.purpose in ('base','amendment')
          and old_catalog.operating_company=proposed_catalog.operating_company and old_catalog.service_code=proposed_catalog.service_code
          and lower(btrim(old_catalog.name))=lower(btrim(proposed_catalog.name))
          and locked.base_fee_cents<>rev.base_fee_cents
      ) then raise exception 'The first contracted site set this portfolio fixed rate for the same scope.'; end if;
    end if;
    if engagement.operating_company='AMH' and (
      rev.purpose in ('base','additional_scope') or (rev.purpose='additional_comments' and p_existing_terms is null)
      or (rev.purpose='amendment' and (rev.fee_cents>prior.fee_cents or rev.catalog_version_id<>prior.catalog_version_id))
    )
      and coalesce(p_amanda,'') !~* '^https?://[^[:space:]]+$' then
      raise exception 'Amanda approval evidence is required for this new commitment.';
    end if;
    if rev.purpose='amendment' then
      update public.service_fee_revisions set status='superseded' where id=prior.id;
      insert into public.service_fee_events(revision_id,event,note,actor_id)
        values(prior.id,'supersede',btrim(p_note),actor);
    end if;
    update public.service_fee_revisions set status='active' where id=p_revision;
  elsif p_action='supersede' and rev.status in ('draft','approved') then
    update public.service_fee_revisions set status='superseded' where id=p_revision;
  elsif (p_action='approve' and rev.status='approved') or (p_action='activate' and rev.status='active') then
    return p_revision;
  else raise exception 'Invalid fee transition.';
  end if;
  insert into public.service_fee_events(revision_id,event,note,signed_proposal_url,deposit_url,amanda_approval_url,existing_terms_url,actor_id)
    values(p_revision,p_action,btrim(p_note),p_signed,p_deposit,p_amanda,p_existing_terms,actor);
  return p_revision;
end
$$;

alter table public.service_actual_costs add column scope_id uuid references public.service_package_scopes(id) on delete restrict;
alter table public.service_comment_rounds add column scope_id uuid references public.service_package_scopes(id) on delete restrict;
alter table public.service_comment_rounds drop constraint service_comment_rounds_engagement_id_round_number_key;
create unique index service_comment_rounds_scope_round on public.service_comment_rounds
 (engagement_id,coalesce(scope_id,'00000000-0000-0000-0000-000000000000'::uuid),round_number);
grant insert(scope_id) on public.service_actual_costs,public.service_comment_rounds to authenticated;

create or replace function public.validate_service_cost_and_round()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.scope_id is not null and not exists(select 1 from public.service_package_scopes
    where id=new.scope_id and engagement_id=new.engagement_id) then raise exception 'Select a scope from this engagement.'; end if;
  if not exists (select 1 from public.service_fee_revisions
    where engagement_id=new.engagement_id and scope_id is not distinct from new.scope_id and status='active' and purpose in ('base','amendment')) then
    if tg_table_name='service_actual_costs' then
      if not exists(select 1 from public.service_fee_revisions where engagement_id=new.engagement_id and scope_id is not distinct from new.scope_id and purpose='free_screen' and status='draft')
        and not exists(select 1 from public.service_retainer_usage usage
          join public.service_retainer_entitlements entitlement on entitlement.id=usage.entitlement_id
          join public.service_fee_revisions fee on fee.id=entitlement.fee_revision_id
          where new.scope_id is null and usage.engagement_id=new.engagement_id and fee.status='active'
            and usage.period_month=date_trunc('month',new.posted_on)::date) then
        raise exception 'Activate the verified service commitment or record approved retainer allocation or free-screen scope before logging delivery activity.';
      end if;
    else raise exception 'Activate the verified service commitment before logging delivery activity.'; end if;
  end if;
  if tg_table_name='service_comment_rounds' then
    if new.round_number>1 and not exists (select 1 from public.service_comment_rounds
      where engagement_id=new.engagement_id and scope_id is not distinct from new.scope_id and round_number=new.round_number-1) then
      raise exception 'Record earlier comment rounds in sequence.';
    end if;
    if new.round_number>1 and not exists (select 1 from public.service_fee_revisions where id=new.fee_revision_id
      and engagement_id=new.engagement_id and scope_id is not distinct from new.scope_id and status='active' and purpose='additional_comments') then
      raise exception 'Additional rounds require a separate active fee revision.';
    end if;
  end if;
  return new;
end
$$;


alter table public.engineering_deliverable_revisions add column scope_id uuid references public.service_package_scopes(id) on delete restrict;
grant insert(scope_id) on public.engineering_deliverable_revisions to authenticated;
create function public.validate_scoped_engineering_deliverable()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.scope_id is not null and not exists(select 1 from public.service_package_scopes s
   join public.service_package_versions p on p.id=s.package_version_id
   join public.service_catalog_versions c on c.id=any(p.module_ids||s.selected_addons)
   where s.id=new.scope_id and s.engagement_id=new.engagement_id and c.service_code in ('engineering','production')) then
   raise exception 'Select a reviewed scope with engineering or production services.';
 end if;
 return new;
end
$$;
create trigger validate_scoped_engineering_deliverable before insert on public.engineering_deliverable_revisions
 for each row execute function public.validate_scoped_engineering_deliverable();

create or replace function bd_commercial_private.transition_engineering_revision(
  p_revision uuid, p_status text, p_issued_on date default null, p_evidence text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.engineering_deliverable_revisions%rowtype;
declare e public.service_engagements%rowtype;
begin
  if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
  select * into e from public.service_engagements
    where id=(select engagement_id from public.engineering_deliverable_revisions where id=p_revision) for update;
  select * into r from public.engineering_deliverable_revisions where id=p_revision for update;
  if not found then raise exception 'Deliverable revision not found.'; end if;
  if r.status=p_status then return r.id; end if;
  if e.operating_company='AMH' and not exists(select 1 from public.service_fee_revisions
    where engagement_id=e.id and scope_id is not distinct from r.scope_id and status='active' and purpose in ('base','amendment')) then
    raise exception 'Record the signed service authorization and deposit before active engineering delivery.';
  end if;
  if p_status='working' and r.status='draft' then
    if r.stage<>'production' and not exists(select 1 from public.engineering_review_evidence
      where revision_id=r.id and kind='criteria') then raise exception 'EOR criteria approval is required before layout or design starts.'; end if;
  elsif p_status='review' and r.status='working' then
    if r.stage='sixty' and not exists(select 1 from public.engineering_review_evidence
      where revision_id=r.id and kind='eor_sixty') then raise exception 'Record EOR acceptance before the 60 percent review.'; end if;
  elsif p_status='issued' and r.status='review' then
    if p_issued_on is null or p_issued_on>current_date or coalesce(p_evidence,'') !~* '^https?://[^[:space:]]+$' then
      raise exception 'Enter the actual issue date and evidence.';
    end if;
    if (select count(*) from public.engineering_review_evidence where revision_id=r.id
        and kind in ('constructability','qa') and reviewed_on<=p_issued_on)<>2 then
      raise exception 'Independent constructability review and final QA are required before issue.';
    end if;
    if r.stage in ('ninety','final','ifc','as_built') and not exists(select 1 from public.engineering_review_evidence ev
      join public.engineering_deliverable_revisions d on d.id=ev.revision_id
      where d.engagement_id=r.engagement_id and d.scope_id is not distinct from r.scope_id and d.discipline=r.discipline and d.stage='sixty'
        and d.status in ('issued','superseded') and ev.kind='eor_sixty' and ev.reviewed_on<=p_issued_on) then
      raise exception 'A prior issued 60 percent revision with EOR review is required.';
    end if;
    update public.engineering_deliverable_revisions set status='superseded'
      where engagement_id=r.engagement_id and scope_id is not distinct from r.scope_id and document_code=r.document_code and status='issued' and id<>r.id;
  else raise exception 'Invalid engineering revision transition.'; end if;
  update public.engineering_deliverable_revisions set status=p_status,
    issued_on=case when p_status='issued' then p_issued_on end,
    issue_evidence=case when p_status='issued' then p_evidence end where id=p_revision;
  return p_revision;
end
$$;



create or replace function public.freeze_preaward_handoff()
returns trigger language plpgsql set search_path='' as $$
declare eng public.service_engagements%rowtype;
declare finance public.preaward_financial_versions%rowtype;
declare pending_milestones integer;
declare pending_drawings integer;
declare pending_permits integer;
declare pending_utility integer;
declare open_risks integer;
declare proposal_ready boolean;
begin
  select * into eng from public.service_engagements where id=new.engagement_id;
  select * into finance from public.preaward_financial_versions where id=new.financial_version_id and engagement_id=new.engagement_id;
  if eng.id is null or finance.id is null then raise exception 'Choose a reviewed financial version for this engagement.'; end if;
  select count(*) into pending_milestones from public.service_engagement_milestones
    where engagement_id=eng.id and service_code=any(eng.service_codes) and status<>'verified';
  pending_milestones:=pending_milestones+(select count(*) from public.service_scope_work work
    join public.service_package_scopes scope on scope.id=work.scope_id
    where scope.engagement_id=eng.id and work.status<>'verified');
  select count(*) into pending_drawings from public.engineering_deliverable_revisions
    where engagement_id=eng.id and status not in ('issued','superseded');
  if eng.service_codes&&array['engineering','production'] and not exists(select 1 from public.engineering_deliverable_revisions
    where engagement_id=eng.id and status='issued' and (('engineering'=any(eng.service_codes) and stage in ('final','ifc','as_built'))
     or (not ('engineering'=any(eng.service_codes)) and stage='production'))) then pending_drawings:=pending_drawings+1; end if;
  select count(*) into pending_permits from public.service_permits where engagement_id=eng.id and status not in ('approved','closed');
  if 'permitting'=any(eng.service_codes) and not exists(select 1 from public.service_permits where engagement_id=eng.id)
    then pending_permits:=pending_permits+1; end if;
  select count(*) into pending_utility from public.service_interconnection_cases c
    join public.service_permits p on p.id=c.permit_id where p.engagement_id=eng.id and (
      not exists(select 1 from public.service_utility_events ev where ev.case_id=c.id and ev.kind='authorization')
      or exists(select 1 from public.service_utility_requirements r where r.case_id=c.id and required_for_authorization
        and not exists(select 1 from public.service_utility_events ev where ev.requirement_id=r.id and ev.kind='requirement_resolved')));
  select count(*) into open_risks from public.bd_precon_records where opportunity_id=eng.opportunity_id
    and kind in ('risk','rfi') and status not in ('verified','resolved','superseded');
  proposal_ready:=finance.perspective='developer' or exists(select 1 from public.bd_proposal_drafts
    where opportunity_id=eng.opportunity_id and status in ('approved','submitted') and round(price*100)=finance.owner_budget_cents);
  -- Client snapshot stores only owner-facing construction totals and progress counts.
  new.snapshot:=jsonb_build_object('perspective',finance.perspective,'owner_budget_cents',finance.owner_budget_cents,
    'owner_sov',(select jsonb_agg(jsonb_build_object('label',e->>'label','period_month',e->>'period_month','owner_cents',e->'owner_cents')) from jsonb_array_elements(finance.inputs) e),
    'pending_milestones',pending_milestones,'pending_drawings',pending_drawings,'pending_permits',pending_permits,
    'pending_utility',pending_utility,'open_risks',open_risks,'proposal_ready',proposal_ready,
    'readiness',case when pending_milestones+pending_drawings+pending_permits+pending_utility+open_risks=0 and proposal_ready
      then 'reviewed_package' else 'blocked' end);
  return new;
end
$$;
