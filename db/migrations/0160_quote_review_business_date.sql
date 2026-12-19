-- Match the platform business date for timestamped quote confirmations.
create or replace function public.validate_quote_vendor_review()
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
  or (quote.confirmed_at at time zone 'America/New_York')::date>new.reviewed_on
  or coalesce(lower(regexp_replace(btrim(quote.snapshot#>>'{bidder,firm}'),'[[:space:]]+',' ','g')),'') not in(vendor.vendor_key,lower(regexp_replace(btrim(vendor.legal_name),'[[:space:]]+',' ','g')))
  or exists(select 1 from public.bd_vendor_revisions later where later.operating_company=vendor.operating_company
    and later.vendor_key=vendor.vendor_key and (later.created_at,later.id)>(vendor.created_at,vendor.id))
  then raise exception 'Choose the current company-qualified vendor identity and matching confirmed quote.';end if;
 return new;
end
$$;
