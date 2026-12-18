-- Draft zero-fee feasibility records share the existing catalog and commercial history,
-- while active commitments still require a positive contracted fee and existing approval gates.
alter table public.service_fee_revisions drop constraint service_fee_revisions_purpose_check;
alter table public.service_fee_revisions add constraint service_fee_revisions_purpose_check
  check(purpose in ('base','amendment','additional_scope','additional_comments','free_screen'));
alter table public.service_fee_revisions drop constraint service_fee_revisions_base_fee_cents_check;
alter table public.service_fee_revisions add constraint service_fee_revisions_base_fee_cents_check
  check(base_fee_cents between 0 and 100000000000);
alter table public.service_fee_revisions drop constraint service_fee_revisions_fee_cents_check;
alter table public.service_fee_revisions add constraint service_fee_revisions_fee_cents_check
  check((purpose='free_screen' and fee_cents=0 and base_fee_cents=0 and jurisdiction_cents=0 and complexity_cents=0
    and mode='fixed' and status in ('draft','superseded')) or (purpose<>'free_screen' and fee_cents>0 and base_fee_cents>0));
create function public.validate_free_screen()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.purpose='free_screen' and not exists(select 1 from public.service_engagements e
    join public.service_catalog_versions c on c.id=new.catalog_version_id
    where e.id=new.engagement_id and e.operating_company='AMH' and c.operating_company='AMH'
      and c.service_code='feasibility' and 'feasibility'=any(e.service_codes)) then
    raise exception 'The zero-fee draft is available only for scoped AMH feasibility.';
  end if;
  return new;
end
$$;
create trigger free_screen_scope before insert on public.service_fee_revisions for each row execute function public.validate_free_screen();

create table public.service_retainer_entitlements (
  id uuid primary key default gen_random_uuid(),
  fee_revision_id uuid not null references public.service_fee_revisions(id) on delete restrict,
  unit text not null check(unit in ('hours','bids','projects')),
  monthly_limit numeric(12,2) not null check(monthly_limit between .01 and 1000000),
  starts_month date not null check(extract(day from starts_month)=1),
  agreement_url text not null check(agreement_url ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(fee_revision_id,unit),
  check(unit='hours' or monthly_limit=trunc(monthly_limit))
);
create function public.validate_retainer_entitlement()
returns trigger language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.service_fee_revisions where id=new.fee_revision_id
    and mode='retainer' and status='active' and purpose in ('base','amendment') and portfolio_id is not null) then
    raise exception 'Capacity must belong to an active approved portfolio retainer.';
  end if;
  return new;
end
$$;
create trigger retainer_entitlement_validate before insert on public.service_retainer_entitlements
  for each row execute function public.validate_retainer_entitlement();
create trigger retainer_entitlement_immutable before update or delete on public.service_retainer_entitlements
  for each row execute function public.bd_manifest_immutable();

