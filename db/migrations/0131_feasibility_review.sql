-- Freeze a manually reviewed planning assessment and its selected site evidence.
create table public.feasibility_review_versions (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  revision text not null check(length(btrim(revision)) between 1 and 50),
  address text not null check(length(btrim(address)) between 1 and 250),
  latitude numeric(9,6) check(latitude between -90 and 90),
  longitude numeric(9,6) check(longitude between -180 and 180),
  parcel_ids text not null check(length(parcel_ids)<=300),
  technology text not null check(technology in ('ground_mount','rooftop','bess_screening','other')),
  size_basis text not null check(length(btrim(size_basis)) between 1 and 150),
  decision text not null check(decision in ('advance','hold','decline')),
  rationale text not null check(length(btrim(rationale)) between 1 and 600),
  layout_note text not null check(length(btrim(layout_note)) between 1 and 600),
  planning_note text not null check(length(btrim(planning_note)) between 1 and 600),
  utility_capacity text not null check(utility_capacity in ('unknown','documented')),
  source_ids uuid[] not null check(cardinality(source_ids) between 1 and 8),
  source_snapshot jsonb not null default '[]',
  review_url text not null check(review_url ~* '^https?://[^[:space:]]+$'),
  reviewed_by uuid not null default auth.uid() references public.profiles(id),
  reviewed_at timestamptz not null default now(),
  unique(engagement_id,revision),
  check(num_nonnulls(latitude,longitude) in (0,2))
);
create function public.freeze_feasibility_review()
returns trigger language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.service_engagements
      where id=new.engagement_id and 'feasibility'=any(service_codes)) then
    raise exception 'Feasibility scope is required.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'title',r.title,
    'revision',r.revision,'status',r.status,'source_url',r.source_url,'reviewed_on',r.reviewed_on)
    order by r.kind,r.title,r.id),'[]') into new.source_snapshot
  from public.engineering_site_records r where r.engagement_id=new.engagement_id
    and r.id=any(new.source_ids) and r.status in ('open','verified','resolved');
  if jsonb_array_length(new.source_snapshot)<>cardinality(new.source_ids) then
    raise exception 'Select distinct current site records from this engagement.';
  end if;
  if not exists(select 1 from public.engineering_site_records
      where engagement_id=new.engagement_id and id=any(new.source_ids)
        and kind='intake' and status in ('verified','resolved')) then
    raise exception 'Review at least one verified site intake record.';
  end if;
  if new.utility_capacity='documented' and not exists(select 1 from public.engineering_site_records
      where engagement_id=new.engagement_id and id=any(new.source_ids)
        and kind='interconnection' and status in ('verified','resolved')) then
    raise exception 'Documented utility capacity requires reviewed interconnection evidence.';
  end if;
  return new;
end
$$;
create trigger feasibility_review_freeze before insert on public.feasibility_review_versions
  for each row execute function public.freeze_feasibility_review();
create trigger feasibility_review_immutable before update or delete on public.feasibility_review_versions
  for each row execute function public.bd_manifest_immutable();
alter table public.feasibility_review_versions enable row level security;
revoke all on public.feasibility_review_versions from public,anon,authenticated;
grant select on public.feasibility_review_versions to authenticated;
grant insert(engagement_id,revision,address,latitude,longitude,parcel_ids,technology,size_basis,decision,
  rationale,layout_note,planning_note,utility_capacity,source_ids,review_url) on public.feasibility_review_versions to authenticated;
create policy feasibility_review_internal on public.feasibility_review_versions for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);
