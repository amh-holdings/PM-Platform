-- Reviewed layout images stay in a private bucket with existing internal reviewer access.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('rapid-feasibility-layouts','rapid-feasibility-layouts',false,4000000,array['image/png','image/jpeg'])
on conflict(id) do nothing;
create table public.feasibility_layout_evidence (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  storage_path text not null unique check(storage_path ~* '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg)$'),
  title text not null check(length(btrim(title)) between 1 and 150),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  source_date date not null check(source_date<=current_date),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  check(split_part(storage_path,'/',1)=engagement_id::text)
);
create function public.validate_feasibility_layout()
returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.service_engagements where id=new.engagement_id and 'feasibility'=any(service_codes))
   or not exists(select 1 from storage.objects where bucket_id='rapid-feasibility-layouts' and name=new.storage_path) then
   raise exception 'Choose an uploaded layout belonging to the feasibility engagement.';
 end if;
 return new;
end
$$;
create trigger feasibility_layout_validate before insert on public.feasibility_layout_evidence
 for each row execute function public.validate_feasibility_layout();
create trigger feasibility_layout_immutable before update or delete on public.feasibility_layout_evidence
 for each row execute function public.bd_manifest_immutable();
alter table public.feasibility_layout_evidence enable row level security;
revoke all on public.feasibility_layout_evidence from public,anon,authenticated;
grant select on public.feasibility_layout_evidence to authenticated;
grant insert(engagement_id,storage_path,title,source_url,source_date) on public.feasibility_layout_evidence to authenticated;
create policy feasibility_layout_internal on public.feasibility_layout_evidence for all to authenticated
 using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);
create policy rapid_feasibility_layout_read on storage.objects for select to authenticated using (
 bucket_id='rapid-feasibility-layouts' and public.current_user_role()::text='phil'
 and exists(select 1 from public.service_engagements e where e.id::text=split_part(name,'/',1)));
create policy rapid_feasibility_layout_insert on storage.objects for insert to authenticated with check (
 bucket_id='rapid-feasibility-layouts' and public.current_user_role()::text='phil'
 and exists(select 1 from public.service_engagements e where e.id::text=split_part(name,'/',1) and 'feasibility'=any(e.service_codes)));
create policy rapid_feasibility_layout_cleanup on storage.objects for delete to authenticated using (
 bucket_id='rapid-feasibility-layouts' and public.current_user_role()::text='phil'
 and exists(select 1 from public.service_engagements e where e.id::text=split_part(name,'/',1))
 and not exists(select 1 from public.feasibility_layout_evidence evidence where evidence.storage_path=name));

alter table public.feasibility_review_versions
  add column recipient text check(length(btrim(recipient)) between 1 and 150),
  add column public_data_as_of date check(public_data_as_of<=current_date),
  add column scorecard jsonb not null default '[]' check(jsonb_typeof(scorecard)='array' and jsonb_array_length(scorecard) in (0,8)),
  add column next_steps text check(length(btrim(next_steps)) between 1 and 600),
  add column layout_evidence_id uuid references public.feasibility_layout_evidence(id) on delete restrict;
create function public.validate_feasibility_report_format()
returns trigger language plpgsql set search_path='' as $$
declare entry jsonb;
declare expected text[]:=array['size_fit','incentive','environmental','interconnection','site_control','zoning','community','floodplain'];
begin
 if new.layout_evidence_id is not null and not exists(select 1 from public.feasibility_layout_evidence
   where id=new.layout_evidence_id and engagement_id=new.engagement_id) then raise exception 'Layout evidence must belong to this engagement.'; end if;
 if jsonb_array_length(new.scorecard)>0 then
  if cardinality(expected)<>(select count(distinct value->>'factor') from jsonb_array_elements(new.scorecard))
    then raise exception 'Supply one rating for each scorecard factor.';end if;
  for entry in select value from jsonb_array_elements(new.scorecard) loop
    if coalesce(entry->>'factor','')<>all(expected) or coalesce(entry->>'rating','') not in ('green','yellow','red','unknown')
      or length(btrim(coalesce(entry->>'reason',''))) not between 1 and 150 then raise exception 'Enter all scorecard ratings and reasons.';end if;
  end loop;
 end if;
 return new;
end
$$;
create trigger validate_feasibility_report_format before insert on public.feasibility_review_versions
 for each row execute function public.validate_feasibility_report_format();
grant insert(recipient,public_data_as_of,scorecard,next_steps,layout_evidence_id) on public.feasibility_review_versions to authenticated;
