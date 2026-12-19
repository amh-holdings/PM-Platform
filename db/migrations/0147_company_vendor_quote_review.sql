-- The legacy observed directory is AHC-owned. AMH qualification is recorded explicitly.
alter table public.bd_vendor_revisions
 add column operating_company text not null default 'AHC' check(operating_company in ('AHC','AMH')),
 add column qualification_scope text check(length(btrim(qualification_scope)) between 1 and 1500),
 add column qualification_expires_on date check(qualification_expires_on>=verified_on);
create index bd_vendor_company_revision on public.bd_vendor_revisions(operating_company,vendor_key,created_at desc,id desc);

create table public.bd_quote_vendor_reviews (
 id uuid primary key default gen_random_uuid(),
 quote_version_id uuid not null references public.rfp_bid_versions(id) on delete restrict,
 vendor_revision_id uuid not null references public.bd_vendor_revisions(id) on delete restrict,
 opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
 coverage_pct numeric(5,2) not null check(coverage_pct between 0 and 100),
 scope_gaps text not null check(length(btrim(scope_gaps)) between 1 and 3000),
 valid_until date not null,
 reviewed_on date not null check(reviewed_on<=current_date),
 review_source text not null check(review_source ~* '^https?://[^[:space:]]+$'),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(quote_version_id,vendor_revision_id,reviewed_on),
 check(valid_until>=reviewed_on)
);
create function public.validate_quote_vendor_review()
returns trigger language plpgsql set search_path='' as $$
declare quote public.rfp_bid_versions%rowtype;
declare vendor public.bd_vendor_revisions%rowtype;
begin
 select * into quote from public.rfp_bid_versions where id=new.quote_version_id;
 select * into vendor from public.bd_vendor_revisions where id=new.vendor_revision_id;
 if quote.id is null or quote.opportunity_id is distinct from new.opportunity_id or vendor.id is null
  or vendor.operating_company is distinct from public.opportunity_operating_company(new.opportunity_id)
  or vendor.status<>'reviewed' or vendor.qualification_scope is null or vendor.qualification_expires_on is null
  or vendor.verified_on>new.reviewed_on or vendor.qualification_expires_on<new.reviewed_on
  or quote.confirmed_at::date>new.reviewed_on
  or coalesce(lower(regexp_replace(btrim(quote.snapshot#>>'{bidder,firm}'),'[[:space:]]+',' ','g')),'') not in(vendor.vendor_key,lower(regexp_replace(btrim(vendor.legal_name),'[[:space:]]+',' ','g')))
  or exists(select 1 from public.bd_vendor_revisions later where later.operating_company=vendor.operating_company
    and later.vendor_key=vendor.vendor_key and (later.created_at,later.id)>(vendor.created_at,vendor.id))
  then raise exception 'Choose the current company-qualified vendor identity and matching confirmed quote.';end if;
 return new;
end
$$;
create trigger quote_vendor_review_validate before insert on public.bd_quote_vendor_reviews for each row execute function public.validate_quote_vendor_review();
create trigger quote_vendor_review_immutable before update or delete on public.bd_quote_vendor_reviews for each row execute function public.bd_manifest_immutable();
alter table public.bd_quote_vendor_reviews enable row level security;
revoke all on public.bd_quote_vendor_reviews from public,anon,authenticated;
grant select on public.bd_quote_vendor_reviews to authenticated;
grant insert(quote_version_id,vendor_revision_id,opportunity_id,coverage_pct,scope_gaps,valid_until,reviewed_on,review_source)
 on public.bd_quote_vendor_reviews to authenticated;
create policy quote_vendor_internal on public.bd_quote_vendor_reviews for all to authenticated
 using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);

-- New AMH Rapid Precon quote carry must have documented current vendor qualification and coverage.
-- The legacy six engagement types retain their existing quote-import rules.
create function public.gate_rapid_quote_import()
returns trigger language plpgsql set search_path='' as $$
declare opportunity uuid;
begin
 select opportunity_id into opportunity from public.bid_sheets where id=new.sheet_id;
 if exists(select 1 from public.service_engagements where opportunity_id=opportunity
    and engagement_type='rapid_precon' and operating_company='AMH')
 and not exists(select 1 from public.rfp_bid_versions q join public.bd_quote_vendor_reviews review on review.quote_version_id=q.id
    join public.bd_vendor_revisions vendor on vendor.id=review.vendor_revision_id
    where q.bidder_id=new.source_rfp_bidder_id and q.confirmed_at=new.source_confirmed_at and q.opportunity_id=opportunity
     and review.valid_until>=current_date and vendor.qualification_expires_on>=current_date and review.coverage_pct>0
     and vendor.operating_company='AMH' and vendor.status='reviewed'
     and not exists(select 1 from public.bd_vendor_revisions later where later.operating_company=vendor.operating_company
       and later.vendor_key=vendor.vendor_key and (later.created_at,later.id)>(vendor.created_at,vendor.id)))
 then raise exception 'Review confirmed quote coverage, current vendor qualification and applicability before AMH carry import.';end if;
 return new;
end
$$;
create trigger rapid_quote_import_gate before insert on public.bd_quote_imports
 for each row execute function public.gate_rapid_quote_import();
