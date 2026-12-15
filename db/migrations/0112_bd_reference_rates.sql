-- Verified historical buy-side observations, kept separately from submitted
-- client prices. Existing Claude Master Bid Sheet data must be reconciled/imported.
create table if not exists public.bd_reference_rates (
 id uuid primary key default gen_random_uuid(),
 state text not null check(state ~ '^[A-Z]{2}$'),
 line_code text not null check(length(btrim(line_code))>0),
 scope text not null check(length(btrim(scope))>0),
 firm text not null,
 source_project text not null,
 bid_date date not null,
 scale_basis text not null check(scale_basis in ('mwdc','mwac','site','lf')),
 scale_quantity numeric(16,4) not null check(scale_quantity>0),
 amount numeric(16,2) not null check(amount>=0),
 wage_basis text not null,
 source_url text not null check(source_url ~* '^https?://'),
 source_ref text not null,
 in_stats boolean not null default false,
 notes text,
 created_at timestamptz not null default now(),
 created_by uuid default auth.uid() references public.profiles(id),
 check(scale_basis<>'site' or scale_quantity=1)
);
create unique index if not exists bd_reference_rates_source_idx on public.bd_reference_rates(source_url,source_ref,line_code,scale_basis);
create index if not exists bd_reference_rates_lookup_idx on public.bd_reference_rates(state,line_code,scale_basis,bid_date desc);
alter table public.bd_reference_rates enable row level security;
drop policy if exists bd_reference_rates_read on public.bd_reference_rates;
create policy bd_reference_rates_read on public.bd_reference_rates for select to authenticated using(public.current_user_role()='phil');
drop policy if exists bd_reference_rates_insert on public.bd_reference_rates;
create policy bd_reference_rates_insert on public.bd_reference_rates for insert to authenticated with check(public.current_user_role()='phil');
-- Existing observations are immutable. An eligibility correction retains the source.
drop policy if exists bd_reference_rates_update on public.bd_reference_rates;
create policy bd_reference_rates_update on public.bd_reference_rates for update to authenticated using(public.current_user_role()='phil') with check(public.current_user_role()='phil');

create or replace function public.bd_reference_rate_immutable()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if (to_jsonb(new)-'in_stats') is distinct from (to_jsonb(old)-'in_stats') then
   raise exception 'Preserve the original pricing observation; only benchmark eligibility can change';
 end if;
 return new;
end $$;
drop trigger if exists bd_reference_rate_immutable on public.bd_reference_rates;
create trigger bd_reference_rate_immutable before update on public.bd_reference_rates
 for each row execute function public.bd_reference_rate_immutable();
