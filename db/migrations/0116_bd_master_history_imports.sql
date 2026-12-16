-- Historical source snapshots are immutable and separate from verified carry candidates.
create table if not exists public.bd_master_history_imports (
 id uuid primary key default gen_random_uuid(),
 filename text not null check(length(btrim(filename))>0),
 sha256 text not null unique check(sha256 ~ '^[0-9a-f]{64}$'),
 source_sheets jsonb not null check(jsonb_typeof(source_sheets)='object'
  and source_sheets ?& array['By State','Bid Lines','Projects','Read Me']),
 report jsonb not null check(jsonb_typeof(report)='object'),
 imported_by uuid not null default auth.uid() references public.profiles(id),
 imported_at timestamptz not null default now()
);
alter table public.bd_master_history_imports enable row level security;
revoke all on public.bd_master_history_imports from anon,authenticated;
grant select,insert on public.bd_master_history_imports to authenticated;
drop policy if exists bd_master_history_read on public.bd_master_history_imports;
create policy bd_master_history_read on public.bd_master_history_imports for select to authenticated
 using(public.current_user_role()::text='phil');
drop policy if exists bd_master_history_insert on public.bd_master_history_imports;
create policy bd_master_history_insert on public.bd_master_history_imports for insert to authenticated
 with check(auth.uid() is not null and imported_by=auth.uid() and public.current_user_role()::text='phil');
drop trigger if exists bd_master_history_immutable on public.bd_master_history_imports;
create trigger bd_master_history_immutable before update or delete on public.bd_master_history_imports
 for each row execute function public.bd_manifest_immutable();
