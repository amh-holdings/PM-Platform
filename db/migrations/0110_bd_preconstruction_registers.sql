-- Registers for opportunity-side documents, RFIs, risks, and milestones.
-- No automatic changes to the commercial stage, bid price or project schedule.
create table if not exists public.bd_precon_records (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bd_opportunities(id) on delete cascade,
  kind text not null check(kind in ('document','rfi','risk','milestone','assumption','exclusion')),
  title text not null check(length(btrim(title))>0),
  status text not null,
  owner_id uuid references public.bd_owners(id) on delete set null,
  due_date date,
  actual_date date,
  reference text,
  revision text,
  source_url text check(source_url is null or source_url ~* '^https?://'),
  notes text,
  response text,
  likelihood integer check(likelihood between 1 and 5),
  impact integer check(impact between 1 and 5),
  allowance numeric(14,2) check(allowance>=0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (kind='document' and status in ('missing','received','verified','superseded')) or
    (kind='rfi' and status in ('open','issued','answered','closed')) or
    (kind='risk' and status in ('open','mitigating','accepted','closed')) or
    (kind='milestone' and status in ('planned','at_risk','complete')) or
    (kind in ('assumption','exclusion') and status in ('open','verified','superseded'))
  ),
  check(kind<>'risk' or (likelihood is not null and impact is not null and nullif(btrim(notes),'') is not null)),
  check(kind<>'milestone' or (due_date is not null and (status<>'complete' or actual_date is not null))),
  check(kind<>'rfi' or status not in ('answered','closed') or nullif(btrim(response),'') is not null),
  check(kind<>'document' or status not in ('received','verified') or source_url is not null)
);
create index if not exists bd_precon_records_opp_kind_idx on public.bd_precon_records(opportunity_id,kind,due_date);
alter table public.bd_precon_records enable row level security;
drop policy if exists bd_precon_records_access on public.bd_precon_records;
create policy bd_precon_records_access on public.bd_precon_records for all to authenticated
 using(public.current_user_role() in ('phil','bd')) with check(public.current_user_role() in ('phil','bd'));
drop trigger if exists bd_precon_records_touch on public.bd_precon_records;
create trigger bd_precon_records_touch before update on public.bd_precon_records for each row execute function public.bd_touch_updated_at();

-- Enforce revision retention at the database as well as the server action.
create or replace function public.bd_preserve_document_source()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if old.kind='document' and old.status in ('verified','superseded') and
   (new.source_url is distinct from old.source_url or new.revision is distinct from old.revision
    or new.kind is distinct from old.kind or new.opportunity_id is distinct from old.opportunity_id
    or (old.status='superseded' and new.status<>'superseded')
    or new.status not in ('verified','superseded')) then
    raise exception 'Verified document source must be retained; add a new revision';
 end if;
 return new;
end $$;
drop trigger if exists bd_preserve_document_source on public.bd_precon_records;
create trigger bd_preserve_document_source before update on public.bd_precon_records
 for each row execute function public.bd_preserve_document_source();