create table public.service_retainer_usage (
  id uuid primary key default gen_random_uuid(),
  entitlement_id uuid not null references public.service_retainer_entitlements(id) on delete restrict,
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  period_month date not null check(extract(day from period_month)=1),
  task text not null check(length(btrim(task)) between 1 and 180),
  assigned_to text not null check(length(btrim(assigned_to)) between 1 and 150),
  due_on date,
  planned_units numeric(12,2) check(planned_units between .01 and 1000000),
  actual_units numeric(12,2) check(actual_units between 0 and 1000000),
  plan_id uuid unique references public.service_retainer_usage(id) on delete restrict,
  traditional_hours numeric(10,2) check(traditional_hours between 0 and 1000000),
  assisted_hours numeric(10,2) check(assisted_hours between 0 and 1000000),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  source_ref text not null check(length(btrim(source_ref)) between 1 and 100),
  overage_approval_url text check(overage_approval_url ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(entitlement_id,engagement_id,period_month,source_ref),
  check((planned_units is not null and actual_units is null and plan_id is null)
     or (planned_units is null and actual_units is not null and plan_id is not null))
);
create function public.validate_retainer_usage()
returns trigger language plpgsql security definer set search_path='' as $$
declare entitlement public.service_retainer_entitlements%rowtype;
declare revision public.service_fee_revisions%rowtype;
declare engagement public.service_engagements%rowtype;
declare owner_company text;
declare linked_portfolio uuid;
declare reserved numeric;
declare previous_plan numeric:=0;
begin
  if public.current_user_role()::text is distinct from 'phil' or auth.uid() is null then raise exception 'Not authorized.'; end if;
  select * into entitlement from public.service_retainer_entitlements where id=new.entitlement_id for update;
  select * into revision from public.service_fee_revisions where id=entitlement.fee_revision_id;
  select * into engagement from public.service_engagements where id=new.engagement_id;
  select operating_company into owner_company from public.service_engagements where id=revision.engagement_id;
  select portfolio_id into linked_portfolio from public.bd_opportunities
    where id=engagement.opportunity_id or (engagement.project_id is not null and project_id=engagement.project_id)
    order by id limit 1;
  if revision.id is null or revision.status<>'active' or revision.portfolio_id is null or linked_portfolio is distinct from revision.portfolio_id
    or engagement.operating_company is distinct from owner_company then raise exception 'Use capacity only for an engagement of the contracted portfolio and company.'; end if;
  if new.period_month<entitlement.starts_month or new.period_month>=(entitlement.starts_month+make_interval(months=>revision.term_months))::date then
    raise exception 'Usage period falls outside the retainer term.';
  end if;
  if entitlement.unit<>'hours' and coalesce(new.planned_units,new.actual_units)<>trunc(coalesce(new.planned_units,new.actual_units)) then
    raise exception 'Bid and project entitlements require whole units.';
  end if;
  if new.plan_id is not null then
    select planned_units into previous_plan from public.service_retainer_usage
      where id=new.plan_id and entitlement_id=new.entitlement_id and engagement_id=new.engagement_id
        and period_month=new.period_month and planned_units is not null;
    if not found then raise exception 'Select a planned assignment from this period and engagement.'; end if;
  end if;
  select coalesce(sum(coalesce(actual.actual_units,plan.planned_units)),0) into reserved
    from public.service_retainer_usage plan left join public.service_retainer_usage actual on actual.plan_id=plan.id
    where plan.entitlement_id=new.entitlement_id and plan.period_month=new.period_month and plan.planned_units is not null;
  if reserved-previous_plan+coalesce(new.planned_units,new.actual_units)>entitlement.monthly_limit and new.overage_approval_url is null then
    raise exception 'Monthly entitlement exceeded; documented overage approval is required.';
  end if;
  return new;
end
$$;
revoke execute on function public.validate_retainer_usage() from public,anon,authenticated;
create trigger validate_retainer_usage before insert on public.service_retainer_usage
  for each row execute function public.validate_retainer_usage();
create trigger retainer_usage_immutable before update or delete on public.service_retainer_usage
  for each row execute function public.bd_manifest_immutable();

do $$ declare t text; begin
  foreach t in array array['service_retainer_entitlements','service_retainer_usage'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy retainer_internal on public.%I for all to authenticated using(public.current_user_role()::text=''phil'') with check(public.current_user_role()::text=''phil'' and auth.uid()=created_by)',t);
  end loop;
end $$;
grant insert(fee_revision_id,unit,monthly_limit,starts_month,agreement_url) on public.service_retainer_entitlements to authenticated;
grant insert(entitlement_id,engagement_id,period_month,task,assigned_to,due_on,planned_units,actual_units,plan_id,
  traditional_hours,assisted_hours,source_url,source_ref,overage_approval_url) on public.service_retainer_usage to authenticated;

create or replace function public.validate_service_cost_and_round()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.service_fee_revisions
    where engagement_id=new.engagement_id and status='active' and purpose in ('base','amendment')) then
    if tg_table_name='service_actual_costs' then
      if not exists(select 1 from public.service_fee_revisions where engagement_id=new.engagement_id and purpose='free_screen' and status='draft')
        and not exists(select 1 from public.service_retainer_usage usage
          join public.service_retainer_entitlements entitlement on entitlement.id=usage.entitlement_id
          join public.service_fee_revisions fee on fee.id=entitlement.fee_revision_id
          where usage.engagement_id=new.engagement_id and fee.status='active'
            and usage.period_month=date_trunc('month',new.posted_on)::date) then
        raise exception 'Activate the verified service commitment or record approved retainer allocation or free-screen scope before logging delivery activity.';
      end if;
    else raise exception 'Activate the verified service commitment before logging delivery activity.'; end if;
  end if;
  if tg_table_name='service_comment_rounds' then
    if new.round_number>1 and not exists (select 1 from public.service_comment_rounds
      where engagement_id=new.engagement_id and round_number=new.round_number-1) then
      raise exception 'Record earlier comment rounds in sequence.';
    end if;
    if new.round_number>1 and not exists (select 1 from public.service_fee_revisions where id=new.fee_revision_id
      and engagement_id=new.engagement_id and status='active' and purpose='additional_comments') then
      raise exception 'Additional rounds require a separate active fee revision.';
    end if;
  end if;
  return new;
end
$$;

