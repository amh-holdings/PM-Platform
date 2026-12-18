-- A documented historic company-use permission is separate from applicability to a particular estimate line.
create table public.bd_rate_site_applicability(
 id uuid primary key default gen_random_uuid(),opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
 line_id uuid not null references public.bid_sheet_lines(id) on delete restrict,rate_id uuid not null references public.bd_reference_rates(id) on delete restrict,
 min_quantity numeric(16,4) not null check(min_quantity>0),max_quantity numeric(16,4) not null check(max_quantity>=min_quantity),
 scope_note text not null check(length(btrim(scope_note)) between 1 and 2000),exclusions text not null check(length(btrim(exclusions)) between 1 and 2000),
 source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),expires_on date not null check(expires_on>=current_date),
 created_at timestamptz not null default now(),created_by uuid not null default auth.uid() references public.profiles(id)
);
create function public.validate_rate_site_applicability() returns trigger language plpgsql set search_path='' as $$
declare rate public.bd_reference_rates%rowtype;
begin
 select * into rate from public.bd_reference_rates where id=new.rate_id;
 if rate.id is null or not exists(select 1 from public.bid_sheet_lines l join public.bid_sheets s on s.id=l.sheet_id join public.bd_opportunities o on o.id=s.opportunity_id
  where l.id=new.line_id and o.id=new.opportunity_id and l.code=rate.line_code and upper(o.state)=rate.state)
  or not exists(select 1 from public.reference_rates_for_opportunity(new.opportunity_id,rate.state,(current_date-interval '1 year')::date,current_date) r where r.id=new.rate_id) then raise exception 'Choose an eligible same-state company-approved rate for the matching site estimate line';end if;
 if rate.scale_basis='site' and (new.min_quantity<>1 or new.max_quantity<>1) then raise exception 'Per-site observations apply only to one site';end if;
 return new;
end $$;
create trigger rate_site_applicability_validate before insert on public.bd_rate_site_applicability for each row execute function public.validate_rate_site_applicability();
create trigger rate_site_applicability_immutable before update or delete on public.bd_rate_site_applicability for each row execute function public.bd_manifest_immutable();
alter table public.bd_rate_site_applicability enable row level security;
revoke all on public.bd_rate_site_applicability from public,anon,authenticated;
grant select on public.bd_rate_site_applicability to authenticated;
grant insert(opportunity_id,line_id,rate_id,min_quantity,max_quantity,scope_note,exclusions,source_url,expires_on) on public.bd_rate_site_applicability to authenticated;
create policy rate_site_internal on public.bd_rate_site_applicability for all to authenticated using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);
