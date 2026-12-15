-- Additive preconstruction work and portfolios. Commercial stage and bid history
-- are unchanged. Run after 0106. Existing rows remain ungrouped.
-- Transaction is owned by scripts/db/migrate.mjs.
create table if not exists public.bd_portfolios (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.bd_companies(id) on delete restrict,
  name text not null check (length(btrim(name)) > 0),
  due_date date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, company_id)
);
create unique index if not exists bd_portfolios_client_name on public.bd_portfolios(company_id, lower(name));
alter table public.bd_opportunities add column if not exists portfolio_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bd_opportunities_portfolio_client_fk' and conrelid = 'public.bd_opportunities'::regclass) then
    alter table public.bd_opportunities add constraint bd_opportunities_portfolio_client_fk
      foreign key (portfolio_id, company_id) references public.bd_portfolios(id, company_id) on delete restrict;
  end if;
end $$;
create index if not exists bd_opportunities_portfolio_idx on public.bd_opportunities(portfolio_id);
create table if not exists public.bd_precon_tasks (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bd_opportunities(id) on delete cascade,
  phase text not null check (phase in ('qualification','intake','bid_decision','due_diligence','pricing','estimate_review','proposal_review','negotiation','handoff')),
  title text not null check (length(btrim(title)) > 0),
  owner_id uuid references public.bd_owners(id) on delete set null,
  due_date date not null,
  status text not null default 'open' check (status in ('open','blocked','done')),
  notes text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'done') = (completed_at is not null))
);
create index if not exists bd_precon_tasks_opp_idx on public.bd_precon_tasks(opportunity_id);
create index if not exists bd_precon_tasks_owner_due_idx on public.bd_precon_tasks(owner_id,due_date) where status <> 'done';
do $$
declare t text;
begin
  foreach t in array array['bd_portfolios','bd_precon_tasks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format($f$create policy %I on public.%I for all to authenticated
      using (public.current_user_role() in ('phil','bd'))
      with check (public.current_user_role() in ('phil','bd'))$f$, t || '_all', t);
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.bd_touch_updated_at()', t || '_touch', t);
  end loop;
end $$;
