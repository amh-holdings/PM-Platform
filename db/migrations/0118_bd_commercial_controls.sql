-- AHC installation-wide advisory settings. No default commercial thresholds are adopted.
create table public.bd_alert_rule_revisions(
 id uuid primary key default gen_random_uuid(),
 opportunity_id uuid references public.bd_opportunities(id) on delete restrict,
 min_margin_pct numeric(5,2) check(min_margin_pct between 0 and 99),
 min_quote_coverage_pct numeric(5,2) check(min_quote_coverage_pct between 0 and 100),
 quote_expiry_days integer check(quote_expiry_days between 0 and 365),
 deadline_lead_days integer check(deadline_lead_days between 0 and 365),
 owner_price_cap numeric(18,2) check(owner_price_cap>0),
 review_note text not null check(length(btrim(review_note))>0),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now(),
 check(opportunity_id is not null or owner_price_cap is null)
);
create index bd_alert_revision_scope on public.bd_alert_rule_revisions(opportunity_id,created_at desc,id desc);
-- Verified directory entries retain explicit vendor identity; historic firm names alone are not verified contacts.
create table public.bd_vendor_revisions(
 id uuid primary key default gen_random_uuid(),
 vendor_key text not null check(length(btrim(vendor_key)) between 1 and 200),
 legal_name text not null check(length(btrim(legal_name)) between 1 and 200),
 status text not null check(status in ('reviewed','inactive')),
 trade text not null check(length(btrim(trade))>0),
 contact_name text,
 contact_email text,
 website text check(website is null or website ~* '^https?://[^[:space:]]+$'),
 verification_url text not null check(verification_url ~* '^https?://[^[:space:]]+$'),
 verified_on date not null check(verified_on<=current_date),
 notes text not null check(length(btrim(notes))>0),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now()
);
create index bd_vendor_revision_key on public.bd_vendor_revisions(vendor_key,created_at desc,id desc);
do $$ declare t text;begin
 foreach t in array array['bd_alert_rule_revisions','bd_vendor_revisions'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon,authenticated',t);
 execute format('grant select,insert on public.%I to authenticated',t);
 execute format('create policy reviewed_read on public.%I for select to authenticated using(public.current_user_role()::text=''phil'')',t);
 execute format('create policy reviewed_insert on public.%I for insert to authenticated with check(auth.uid() is not null and auth.uid()=created_by and public.current_user_role()::text=''phil'')',t);
 execute format('create trigger reviewed_immutable before update or delete on public.%I for each row execute function public.bd_manifest_immutable()',t);
 end loop;
end $$;
