-- Reviewed permitting plan snapshots; never submit permits or change a contractual baseline.
create table public.bd_permit_plan_revisions(
 id uuid primary key default gen_random_uuid(),
 opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
 jurisdiction text not null check(length(btrim(jurisdiction))>0),
 jurisdiction_source text not null check(jurisdiction_source ~* '^https?://[^[:space:]]+$'),
 reviewed_on date not null check(reviewed_on<=current_date),
 start_date date not null,
 target_date date,
 activities jsonb not null check(jsonb_typeof(activities)='array' and jsonb_array_length(activities) between 1 and 100),
 protocol jsonb not null check(jsonb_typeof(protocol)='object'),
 review_note text not null check(length(btrim(review_note))>0),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now()
);
create index bd_permit_plan_opp on public.bd_permit_plan_revisions(opportunity_id,created_at desc,id desc);
alter table public.bd_permit_plan_revisions enable row level security;
revoke all on public.bd_permit_plan_revisions from anon,authenticated;
grant select,insert on public.bd_permit_plan_revisions to authenticated;
create policy permit_plan_read on public.bd_permit_plan_revisions for select to authenticated using(public.current_user_role()::text='phil');
create policy permit_plan_insert on public.bd_permit_plan_revisions for insert to authenticated with check(auth.uid() is not null and auth.uid()=created_by and public.current_user_role()::text='phil');
create trigger permit_plan_immutable before update or delete on public.bd_permit_plan_revisions for each row execute function public.bd_manifest_immutable();
