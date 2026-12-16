-- Phase 2: issued package manifests, bidder distribution evidence, confirmed
-- quote revision basis. No automatic sending, estimate carry or data backfill.
create table if not exists public.bd_package_manifests (
 id uuid primary key default gen_random_uuid(),
 opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
 round_id uuid not null references public.rfp_rounds(id) on delete restrict,
 package text not null,
 version integer not null check(version>0),
 package_identifier text not null check(length(btrim(package_identifier))>0),
 issued_on date not null,
 evidence_url text not null check(evidence_url ~* '^https?://[^[:space:]]+$'),
 documents jsonb not null check(jsonb_typeof(documents)='array' and jsonb_array_length(documents)>0),
 recorded_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(round_id,package,version),unique(round_id,package,package_identifier)
);
create index if not exists bd_package_manifests_opp_idx on public.bd_package_manifests(opportunity_id,round_id,package,version desc);
create table if not exists public.bd_package_delivery_events (
 id uuid primary key default gen_random_uuid(),
 manifest_id uuid not null references public.bd_package_manifests(id) on delete restrict,
 bidder_id uuid not null references public.rfp_bidders(id) on delete restrict,
 kind text not null check(kind in ('sent','acknowledged')),
 occurred_on date not null,
 evidence_url text not null check(evidence_url ~* '^https?://[^[:space:]]+$'),
 recorded_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(manifest_id,bidder_id,kind)
);
create table if not exists public.bd_quote_pricing_basis (
 quote_version_id uuid primary key references public.rfp_bid_versions(id) on delete restrict,
 manifest_id uuid not null references public.bd_package_manifests(id) on delete restrict,
 evidence_url text not null check(evidence_url ~* '^https?://[^[:space:]]+$'),
 recorded_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now()
);
do $$ declare t text; begin
 foreach t in array array['bd_package_manifests','bd_package_delivery_events','bd_quote_pricing_basis'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('drop policy if exists phase2_manifest_read on public.%I',t);
  execute format('create policy phase2_manifest_read on public.%I for select to authenticated using(public.current_user_role()::text=''phil'')',t);
 end loop;
end $$;
-- Even privileged accidental updates cannot rewrite the issue history.
create or replace function public.bd_manifest_immutable() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin raise exception 'Issued pricing basis is immutable; record a new issue or quote revision'; end $$;
do $$ declare t text; begin
 foreach t in array array['bd_package_manifests','bd_package_delivery_events','bd_quote_pricing_basis'] loop
  execute format('drop trigger if exists bd_manifest_immutable on public.%I',t);
  execute format('create trigger bd_manifest_immutable before update or delete on public.%I for each row execute function public.bd_manifest_immutable()',t);
 end loop;
end $$;
create or replace function public.record_bd_package_manifest(p_opportunity_id uuid,p_round_id uuid,p_package text,p_identifier text,p_issued_on date,p_evidence_url text,p_document_ids uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_opp uuid; v_docs jsonb; v_id uuid; v_next integer;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select opportunity_id into v_opp from public.rfp_rounds where id=p_round_id for update;
 if not found or v_opp is distinct from p_opportunity_id then raise exception 'Round does not belong to this opportunity'; end if;
 if not exists(select 1 from public.rfp_round_packages where round_id=p_round_id and package=p_package) then raise exception 'Choose a package on this round'; end if;
 if p_issued_on is null or p_issued_on>current_date or nullif(btrim(p_identifier),'') is null or p_evidence_url is null or p_evidence_url !~* '^https?://[^[:space:]]+$' then raise exception 'Record the actual issued identifier, date and source'; end if;
 if coalesce(cardinality(p_document_ids),0)=0 or cardinality(p_document_ids)>500 or cardinality(p_document_ids)<>(select count(distinct x) from unnest(p_document_ids) x) then raise exception 'Select 1 to 500 distinct issued document revisions'; end if;
 perform id from public.bd_precon_records where id=any(p_document_ids) and opportunity_id=p_opportunity_id for share;
 select jsonb_agg(jsonb_build_object('id',id,'title',title,'revision',revision,'source_url',source_url,'reference',reference,'document_date',actual_date) order by title,revision,id)
 into v_docs from public.bd_precon_records where id=any(p_document_ids) and opportunity_id=p_opportunity_id and kind='document' and status in ('verified','superseded') and nullif(btrim(revision),'') is not null and source_url is not null;
 if v_docs is null or jsonb_array_length(v_docs)<>cardinality(p_document_ids) then raise exception 'Every selected document must be a verified retained revision on this opportunity'; end if;
 select coalesce(max(version),0)+1 into v_next from public.bd_package_manifests where round_id=p_round_id and package=p_package;
 insert into public.bd_package_manifests(opportunity_id,round_id,package,version,package_identifier,issued_on,evidence_url,documents,recorded_by)
 values(p_opportunity_id,p_round_id,p_package,v_next,btrim(p_identifier),p_issued_on,p_evidence_url,v_docs,auth.uid()) returning id into v_id;
 return v_id;
end $$;
create or replace function public.record_bd_package_delivery(p_manifest_id uuid,p_bidder_id uuid,p_kind text,p_occurred_on date,p_evidence_url text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare m public.bd_package_manifests%rowtype; b public.rfp_bidders%rowtype; v_sent date; v_id uuid;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into m from public.bd_package_manifests where id=p_manifest_id;
 select * into b from public.rfp_bidders where id=p_bidder_id for update;
 if m.id is null or b.id is null or b.round_id<>m.round_id or b.package<>m.package then raise exception 'Bidder and issued manifest must belong to the same round and package'; end if;
 if p_kind not in ('sent','acknowledged') or p_occurred_on is null or p_occurred_on<m.issued_on or p_occurred_on>current_date or p_evidence_url is null or p_evidence_url !~* '^https?://[^[:space:]]+$' then raise exception 'Record actual distribution or acknowledgment evidence and date'; end if;
 if p_kind='acknowledged' then
  select occurred_on into v_sent from public.bd_package_delivery_events where manifest_id=m.id and bidder_id=b.id and kind='sent';
  if v_sent is null or p_occurred_on<v_sent then raise exception 'Record the actual send event before acknowledgment'; end if;
 end if;
 insert into public.bd_package_delivery_events(manifest_id,bidder_id,kind,occurred_on,evidence_url,recorded_by)
 values(m.id,b.id,p_kind,p_occurred_on,p_evidence_url,auth.uid()) returning id into v_id;
 return v_id;
end $$;
create or replace function public.record_bd_quote_basis(p_quote_version_id uuid,p_manifest_id uuid,p_evidence_url text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v public.rfp_bid_versions%rowtype; m public.bd_package_manifests%rowtype;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into v from public.rfp_bid_versions where id=p_quote_version_id;
 select * into m from public.bd_package_manifests where id=p_manifest_id;
 if v.id is null or m.id is null or v.opportunity_id is distinct from m.opportunity_id or v.round_id<>m.round_id or v.snapshot#>>'{bidder,package}' is distinct from m.package or m.issued_on>v.confirmed_at::date then raise exception 'The confirmed quote and issued document basis do not match'; end if;
 if p_evidence_url is null or p_evidence_url !~* '^https?://[^[:space:]]+$' then raise exception 'Provide the returned quote or written bidder confirmation'; end if;
 insert into public.bd_quote_pricing_basis(quote_version_id,manifest_id,evidence_url,recorded_by)
 values(v.id,m.id,p_evidence_url,auth.uid());
 return v.id;
end $$;
revoke all on function public.record_bd_package_manifest(uuid,uuid,text,text,date,text,uuid[]) from public,anon;
revoke all on function public.record_bd_package_delivery(uuid,uuid,text,date,text) from public,anon;
revoke all on function public.record_bd_quote_basis(uuid,uuid,text) from public,anon;
grant execute on function public.record_bd_package_manifest(uuid,uuid,text,text,date,text,uuid[]) to authenticated;
grant execute on function public.record_bd_package_delivery(uuid,uuid,text,date,text) to authenticated;
grant execute on function public.record_bd_quote_basis(uuid,uuid,text) to authenticated;
