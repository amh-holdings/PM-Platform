-- Keep the historical observation intact, and separately record approved company use.
create table public.bd_rate_company_approvals (
  id uuid primary key default gen_random_uuid(),
  rate_id uuid not null references public.bd_reference_rates(id) on delete restrict,
  source_company text not null check(source_company in ('AHC','AMH')),
  eligible_company text not null check(eligible_company in ('AHC','AMH')),
  permission_url text not null check(permission_url ~* '^https?://[^[:space:]]+$'),
  applicability text not null check(length(btrim(applicability)) between 1 and 2000),
  reviewed_on date not null check(reviewed_on<=current_date),
  expires_on date not null check(expires_on>=reviewed_on),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(rate_id,eligible_company,reviewed_on)
);
create function public.validate_rate_company_approval()
returns trigger language plpgsql set search_path='' as $$
begin
  perform id from public.bd_reference_rates where id=new.rate_id for no key update;
  if not found or exists(select 1 from public.bd_rate_company_approvals
    where rate_id=new.rate_id and source_company<>new.source_company) then
    raise exception 'Preserve the documented ownership of the original observation.';
  end if;
  return new;
end
$$;
create trigger validate_rate_company_approval before insert on public.bd_rate_company_approvals
  for each row execute function public.validate_rate_company_approval();
create trigger rate_company_approval_immutable before update or delete on public.bd_rate_company_approvals
  for each row execute function public.bd_manifest_immutable();
alter table public.bd_rate_company_approvals enable row level security;
revoke all on public.bd_rate_company_approvals from public,anon,authenticated;
grant select on public.bd_rate_company_approvals to authenticated;
grant insert(rate_id,source_company,eligible_company,permission_url,applicability,reviewed_on,expires_on)
  on public.bd_rate_company_approvals to authenticated;
create policy rate_company_internal on public.bd_rate_company_approvals for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);

-- Existing AHC opportunities retain access to legacy observations of unrecorded ownership.
-- AMH opportunities require dated, documented company-use approval.
create function public.reference_rates_for_opportunity(p_opportunity uuid,p_state text,p_from date,p_to date)
returns setof public.bd_reference_rates language plpgsql stable set search_path='' as $$
declare company text;
begin
  if public.current_user_role()::text is distinct from 'phil' or auth.uid() is null then
    raise exception 'Not authorized.';
  end if;
  select coalesce((select e.operating_company from public.service_engagements e
    where e.opportunity_id=o.id or (o.project_id is not null and e.project_id=o.project_id)
    order by (e.operating_company='AMH') desc limit 1),'AHC') into company
  from public.bd_opportunities o where o.id=p_opportunity;
  if company is null then raise exception 'Opportunity unavailable.'; end if;
  return query select r.* from public.bd_reference_rates r
    where r.state=p_state and r.in_stats and r.bid_date between p_from and p_to
    and (
      exists(select 1 from public.bd_rate_company_approvals a where a.rate_id=r.id
        and a.eligible_company=company and a.reviewed_on<=current_date and a.expires_on>=current_date)
      or (company='AHC' and not exists(select 1 from public.bd_rate_company_approvals a where a.rate_id=r.id and a.source_company='AMH'))
    ) order by r.bid_date desc,r.id limit 1000;
end
$$;
revoke execute on function public.reference_rates_for_opportunity(uuid,text,date,date) from public,anon;
grant execute on function public.reference_rates_for_opportunity(uuid,text,date,date) to authenticated;
