-- Preserve reviewed template definitions; the original files stay in the file cabinet.
create table public.bd_proposal_template_versions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.bd_companies(id) on delete restrict,
  template_name text not null check (length(btrim(template_name)) between 1 and 100),
  revision text not null check (length(btrim(revision)) between 1 and 50),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  source_url text not null check (length(source_url) <= 1000 and source_url ~* '^https?://[^[:space:]]+$'),
  review_note text not null check (length(btrim(review_note)) between 1 and 1500),
  owner_mapping jsonb,
  reviewed_by uuid not null default auth.uid() references public.profiles(id),
  reviewed_at timestamptz not null default now(),
  check ((owner_id is null and owner_mapping is null) or
    (owner_id is not null and owner_mapping is not null and jsonb_typeof(owner_mapping) = 'object'
      and coalesce(owner_mapping->>'workbookSha256' = file_sha256, false)
      and coalesce(owner_mapping->>'version' = '1', false)))
);
create unique index bd_company_template_revision on public.bd_proposal_template_versions
  (lower(btrim(template_name)), lower(btrim(revision))) where owner_id is null;
create unique index bd_owner_template_revision on public.bd_proposal_template_versions
  (owner_id, lower(btrim(template_name)), lower(btrim(revision))) where owner_id is not null;

alter table public.bd_proposal_template_versions enable row level security;
revoke all on public.bd_proposal_template_versions from public, anon, authenticated;
grant select,insert on public.bd_proposal_template_versions to authenticated;
create policy bd_proposal_template_read on public.bd_proposal_template_versions
  for select to authenticated using (public.current_user_role()::text='phil');
create policy bd_proposal_template_insert on public.bd_proposal_template_versions
  for insert to authenticated with check (public.current_user_role()::text='phil' and auth.uid()=reviewed_by);
create trigger bd_proposal_template_immutable before update or delete on public.bd_proposal_template_versions
  for each row execute function public.bd_manifest_immutable();
